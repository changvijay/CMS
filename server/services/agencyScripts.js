import { shootsBetween, shootsOfScript } from './agencyShoots.js';
import { buildAgencyTemplate, parseImport } from './scripts/excel.js';
import { ARCHIVED, LIST_PAGE, asId, checkLinks, getScript, insertImported, insertScript, likeText, withTx, writeScript } from './scripts/store.js';
import { applyGoalChanges, goalLinkChanges } from './scripts/goalProgress.js';
import { SCRIPT_FIELDS, mergeFields, validateScript } from './scripts/validation.js';

/**
 * The scripts and to-dos of the users (clients) shared with an agency. Each query starts from agency_users, so an agency
 * never reads, adds or changes anything for a user it wasn't given. No emails or phone numbers leave this file.
 *
 * `who` is the signed-in person from agencyFromToken. The admin works with every client, a producer with their own clients,
 * and a writer with the scripts they were given for their producer's clients. Finance reads every client's scripts and
 * changes none: the routes that write don't let them in. A script the client writes is approved from
 * the start; one written here stays hidden from the client until it is approved.
 */

/** A member's id inside SQL. It comes from our own database, and anything but digits stops the query. */
const literal = (id) => {
  if (!/^\d{1,18}$/.test(String(id))) throw new Error('Not a member id.');
  return String(id);
};

/** The clients this person works for. An unknown role gets none. */
export const mine = (who) => {
  const all = 'SELECT user_id FROM agency_users WHERE agency_id = $1';
  if (who.role === 'admin' || who.role === 'finance') return all;
  if (who.role === 'producer') return `${all} AND producer_id = ${literal(who.memberId)}`;
  if (who.role === 'writer' && who.producerId) return `${all} AND producer_id = ${literal(who.producerId)}`;
  return `${all} AND FALSE`;
};

/** Which of those clients' scripts (as `s`): not the unapproved ones of another agency, and for a writer only their own. */
export const seen = (who) => (who.role === 'writer'
  ? `EXISTS (SELECT 1 FROM script_assignments a WHERE a.script_id = s.id AND a.agency_id = $1 AND a.writer_id = ${literal(who.memberId)})`
  : "(s.approved_status = 'approved' OR EXISTS (SELECT 1 FROM script_assignments a WHERE a.script_id = s.id AND a.agency_id = $1))");

const canApprove = (who) => who.role === 'admin' || who.role === 'producer';
const WRITER = '(SELECT m.full_name FROM script_assignments a JOIN agency_members m ON m.id = a.writer_id WHERE a.script_id = s.id AND a.agency_id = $1)';

/** The agency's users with their counts, most overdue first. `today` is YYYY-MM-DD. */
export async function listUsers(pool, who, today) {
  const { rows } = await pool.query(
    `SELECT u.id::text AS id, u.username, s.scripts, s.completed, s.archived, s.in_progress, s.overdue_scripts, s.week, s.undated, s.review, s.changes, s.draft, ${who.role === 'writer' ? '0' : 't.overdue_todos'} AS overdue_todos
       FROM agency_users au
       JOIN users u ON u.id = au.user_id
       CROSS JOIN LATERAL (
         SELECT COUNT(*)::int AS scripts,
                COUNT(*) FILTER (WHERE status = 'completed')::int AS completed,
                COUNT(*) FILTER (WHERE ${ARCHIVED})::int AS archived,
                COUNT(*) FILTER (WHERE status = 'in_progress')::int AS in_progress,
                COUNT(*) FILTER (WHERE status <> 'completed' AND deadline < $2::date)::int AS overdue_scripts,
                COUNT(*) FILTER (WHERE status <> 'completed' AND deadline BETWEEN $2::date AND $2::date + 6)::int AS week,
                COUNT(*) FILTER (WHERE status <> 'completed' AND deadline IS NULL)::int AS undated,
                COUNT(*) FILTER (WHERE approved_status = 'in_review')::int AS review,
                COUNT(*) FILTER (WHERE approved_status = 'changes')::int AS changes,
                COUNT(*) FILTER (WHERE approved_status = 'draft')::int AS draft
           FROM scripts s WHERE user_id = u.id AND ${seen(who)}) s
       CROSS JOIN LATERAL (
         SELECT COUNT(*) FILTER (WHERE NOT completed AND due_date < $2::date)::int AS overdue_todos
           FROM script_todos WHERE user_id = u.id) t
      WHERE au.agency_id = $1 AND au.user_id IN (${mine(who)})
      ORDER BY s.overdue_scripts + t.overdue_todos DESC, lower(u.username), u.id`, [who.id, today]);
  return rows;
}

/** Everything with a date in the range, each with its user, without archived scripts. A writer gets no shoots, and no to-dos: those are the client's own. */
export async function loadCalendar(pool, who, from, to) {
  const [scripts, todos, shoots] = await Promise.all([
    pool.query(
      `SELECT s.id::text AS id, s.user_id::text AS user_id, u.username, s.title, s.status, to_char(s.deadline, 'YYYY-MM-DD') AS deadline
         FROM scripts s JOIN users u ON u.id = s.user_id
        WHERE s.user_id IN (${mine(who)}) AND ${seen(who)} AND s.deadline BETWEEN $2 AND $3 AND NOT ${ARCHIVED}
        ORDER BY s.deadline, lower(u.username), s.title`, [who.id, from, to]),
    who.role === 'writer' ? { rows: [] } : pool.query(
      `SELECT t.id::text AS id, t.user_id::text AS user_id, u.username, t.text, t.completed, t.priority, to_char(t.due_date, 'YYYY-MM-DD') AS due_date
         FROM script_todos t JOIN users u ON u.id = t.user_id
        WHERE t.user_id IN (${mine(who)}) AND t.due_date BETWEEN $2 AND $3
        ORDER BY t.due_date, t.completed, lower(u.username), t.text`, [who.id, from, to]),
    shootsBetween(pool, who, from, to),
  ]);
  return { scripts: scripts.rows, todos: todos.rows, shoots };
}

/** What a script of this user can be filed under and which writers can get it, or null when the user isn't this person's client. */
export async function loadUserLists(pool, who, userId) {
  const id = asId(userId);
  if (!id || !(await pool.query(`${mine(who)} AND user_id = $2`, [who.id, id])).rows.length) return null;
  const [folders, categories, goals, writers] = await Promise.all([
    pool.query('SELECT id::text AS id, name FROM script_folders WHERE user_id = $1 ORDER BY lower(name)', [id]),
    pool.query('SELECT id::text AS id, name, color FROM script_categories WHERE user_id = $1 ORDER BY lower(name)', [id]),
    pool.query('SELECT id::text AS id, title, current_progress, target_value, completed FROM script_goals WHERE user_id = $1 ORDER BY created_at', [id]),
    canApprove(who) ? pool.query(`${WRITERS} ORDER BY lower(m.full_name)`, [who.id, id]) : { rows: [] },
  ]);
  return { folders: folders.rows, categories: categories.rows, goals: goals.rows, writers: writers.rows };
}

/** The writers of the client's producer. */
const WRITERS = `SELECT m.id::text AS id, m.full_name AS name FROM agency_users au JOIN agency_members m ON m.producer_id = au.producer_id
  WHERE au.agency_id = $1 AND au.user_id = $2 AND m.agency_id = $1 AND m.role = 'writer' AND m.is_active`;

/** Notes who works on a script. A script belongs to one agency's team; returns false when another one has it. */
async function assign(db, who, scriptId, userId, writerId) {
  const { rowCount } = await db.query(
    `INSERT INTO script_assignments (script_id, approved_status, agency_id, user_id, producer_id, writer_id)
     SELECT s.id, s.approved_status, $1, s.user_id, (SELECT producer_id FROM agency_users WHERE agency_id = $1 AND user_id = $3), $4
       FROM scripts s WHERE s.id = $2 AND s.user_id = $3
     ON CONFLICT (script_id) DO UPDATE SET writer_id = EXCLUDED.writer_id, producer_id = EXCLUDED.producer_id, updated_at = NOW()
      WHERE script_assignments.agency_id = EXCLUDED.agency_id`, [who.id, scriptId, userId, writerId]);
  return rowCount > 0;
}

const logReview = (db, who, scriptId, action, comment = '') => db.query(
  'INSERT INTO script_reviews (script_id, agency_id, member_id, person, action, comment) VALUES ($1,$2,$3,$4,$5,$6)',
  [scriptId, who.id, who.memberId ?? null, who.person, action, comment]);

/** Checks the writer someone chose: { writerId } (null = nobody), or { error }. A writer always writes for themself. */
async function chosenWriter(db, who, userId, value) {
  if (who.role === 'writer') return { writerId: who.memberId };
  if (value === undefined || value === null || value === '') return { writerId: null };
  const id = asId(value);
  const { rows } = await db.query(`${WRITERS} AND m.id = $3`, [who.id, userId, id]);
  return rows.length ? { writerId: id } : { error: 'Choose a writer from the team of this client’s producer.', status: 400 };
}

/** Adds one script to a client: a draft, or with `submit` one that waits for approval. Returns { id }, or { error, status }. */
export async function addScript(pool, who, body) {
  const input = body && typeof body === 'object' ? body : {};
  const userId = asId(input.user_id);
  if (!userId) return { error: 'Choose a user.', status: 400 };
  const { errors, value } = validateScript(input);
  if (errors.length) return { error: errors.join(' '), status: 400 };
  return withTx(async (db) => {
    const { rows } = await db.query(`${mine(who)} AND user_id = $2 FOR SHARE`, [who.id, userId]);
    if (!rows.length) return { error: 'This user isn’t one of your clients.', status: 404 };
    // The goal and folder must be this user's own; categories that aren't are left out by insertScript.
    const problem = await checkLinks(userId, value, db);
    if (problem) return { error: problem, status: 400 };
    const writer = await chosenWriter(db, who, userId, input.writer_id);
    if (writer.error) return writer;
    const id = String(await insertScript(db, userId, value, input.submit === true ? 'in_review' : 'draft'));
    await assign(db, who, id, userId, writer.writerId);
    if (input.submit === true) await logReview(db, who, id, 'submitted');
    return { id };
  }, pool);
}

/** The groups of the Scripts page. Those up to `archived` together hold every script once; `$2` is today. "week" is the next 7 days, today included. */
const GROUPS = {
  late: "s.status <> 'completed' AND s.deadline < $2::date",
  week: "s.status <> 'completed' AND s.deadline BETWEEN $2::date AND $2::date + 6",
  later: "s.status <> 'completed' AND s.deadline > $2::date + 6",
  undated: "s.status <> 'completed' AND s.deadline IS NULL",
  completed: `s.status = 'completed' AND NOT ${ARCHIVED}`,
  archived: ARCHIVED,
  // By approval, whatever the date.
  review: "s.approved_status = 'in_review'",
  changes: "s.approved_status = 'changes'",
  draft: "s.approved_status = 'draft'",
};

/** Grouped by user, the list starts with a few scripts of each user; "Show more" adds more of one user. */
const LANE_FIRST = 5;
const LANE_MORE = 10;
const lanePages = (total) => 1 + Math.ceil(Math.max(0, total - LANE_FIRST) / LANE_MORE);

/** The ORDER BY of a list. `day` is the date the list goes by. Undated ones come last in both directions. */
function orderOf(day, by, sort) {
  const earliest = `${day} ASC NULLS LAST`;
  const orders = { earliest, latest: `${day} DESC NULLS LAST`, title: 'lower(s.title)', progress: `(s.status = 'in_progress') DESC, ${earliest}` };
  const known = Object.hasOwn(orders, String(sort)) ? String(sort) : 'earliest';
  // By week (from Sunday, like the calendar) the weeks stay together and the order applies inside each.
  const week = by === 'date' ? `${day}::date - EXTRACT(DOW FROM ${day})::int ${known === 'latest' ? 'DESC' : 'ASC'} NULLS LAST, ` : '';
  return `${week}${orders[known]}, lower(u.username), s.id`;
}

/**
 * One page of scripts, titles only, of all the agency's users or of `userId`. With `q` every script that matches,
 * otherwise those of `group` (overdue ones when it isn't a known group). `sort` is earliest, latest, title or progress.
 * `by` 'user' without a user gives `lanes`: each user's total and first scripts, whoever has most first; with one, a page of that lane.
 * `first` is a lane's earliest deadline; overdue lanes also count what is over 7 (`late7`) and over 21 days late (`late21`).
 */
export async function listScripts(pool, who, { today, group, userId, q, page, by, sort } = {}) {
  const params = [who.id];
  const where = [`s.user_id IN (${mine(who)})`, seen(who)];
  const search = String(q ?? '').trim();
  const known = Object.hasOwn(GROUPS, String(group)) ? String(group) : 'late';
  if (search) {
    params.push(likeText(search));
    where.push('(s.title ILIKE $2 OR s.notes ILIKE $2 OR s.reference ILIKE $2)');
  } else {
    if (GROUPS[known].includes('$2')) params.push(today);
    where.push(GROUPS[known]);
  }
  if (userId) {
    params.push(asId(userId));
    where.push(`s.user_id = $${params.length}`);
  }
  // Finished scripts go by when they were last changed, undated ones by when they were added.
  const finished = !search && ['completed', 'archived'].includes(known);
  const day = finished ? 's.modified_at' : !search && known === 'undated' ? 's.created_at' : 's.deadline';
  const order = orderOf(day, by, sort);
  const columns = `s.id::text AS id, s.user_id::text AS user_id, u.username, s.title, s.status, s.approved_status, ${WRITER} AS writer, to_char(s.deadline, 'YYYY-MM-DD') AS deadline${finished ? ", to_char(s.modified_at, 'YYYY-MM-DD') AS updated" : ''}`;
  const from = `FROM scripts s JOIN users u ON u.id = s.user_id WHERE ${where.join(' AND ')}`;

  if (by === 'user' && !userId) {
    const late = !search && known === 'late';
    const { rows } = await pool.query(
      `SELECT * FROM (
         SELECT ${columns}, ROW_NUMBER() OVER (PARTITION BY s.user_id ORDER BY ${order})::int AS place, COUNT(*) OVER lane::int AS total,
                to_char(MIN(s.deadline) OVER lane, 'YYYY-MM-DD') AS first${late ? `,
                COUNT(*) FILTER (WHERE s.deadline < $2::date - 7) OVER lane::int AS late7, COUNT(*) FILTER (WHERE s.deadline < $2::date - 21) OVER lane::int AS late21` : ''}
           ${from} WINDOW lane AS (PARTITION BY s.user_id)
       ) x WHERE place <= ${LANE_FIRST} ORDER BY total DESC, lower(username), user_id, place`, params);
    const lanes = new Map();
    for (const { place: _place, total, first, late7, late21, ...script } of rows) {
      if (!lanes.has(script.user_id)) lanes.set(script.user_id, { user_id: script.user_id, username: script.username, scripts: [], total, pages: lanePages(total), first, ...(late && { late7, late21 }) });
      lanes.get(script.user_id).scripts.push(script);
    }
    const all = [...lanes.values()];
    return { scripts: [], lanes: all, total: all.reduce((n, l) => n + l.total, 0), pages: 1 };
  }

  const wanted = Math.min(Math.max(parseInt(page, 10) || 1, 1), 10000);
  const lane = by === 'user';
  const size = !lane ? LIST_PAGE : wanted === 1 ? LANE_FIRST : LANE_MORE;
  const skip = !lane ? (wanted - 1) * LIST_PAGE : wanted === 1 ? 0 : LANE_FIRST + (wanted - 2) * LANE_MORE;
  const [count, found] = await Promise.all([
    pool.query(`SELECT COUNT(*)::int AS n FROM scripts s WHERE ${where.join(' AND ')}`, params),
    pool.query(`SELECT ${columns} ${from} ORDER BY ${order} LIMIT ${size} OFFSET ${skip}`, params),
  ]);
  const total = count.rows[0]?.n ?? 0;
  return { scripts: found.rows, total, pages: lane ? lanePages(total) : Math.max(1, Math.ceil(total / LIST_PAGE)) };
}

/** What the Scripts page shows when it opens: the users, the calendar of the range, and the first scripts of the chosen group. */
export async function openPage(pool, who, { today, from, to, ...list }) {
  const [users, calendar, first] = await Promise.all([
    listUsers(pool, who, today),
    loadCalendar(pool, who, from, to),
    listScripts(pool, who, { today, ...list }),
  ]);
  return { users, calendar, list: first };
}

/** Who a script belongs to, or null when this person doesn't work on it. */
async function ownerOf(db, who, scriptId, lock = '') {
  const id = asId(scriptId);
  if (!id) return null;
  return (await db.query(
    `SELECT s.user_id::text AS id, u.username, s.approved_status FROM scripts s JOIN users u ON u.id = s.user_id
      WHERE s.id = $2 AND s.user_id IN (${mine(who)}) AND ${seen(who)} ${lock}`, [who.id, id])).rows[0] ?? null;
}

/** A script with its text, its user, its writer, its approval so far and its shoots, for the editor. */
export async function loadScript(pool, who, scriptId) {
  const owner = await ownerOf(pool, who, scriptId);
  if (!owner) return null;
  const { approved_status: approved, ...user } = owner;
  const [script, writer, reviews, shoots] = await Promise.all([
    getScript(pool, user.id, asId(scriptId), { hidden: true }),
    pool.query('SELECT m.id::text AS id, m.full_name AS name FROM script_assignments a JOIN agency_members m ON m.id = a.writer_id WHERE a.script_id = $2 AND a.agency_id = $1', [who.id, asId(scriptId)]),
    pool.query('SELECT id::text AS id, person, action, comment, created_at FROM script_reviews WHERE script_id = $2 AND agency_id = $1 ORDER BY id DESC LIMIT 50', [who.id, asId(scriptId)]),
    shootsOfScript(pool, who, asId(scriptId)),
  ]);
  return script ? { script, user, approved_status: approved, writer: writer.rows[0] ?? null, reviews: reviews.rows, shoots } : null;
}

/**
 * Changes the given fields of a script. `modified_at` is the version the agency opened: when the user saved something
 * after that, nothing is written, so neither side's text is lost. Returns { ok } or { error, status }.
 */
export async function editScript(pool, who, scriptId, body) {
  const patch = body && typeof body === 'object' ? body : {};
  return withTx(async (db) => {
    const user = await ownerOf(db, who, scriptId, 'FOR UPDATE OF s');
    const existing = user && await getScript(db, user.id, asId(scriptId), { hidden: true });
    if (!existing) return { error: 'Script not found.', status: 404 };
    if (new Date(existing.modified_at).getTime() !== new Date(patch.modified_at).getTime()) {
      return { error: 'Someone changed this script after you opened it. Copy your text, then open the script again.', status: 409 };
    }
    const { errors, value } = validateScript(mergeFields(existing, patch, SCRIPT_FIELDS));
    const problem = errors.length ? errors.join(' ') : await checkLinks(user.id, value, db);
    if (problem) return { error: problem, status: 400 };
    await writeScript(db, user.id, existing, value, patch.category_ids !== undefined, user.approved_status === 'approved');
    return { ok: true };
  }, pool);
}

/** Gives a script to a writer, or takes it back with an empty id. Returns { ok } or { error, status }. */
export async function assignWriter(pool, who, scriptId, writerId) {
  if (!canApprove(who)) return { error: 'Your role can’t do this.', status: 403 };
  return withTx(async (db) => {
    const user = await ownerOf(db, who, scriptId, 'FOR UPDATE OF s');
    if (!user) return { error: 'Script not found.', status: 404 };
    const writer = await chosenWriter(db, who, user.id, writerId);
    if (writer.error) return writer;
    return (await assign(db, who, asId(scriptId), user.id, writer.writerId)) ? { ok: true } : { error: 'Another agency already works on this script.', status: 409 };
  }, pool);
}

/** Approving shows a script to the client: it counts toward its goal from now on, and is new to them. */
async function approve(db, who, id, userId) {
  const { rows } = await db.query("UPDATE scripts SET approved_status = 'approved', modified_at = NOW() WHERE id = $1 RETURNING goal_id", [id]);
  await applyGoalChanges(db, userId, goalLinkChanges(null, rows[0].goal_id));
  await logReview(db, who, id, 'approved');
}

/**
 * One step of a script's approval: 'submit', 'approve' or 'changes' (send back, with a comment). `modified_at` is the version
 * that was read, so nobody approves text they haven't seen. An approved script stays approved. Returns { ok } or { error, status }.
 */
export async function reviewScript(pool, who, scriptId, body) {
  const { action, modified_at: version } = body && typeof body === 'object' ? body : {};
  const comment = typeof body?.comment === 'string' ? body.comment.trim() : '';
  if (!['submit', 'approve', 'changes'].includes(action)) return { error: 'Unknown step.', status: 400 };
  if (action !== 'submit' && !canApprove(who)) return { error: 'Only a producer or the admin can approve scripts.', status: 403 };
  if (action === 'changes' && !comment) return { error: 'Write what needs to change.', status: 400 };
  if (comment.length > 2000) return { error: 'Keep the feedback under 2,000 characters.', status: 400 };
  return withTx(async (db) => {
    const user = await ownerOf(db, who, scriptId, 'FOR UPDATE OF s');
    if (!user) return { error: 'Script not found.', status: 404 };
    const id = asId(scriptId);
    const from = action === 'submit' ? ['draft', 'changes'] : ['in_review'];
    if (!from.includes(user.approved_status)) return { error: 'Someone already moved this script on. Open it again to see where it is.', status: 409 };
    if (action !== 'submit') {
      const now = await getScript(db, user.id, id, { hidden: true });
      if (new Date(now.modified_at).getTime() !== new Date(version).getTime()) return { error: 'This script changed after you opened it. Open it again and read the new version.', status: 409 };
    }
    if (action === 'approve') {
      await approve(db, who, id, user.id);
    } else {
      await db.query('UPDATE scripts SET approved_status = $2 WHERE id = $1', [id, action === 'submit' ? 'in_review' : 'changes']);
      await logReview(db, who, id, action === 'submit' ? 'submitted' : 'changes', comment);
    }
    return { ok: true };
  }, pool);
}

/** Approves everything that waits, of one client or all. `count` is how many the person saw; nothing happens when that changed. */
export async function approveAll(pool, who, { user, count } = {}) {
  if (!canApprove(who)) return { error: 'Only a producer or the admin can approve scripts.', status: 403 };
  return withTx(async (db) => {
    const { rows } = await db.query(
      `SELECT s.id::text AS id, s.user_id::text AS user_id FROM scripts s
        WHERE s.user_id IN (${mine(who)}) AND ${seen(who)} AND ${GROUPS.review}${user ? ' AND s.user_id = $2' : ''} ORDER BY s.id FOR UPDATE OF s`, user ? [who.id, asId(user)] : [who.id]);
    if (rows.length !== count) return { error: 'The list changed. Refresh it and look again.', status: 409 };
    for (const s of rows) await approve(db, who, s.id, s.user_id);
    return { approved: rows.length };
  }, pool);
}

const namesOf = async (db, who) => (await db.query(
  `SELECT u.id::text AS id, u.username FROM users u WHERE u.id IN (${mine(who)}) ORDER BY lower(u.username), u.id`, [who.id])).rows;

export const importTemplate = async (pool, who) => buildAgencyTemplate(await namesOf(pool, who));

/** The agency's users with what each already has, for matching the rows of a file. */
async function usersToMatch(db, who) {
  const read = async (sql) => {
    const byUser = new Map();
    for (const row of (await db.query(sql, [who.id])).rows) {
      if (!byUser.has(row.user_id)) byUser.set(row.user_id, []);
      byUser.get(row.user_id).push(row);
    }
    return (id) => byUser.get(id) ?? [];
  };
  const users = await namesOf(db, who);
  const existing = await read(`SELECT s.user_id::text AS user_id, s.title, f.name AS folder FROM scripts s LEFT JOIN script_folders f ON f.id = s.folder_id WHERE s.user_id IN (${mine(who)}) AND ${seen(who)}`);
  const categories = await read(`SELECT user_id::text AS user_id, id, name FROM script_categories WHERE user_id IN (${mine(who)})`);
  const goals = await read(`SELECT user_id::text AS user_id, id, title FROM script_goals WHERE user_id IN (${mine(who)}) ORDER BY created_at`);
  const folders = await read(`SELECT user_id::text AS user_id, id, name FROM script_folders WHERE user_id IN (${mine(who)})`);
  return users.map((u) => ({ ...u, existing: existing(u.id), categories: categories(u.id), goals: goals(u.id), folders: folders(u.id) }));
}

/** Checks a file for several users and, with `commit`, saves it: every row or none. The scripts then wait for approval. */
export async function importFile(pool, who, buffer, commit) {
  const insert = async (db, userId, row) => {
    const id = String(await insertScript(db, userId, row, 'in_review'));
    await assign(db, who, id, userId, null);
    await logReview(db, who, id, 'submitted');
    return id;
  };
  return withTx(async (db) => {
    // While saving, the owner can't take a user away from the agency halfway through.
    if (commit) await db.query(`${mine(who)} FOR SHARE`, [who.id]);
    const users = await usersToMatch(db, who);
    const parsed = await parseImport(buffer, { users });
    const perUser = users.map((u) => ({ ...u, rows: parsed.rows.filter((r) => r.user_id === u.id) })).filter((u) => u.rows.length);
    const summary = {
      count: parsed.rows.length,
      imported: 0,
      errors: parsed.errors.slice(0, 10),
      error_count: parsed.errors.length,
      warnings: parsed.warnings.slice(0, 20),
      warning_count: parsed.warnings.length,
      per_user: perUser.map((u) => ({ id: u.id, username: u.username, count: u.rows.length })),
    };
    if (parsed.errors.length) return { ...summary, error: parsed.errors[0] };
    if (!commit) return summary;
    for (const u of perUser) {
      const newFolders = parsed.newFolders.filter((f) => f.user_id === u.id).map((f) => f.name);
      summary.imported += await insertImported(db, u.id, { rows: u.rows, newFolders, folders: u.folders }, insert);
    }
    return summary;
  }, pool);
}
