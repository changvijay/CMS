import { seen } from './agencyScripts.js';
import { employee, problem } from './agencyMembers.js';
import { asId } from './scripts/store.js';

/**
 * The Team page, the page of one employee, the page of one client, and the notes on both.
 *
 * Remarks about an employee are written by the admin or the employee's producer. They stay hidden from the employee until
 * the writer of the remark, or the admin, shows them. Feedback about a client is written and read by everyone who works
 * with the client, never by the client: nothing here is part of the CMS login.
 *
 * `who` is the signed-in person from agencyFromToken; $1 is always their agency.
 */

export const NOTE_MAX = 2000;
const LIST_MAX = 20;
const OPEN = "sh.status IN ('scheduled', 'in_progress')";

const literal = (id) => {
  if (!/^\d{1,18}$/.test(String(id))) throw new Error('Not a member id.');
  return String(id);
};

/** The clients this person may open: their producer's, and for a cameraman also those of their own shoots. */
export function clientsOf(who) {
  const all = 'SELECT c.user_id FROM agency_users c WHERE c.agency_id = $1';
  if (who.role === 'admin') return all;
  if (who.role === 'producer') return `${all} AND c.producer_id = ${literal(who.memberId)}`;
  const team = who.producerId ? `c.producer_id = ${literal(who.producerId)}` : 'FALSE';
  if (who.role === 'writer') return `${all} AND ${team}`;
  if (who.role === 'cameraman') return `${all} AND (${team} OR EXISTS (SELECT 1 FROM agency_shoots x WHERE x.agency_id = $1 AND x.user_id = c.user_id AND x.cameraman_id = ${literal(who.memberId)}))`;
  return `${all} AND FALSE`;
}

const ownShoots = (who) => (who.role === 'cameraman' ? ` AND sh.cameraman_id = ${literal(who.memberId)}` : '');

/** Counts over scripts as `s`; $2 is today. */
const SCRIPT_COUNTS = `COUNT(*)::int AS scripts, COUNT(*) FILTER (WHERE s.status <> 'completed')::int AS pending, COUNT(*) FILTER (WHERE s.status = 'completed')::int AS completed,
  COUNT(*) FILTER (WHERE s.status <> 'completed' AND s.deadline < $2::date)::int AS overdue,
  COUNT(*) FILTER (WHERE s.approved_status = 'in_review')::int AS review, COUNT(*) FILTER (WHERE s.approved_status = 'changes')::int AS changes`;
/** Counts over shoots as `sh`; $2 is today. */
const SHOOT_COUNTS = `COUNT(*) FILTER (WHERE ${OPEN})::int AS shoots_open, COUNT(*) FILTER (WHERE sh.status = 'completed')::int AS shoots_done,
  COUNT(*) FILTER (WHERE ${OPEN} AND sh.shoot_date < $2::date)::int AS shoots_late,
  COUNT(*) FILTER (WHERE sh.status = 'completed' AND sh.footage_links = '{}')::int AS no_footage`;

const CLIENT = `SELECT u.id::text AS id, u.username, au.gender, au.producer_id::text AS producer_id, p.full_name AS producer,
  to_char(au.created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS onboarded`;

/** The clients with their counts: scripts, or for a cameraman (who doesn't see scripts) their own shoots. */
async function listClients(pool, who, today, only = '') {
  const camera = who.role === 'cameraman';
  return (await pool.query(
    `${CLIENT}, n.* FROM agency_users au JOIN users u ON u.id = au.user_id LEFT JOIN agency_members p ON p.id = au.producer_id
      CROSS JOIN LATERAL (${camera
    ? `SELECT ${SHOOT_COUNTS} FROM agency_shoots sh WHERE sh.agency_id = $1 AND sh.user_id = u.id${ownShoots(who)}`
    : `SELECT ${SCRIPT_COUNTS} FROM scripts s WHERE s.user_id = u.id AND ${seen(who)}`}) n
      WHERE au.agency_id = $1 AND au.user_id IN (${clientsOf(who)})${only} ORDER BY lower(u.username), u.id`, [who.id, today])).rows;
}

const MEMBER_COUNTS = (who) => `CROSS JOIN LATERAL (SELECT ${SCRIPT_COUNTS} FROM script_assignments a JOIN scripts s ON s.id = a.script_id
     WHERE a.agency_id = $1 AND a.writer_id = m.id AND s.user_id IN (${clientsOf(who)})) sc
   CROSS JOIN LATERAL (SELECT ${SHOOT_COUNTS} FROM agency_shoots sh WHERE sh.agency_id = $1 AND sh.cameraman_id = m.id AND sh.user_id IN (${clientsOf(who)})) st`;

/** { members, clients }: everyone for the admin; for a producer their team and clients; for the others only their clients. */
export async function loadTeam(pool, who, today) {
  const leads = who.role === 'admin' || who.role === 'producer';
  const [members, clients] = await Promise.all([
    leads ? pool.query(
      `${employee()}, sc.*, st.* FROM agency_members m ${MEMBER_COUNTS(who)}
        WHERE m.agency_id = $1${who.role === 'admin' ? '' : ` AND (m.id = ${literal(who.memberId)} OR m.producer_id = ${literal(who.memberId)})`}
        ORDER BY m.is_active DESC, lower(m.full_name), m.id`, [who.id, today]) : { rows: [] },
    listClients(pool, who, today),
  ]);
  return { members: members.rows, clients };
}

/** An employee as far as this person may look: the admin at everyone, a producer at their team, everyone at themself. */
async function findMember(db, who, memberId) {
  const id = memberId === 'me' ? who.memberId : asId(memberId);
  if (!id) return null;
  const { rows } = await db.query('SELECT id::text AS id, full_name, role, producer_id::text AS producer_id FROM agency_members WHERE id = $2 AND agency_id = $1', [who.id, id]);
  const m = rows[0];
  if (!m) return null;
  const self = Boolean(who.memberId) && m.id === String(who.memberId);
  const leads = !self && (who.role === 'admin' || (who.role === 'producer' && m.producer_id === String(who.memberId)));
  return self || leads ? { ...m, self, leads } : null;
}

const unfinishedScripts = async (pool, who, where) => (await pool.query(
  `SELECT s.id::text AS id, u.username, s.title, s.status, s.approved_status, to_char(s.deadline, 'YYYY-MM-DD') AS deadline FROM scripts s JOIN users u ON u.id = s.user_id
    WHERE s.user_id IN (${clientsOf(who)}) AND ${seen(who)} AND s.status <> 'completed' AND ${where} ORDER BY s.deadline NULLS LAST, lower(s.title), s.id LIMIT ${LIST_MAX}`, [who.id])).rows;

const openShoots = async (pool, who, where) => (await pool.query(
  `SELECT sh.id::text AS id, u.username, to_char(sh.shoot_date, 'YYYY-MM-DD') AS shoot_date, to_char(sh.start_time, 'HH24:MI') AS start_time, sh.place, sh.status, cam.full_name AS cameraman
     FROM agency_shoots sh JOIN users u ON u.id = sh.user_id LEFT JOIN agency_members cam ON cam.id = sh.cameraman_id
    WHERE sh.agency_id = $1 AND sh.user_id IN (${clientsOf(who)})${ownShoots(who)} AND ${OPEN} AND ${where}
    ORDER BY sh.shoot_date, sh.start_time NULLS LAST, sh.id LIMIT ${LIST_MAX}`, [who.id])).rows;

/** `can_change`: the admin, and whoever wrote the remark. */
const NOTE = (who) => `id::text AS id, person, text, shown, created_at, ${who.role === 'admin' ? 'TRUE' : `COALESCE(author_id = ${literal(who.memberId)}, FALSE)`} AS can_change`;

/** Everything on an employee's page, or null when this person may not open it. An employee gets only the remarks shown to them. */
export async function loadMember(pool, who, memberId, today) {
  const found = await findMember(pool, who, memberId);
  if (!found) return null;
  const { id, role, self, leads } = found;
  const [member, team, scripts, shoots, notes] = await Promise.all([
    pool.query(
      `${employee(who.role === 'admin' ? ', m.last_login_at' : '')}, p.full_name AS producer, sc.*, st.* FROM agency_members m LEFT JOIN agency_members p ON p.id = m.producer_id ${MEMBER_COUNTS(who)}
        WHERE m.agency_id = $1 AND m.id = $3`, [who.id, today, id]),
    // Their clients, and a producer's people. For themself and for a producer this is already only what they see.
    loadTeam(pool, who, today),
    role === 'writer' ? unfinishedScripts(pool, who, `EXISTS (SELECT 1 FROM script_assignments w WHERE w.script_id = s.id AND w.agency_id = $1 AND w.writer_id = ${id})`) : [],
    role === 'cameraman' ? openShoots(pool, who, `sh.cameraman_id = ${id}`) : [],
    pool.query(`SELECT ${NOTE(who)} FROM agency_notes WHERE agency_id = $1 AND member_id = $2${self ? ' AND shown' : ''} ORDER BY id DESC LIMIT 100`, [who.id, id]),
  ]);
  const boss = role === 'producer' ? id : found.producer_id;
  return {
    member: member.rows[0],
    self,
    can_write: leads,
    clients: self ? team.clients : team.clients.filter((c) => boss && c.producer_id === boss),
    people: role === 'producer' ? team.members.filter((m) => m.producer_id === id) : [],
    scripts,
    shoots,
    notes: notes.rows,
  };
}

/** Everything on a client's page, or null when this person doesn't work with the client. */
export async function loadClient(pool, who, clientId, today) {
  const id = asId(clientId);
  const client = id && (await listClients(pool, who, today, ` AND au.user_id = ${literal(id)}`))[0];
  if (!client) return null;
  const leads = who.role === 'admin' || who.role === 'producer';
  const [people, scripts, shoots, notes, sees] = await Promise.all([
    client.producer_id ? pool.query(
      `SELECT id::text AS id, full_name, role, gender FROM agency_members WHERE agency_id = $1 AND is_active AND (id = $2 OR producer_id = $2)
        ORDER BY role = 'producer' DESC, role = 'writer' DESC, lower(full_name), id`, [who.id, client.producer_id]) : { rows: [] },
    who.role === 'cameraman' ? [] : unfinishedScripts(pool, who, `s.user_id = ${literal(id)}`),
    leads || who.role === 'cameraman' ? openShoots(pool, who, `sh.user_id = ${literal(id)}`) : [],
    pool.query('SELECT id::text AS id, person, text, created_at FROM agency_notes WHERE agency_id = $1 AND user_id = $2 ORDER BY id DESC LIMIT 100', [who.id, id]),
    who.role === 'admin' ? pool.query('SELECT see_health, see_changes FROM agency_users WHERE agency_id = $1 AND user_id = $2', [who.id, id]) : null,
  ]);
  return { client, people: people.rows, scripts, shoots, notes: notes.rows, ...(sees && { sees: sees.rows[0] }) };
}

function readText(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw problem('Write something first.');
  if (text.length > NOTE_MAX) throw problem(`Keep it under ${NOTE_MAX.toLocaleString('en-US')} characters.`);
  return text;
}

/** Adds a remark about an employee, hidden from them. Returns the note, or null when this person can't open the employee. */
export async function addRemark(pool, who, memberId, body) {
  const member = await findMember(pool, who, memberId);
  if (!member) return null;
  if (!member.leads) throw problem('Only the admin or the producer can write remarks.', 403);
  return (await pool.query(
    `INSERT INTO agency_notes (agency_id, member_id, author_id, person, text) VALUES ($1, $2, $3, $4, $5) RETURNING ${NOTE(who)}`,
    [who.id, member.id, who.memberId ?? null, who.person, readText(body?.text)])).rows[0];
}

/** Shows a remark to the employee it is about, or hides it again. Returns { shown }, or null when it isn't this person's to change. */
export async function showRemark(pool, who, noteId, shown) {
  if (typeof shown !== 'boolean') throw problem('shown must be true or false.');
  const id = asId(noteId);
  if (!id || !['admin', 'producer'].includes(who.role)) return null;
  // A producer changes only their own remarks, about people who are still in their team.
  const own = who.role === 'admin' ? '' : ` AND n.author_id = ${literal(who.memberId)} AND EXISTS (SELECT 1 FROM agency_members m WHERE m.id = n.member_id AND m.producer_id = ${literal(who.memberId)})`;
  return (await pool.query(`UPDATE agency_notes n SET shown = $3 WHERE n.id = $2 AND n.agency_id = $1 AND n.member_id IS NOT NULL${own} RETURNING n.shown`, [who.id, id, shown])).rows[0] ?? null;
}

/** Adds feedback about a client. Returns the note, or null when this person doesn't work with the client. */
export async function addFeedback(pool, who, clientId, body) {
  const id = asId(clientId);
  if (!id) return null;
  const text = readText(body?.text);
  return (await pool.query(
    `INSERT INTO agency_notes (agency_id, user_id, author_id, person, text) SELECT $1, c.user_id, $3, $4, $5 FROM (${clientsOf(who)} AND c.user_id = $2) c
     RETURNING id::text AS id, person, text, created_at`, [who.id, id, who.memberId ?? null, who.person, text])).rows[0] ?? null;
}
