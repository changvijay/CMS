import { mine } from './agencyScripts.js';
import { asId, withTx } from './scripts/store.js';
import { normaliseDate } from './scripts/validation.js';

/**
 * Shoots: a cameraman visits a client on a day, for any number of approved scripts. The admin and producers plan them for
 * their own clients; a cameraman sees only their own shoots, and reports the status, the footage links and remarks.
 * `who` is the signed-in person from agencyFromToken.
 */

const PAGE = 20;
const SCRIPTS_MAX = 50;
const LINKS_MAX = 20;
const STATUSES = ['scheduled', 'in_progress', 'completed', 'cancelled'];
const OPEN = "sh.status IN ('scheduled', 'in_progress')";
const TIME = "to_char(sh.start_time, 'HH24:MI') AS start_time";
const DAY = "to_char(sh.shoot_date, 'YYYY-MM-DD') AS shoot_date";
/** Someone who left keeps their name on the shoot, but it has to be given to somebody else. */
const CAMERAMAN = "cam.full_name || CASE WHEN cam.is_active THEN '' ELSE ' (inactive)' END AS cameraman";

const leads = (who) => who.role === 'admin' || who.role === 'producer';

/** Which shoots (as `sh`) this person sees; adds their own id to `params` when that is needed. $1 is the agency. */
function visible(who, params) {
  if (leads(who)) return `sh.agency_id = $1 AND sh.user_id IN (${mine(who)})`;
  if (who.role !== 'cameraman' || !who.memberId) return 'sh.agency_id = $1 AND FALSE';
  params.push(who.memberId);
  return `sh.agency_id = $1 AND sh.cameraman_id = $${params.length} AND sh.user_id IN (SELECT user_id FROM agency_users WHERE agency_id = $1)`;
}

/** One page of the shoots still to do, the earliest first, or with `show` 'done' the completed and cancelled ones, the latest first. */
export async function listShoots(pool, who, { today, show, page } = {}) {
  const params = [who.id];
  const where = visible(who, params);
  const done = show === 'done';
  const wanted = Math.min(Math.max(parseInt(page, 10) || 1, 1), 10000);
  const dir = done ? 'DESC' : 'ASC';
  const [counts, rows] = await Promise.all([
    pool.query(
      `SELECT COUNT(*) FILTER (WHERE ${OPEN})::int AS open, COUNT(*) FILTER (WHERE NOT ${OPEN})::int AS done,
              COUNT(*) FILTER (WHERE ${OPEN} AND sh.shoot_date < $${params.length + 1}::date)::int AS late,
              COUNT(*) FILTER (WHERE ${OPEN} AND sh.shoot_date = $${params.length + 1}::date)::int AS today,
              COUNT(*) FILTER (WHERE ${OPEN} AND (cam.id IS NULL OR NOT cam.is_active))::int AS unassigned,
              COUNT(*) FILTER (WHERE sh.status = 'completed' AND sh.footage_links = '{}')::int AS no_footage
         FROM agency_shoots sh LEFT JOIN agency_members cam ON cam.id = sh.cameraman_id WHERE ${where}`, [...params, today]),
    pool.query(
      `SELECT sh.id::text AS id, u.username, ${DAY}, ${TIME}, sh.place, sh.status, ${CAMERAMAN}, cardinality(sh.footage_links) AS links,
              (SELECT COUNT(*)::int FROM agency_shoot_scripts x WHERE x.shoot_id = sh.id) AS scripts
         FROM agency_shoots sh JOIN users u ON u.id = sh.user_id LEFT JOIN agency_members cam ON cam.id = sh.cameraman_id
        WHERE ${where} AND ${done ? 'NOT ' : ''}(${OPEN})
        ORDER BY sh.shoot_date ${dir}, sh.start_time ${dir} NULLS LAST, sh.id LIMIT ${PAGE} OFFSET ${(wanted - 1) * PAGE}`, params),
  ]);
  const count = counts.rows[0] ?? { open: 0, done: 0, late: 0, today: 0, unassigned: 0, no_footage: 0 };
  return { shoots: rows.rows, counts: count, pages: Math.max(1, Math.ceil((done ? count.done : count.open) / PAGE)) };
}

/** The shoots of the calendar, without cancelled ones. */
export async function shootsBetween(pool, who, from, to) {
  if (!leads(who)) return [];
  return (await pool.query(
    `SELECT sh.id::text AS id, sh.user_id::text AS user_id, u.username, ${DAY}, ${TIME}, sh.place, sh.status, ${CAMERAMAN}
       FROM agency_shoots sh JOIN users u ON u.id = sh.user_id LEFT JOIN agency_members cam ON cam.id = sh.cameraman_id
      WHERE ${visible(who, [])} AND sh.shoot_date BETWEEN $2 AND $3 AND sh.status <> 'cancelled'
      ORDER BY sh.shoot_date, sh.start_time NULLS LAST, sh.id`, [who.id, from, to])).rows;
}

/** The shoots a script is part of, for its editor. */
export async function shootsOfScript(pool, who, scriptId) {
  if (!leads(who)) return [];
  return (await pool.query(
    `SELECT sh.id::text AS id, ${DAY}, sh.status, ${CAMERAMAN} FROM agency_shoot_scripts x JOIN agency_shoots sh ON sh.id = x.shoot_id
       LEFT JOIN agency_members cam ON cam.id = sh.cameraman_id
      WHERE ${visible(who, [])} AND x.script_id = $2 ORDER BY sh.shoot_date DESC, sh.id DESC LIMIT 20`, [who.id, scriptId])).rows;
}

/** What can be recorded for a client: approved scripts that aren't completed. Null when it isn't this person's client. */
export async function scriptsToShoot(pool, who, userId) {
  const id = asId(userId);
  if (!id || !leads(who) || !(await pool.query(`${mine(who)} AND user_id = $2`, [who.id, id])).rows.length) return null;
  return (await pool.query(
    `SELECT s.id::text AS id, s.title, to_char(s.deadline, 'YYYY-MM-DD') AS deadline FROM scripts s
      WHERE s.user_id = $1 AND s.approved_status = 'approved' AND s.status <> 'completed' ORDER BY s.deadline NULLS LAST, lower(s.title), s.id LIMIT 300`, [id])).rows;
}

/** A shoot with the text of its scripts, or null when this person doesn't see it. */
export async function loadShoot(pool, who, shootId) {
  const id = asId(shootId);
  if (!id) return null;
  const params = [who.id];
  const where = visible(who, params);
  const [shoot, scripts] = await Promise.all([
    pool.query(
      `SELECT sh.id::text AS id, sh.user_id::text AS user_id, u.username, ${DAY}, ${TIME}, sh.place, sh.notes, sh.status, sh.footage_links, sh.remarks, sh.completed_at,
              sh.cameraman_id::text AS cameraman_id, ${CAMERAMAN}, cam.phone AS cameraman_phone
         FROM agency_shoots sh JOIN users u ON u.id = sh.user_id LEFT JOIN agency_members cam ON cam.id = sh.cameraman_id
        WHERE ${where} AND sh.id = $${params.length + 1}`, [...params, id]),
    pool.query(
      `SELECT s.id::text AS id, s.title, s.notes, s.reference FROM agency_shoot_scripts x JOIN agency_shoots sh ON sh.id = x.shoot_id JOIN scripts s ON s.id = x.script_id
        WHERE ${where} AND sh.id = $${params.length + 1} AND s.approved_status = 'approved' ORDER BY s.deadline NULLS LAST, lower(s.title), s.id`, [...params, id]),
  ]);
  return shoot.rows[0] ? { ...shoot.rows[0], scripts: scripts.rows } : null;
}

const text = (v) => (typeof v === 'string' ? v.trim() : '');

function isLink(v) {
  try {
    return v.length <= 1000 && ['http:', 'https:'].includes(new URL(v).protocol);
  } catch {
    return false;
  }
}

/** What each side may write. The admin and producers can correct everything. */
const REPORT = ['status', 'footage_links', 'remarks'];
const PLAN = ['cameraman_id', 'shoot_date', 'start_time', 'place', 'notes', 'script_ids'];

/** Checks the fields that are present; a new shoot needs a date. Returns { values } or { error }. */
export function readShootInput(body, fields, isNew = false) {
  const b = body && typeof body === 'object' ? body : {};
  const given = (k) => fields.includes(k) && b[k] !== undefined;
  const values = {};
  if (isNew || given('shoot_date')) {
    values.shoot_date = normaliseDate(b.shoot_date);
    if (!values.shoot_date) return { error: 'Choose the date of the shoot.' };
  }
  if (given('start_time')) {
    values.start_time = text(b.start_time) || null;
    if (values.start_time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(values.start_time)) return { error: 'Enter a valid start time.' };
  }
  if (given('cameraman_id')) {
    values.cameraman_id = b.cameraman_id ? asId(b.cameraman_id) : null;
    if (b.cameraman_id && !values.cameraman_id) return { error: 'Choose a cameraman from the list.' };
  }
  if (given('status')) {
    if (!STATUSES.includes(b.status)) return { error: 'Unknown status.' };
    values.status = b.status;
  }
  for (const [field, label, max] of [['place', 'Place', 300], ['notes', 'Notes', 5000], ['remarks', 'Remarks', 5000]]) {
    if (!given(field)) continue;
    values[field] = text(b[field]);
    if (values[field].length > max) return { error: `${label}: ${max.toLocaleString('en-US')} characters max.` };
  }
  if (given('footage_links')) {
    if (!Array.isArray(b.footage_links)) return { error: 'Footage links must be a list.' };
    values.footage_links = [...new Set(b.footage_links.map(text).filter(Boolean))];
    if (values.footage_links.length > LINKS_MAX) return { error: `Up to ${LINKS_MAX} footage links.` };
    if (!values.footage_links.every(isLink)) return { error: 'Every footage link must start with https:// or http://. Put each one on its own line.' };
  }
  if (given('script_ids')) {
    if (!Array.isArray(b.script_ids) || !b.script_ids.every(asId)) return { error: 'Choose scripts from the list.' };
    values.script_ids = [...new Set(b.script_ids.map(asId))];
    if (values.script_ids.length > SCRIPTS_MAX) return { error: `Up to ${SCRIPTS_MAX} scripts in one shoot.` };
  }
  return Object.keys(values).length ? { values } : { error: 'Nothing to change.' };
}

/** Whether this cameraman works for the producer of the client. */
const fitsClient = async (db, who, userId, memberId) => (await db.query(
  `SELECT 1 FROM agency_users au JOIN agency_members m ON m.producer_id = au.producer_id
    WHERE au.agency_id = $1 AND au.user_id = $2 AND m.id = $3 AND m.agency_id = $1 AND m.role = 'cameraman' AND m.is_active`, [who.id, userId, memberId])).rows.length > 0;
const WRONG_CAMERAMAN = { error: 'Choose a cameraman from the team of this client’s producer.', status: 400 };

/** Makes these the scripts of a shoot. New ones must be the client's, approved and unfinished; returns the ids that came or went, or null. */
async function setScripts(db, shootId, userId, ids) {
  const before = (await db.query('SELECT script_id::text AS id FROM agency_shoot_scripts WHERE shoot_id = $1', [shootId])).rows.map((r) => r.id);
  const added = ids.filter((id) => !before.includes(id));
  if (added.length) {
    const { rows } = await db.query("SELECT id FROM scripts WHERE id = ANY($1::bigint[]) AND user_id = $2 AND approved_status = 'approved' AND status <> 'completed' FOR SHARE", [added, userId]);
    if (rows.length !== added.length) return null;
    await db.query('INSERT INTO agency_shoot_scripts (shoot_id, script_id) SELECT $1, unnest($2::bigint[])', [shootId, added]);
  }
  const removed = before.filter((id) => !ids.includes(id));
  if (removed.length) await db.query('DELETE FROM agency_shoot_scripts WHERE shoot_id = $1 AND script_id = ANY($2::bigint[])', [shootId, removed]);
  return [...added, ...removed];
}

/** Writes the cameraman of each script's latest shoot into script_assignments. Another agency's assignment stays as it is. */
async function noteCameraman(db, who, scriptIds) {
  if (!scriptIds.length) return;
  await db.query(
    `INSERT INTO script_assignments (script_id, approved_status, agency_id, user_id, producer_id, cameraman_id)
     SELECT s.id, s.approved_status, au.agency_id, s.user_id, au.producer_id,
            (SELECT sh.cameraman_id FROM agency_shoot_scripts x JOIN agency_shoots sh ON sh.id = x.shoot_id
              WHERE x.script_id = s.id AND sh.agency_id = $1 AND sh.status <> 'cancelled' ORDER BY sh.shoot_date DESC, sh.id DESC LIMIT 1)
       FROM scripts s JOIN agency_users au ON au.agency_id = $1 AND au.user_id = s.user_id WHERE s.id = ANY($2::bigint[])
     ON CONFLICT (script_id) DO UPDATE SET cameraman_id = EXCLUDED.cameraman_id, updated_at = NOW()
      WHERE script_assignments.agency_id = EXCLUDED.agency_id`, [who.id, scriptIds]);
}

const WRONG_SCRIPTS = { error: 'One of these scripts can’t be added any more. Only approved scripts that aren’t completed can. Open the list again.', status: 409 };
/** Undoes everything in the transaction and answers with this. */
const stop = ({ error, status }) => { throw Object.assign(new Error(error), { status }); };

/** Plans a shoot. Returns { id }, or { error, status }. */
export async function addShoot(pool, who, body) {
  if (!leads(who)) return { error: 'Your role can’t do this.', status: 403 };
  const userId = asId(body?.user_id);
  if (!userId) return { error: 'Choose a client.', status: 400 };
  const { values, error } = readShootInput(body, PLAN, true);
  if (error) return { error, status: 400 };
  return withTx(async (db) => {
    if (!(await db.query(`${mine(who)} AND user_id = $2 FOR SHARE`, [who.id, userId])).rows.length) return { error: 'This user isn’t one of your clients.', status: 404 };
    if (values.cameraman_id && !(await fitsClient(db, who, userId, values.cameraman_id))) return WRONG_CAMERAMAN;
    const { rows } = await db.query(
      'INSERT INTO agency_shoots (agency_id, user_id, cameraman_id, shoot_date, start_time, place, notes) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id::text AS id',
      [who.id, userId, values.cameraman_id ?? null, values.shoot_date, values.start_time ?? null, values.place ?? '', values.notes ?? '']);
    const { id } = rows[0];
    await noteCameraman(db, who, (await setScripts(db, id, userId, values.script_ids ?? [])) ?? stop(WRONG_SCRIPTS));
    return { id };
  }, pool);
}

/** Changes the given fields. A cameraman only reports on their own shoot. Returns { ok }, or { error, status }. */
export async function editShoot(pool, who, shootId, body) {
  const { values, error } = readShootInput(body, leads(who) ? [...PLAN, ...REPORT] : REPORT);
  if (error) return { error, status: 400 };
  const id = asId(shootId);
  const params = [who.id];
  const where = visible(who, params);
  return withTx(async (db) => {
    const shoot = id && (await db.query(
      `SELECT sh.user_id::text AS user_id, sh.cameraman_id::text AS cameraman_id, sh.status FROM agency_shoots sh WHERE ${where} AND sh.id = $${params.length + 1} FOR UPDATE OF sh`, [...params, id])).rows[0];
    if (!shoot) return { error: 'Shoot not found.', status: 404 };
    if (!leads(who)) {
      if (shoot.status === 'cancelled') return { error: 'This shoot was cancelled.', status: 409 };
      if (values.status === 'cancelled') return { error: 'Only a producer or the admin can cancel a shoot.', status: 403 };
    }
    if (values.cameraman_id && values.cameraman_id !== shoot.cameraman_id && !(await fitsClient(db, who, shoot.user_id, values.cameraman_id))) return WRONG_CAMERAMAN;
    const { script_ids: scriptIds, ...columns } = values;
    const names = Object.keys(columns);
    const finished = values.status && (values.status === 'completed' ? ', completed_at = COALESCE(completed_at, NOW())' : ', completed_at = NULL');
    await db.query(`UPDATE agency_shoots SET ${names.map((c, i) => `${c} = $${i + 2}, `).join('')}updated_at = NOW()${finished ?? ''} WHERE id = $1`, [id, ...names.map((c) => columns[c])]);
    const moved = scriptIds ? (await setScripts(db, id, shoot.user_id, scriptIds)) ?? stop(WRONG_SCRIPTS) : [];
    if (moved.length || ['cameraman_id', 'status', 'shoot_date'].some((k) => values[k] !== undefined)) {
      const now = (await db.query('SELECT script_id::text AS id FROM agency_shoot_scripts WHERE shoot_id = $1', [id])).rows.map((r) => r.id);
      await noteCameraman(db, who, [...new Set([...now, ...moved])]);
    }
    return { ok: true };
  }, pool);
}
