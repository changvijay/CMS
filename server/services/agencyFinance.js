import { mine, seen } from './agencyScripts.js';
import { problem } from './agencyMembers.js';
import { LIST_PAGE, asId, likeText, withTx } from './scripts/store.js';
import { normaliseDate } from './scripts/validation.js';
import { istDateString } from '../utils/dates.js';

/**
 * The money of an agency's clients: what they pay by month and by script, what was received when, and what the agency
 * spent, day by day. Only the admin and Finance get here, and no other file reads these three tables, so no other answer can
 * carry an amount.
 *
 * Amounts are whole rupees. A record belongs to the agency: it stays when the client deletes the script, and when the
 * client is no longer shared. `who` is the signed-in person from agencyFromToken; $1 is always their agency.
 */

export const AMOUNT_MAX = 99_999_999;
const RECEIVED_MAX = 50;
const NOTE_MAX = 500;
const KINDS = ['travel', 'studio', 'food', 'equipment', 'other'];

const amount = (n) => `₹${n.toLocaleString('en-IN')}`;
const total = (received) => received.reduce((n, r) => n + r.amount, 0);
const CHANGED = 'Someone changed this entry after you opened it. Open the page again.';

/** What was received of a record `p`. */
const GOT = "(SELECT COALESCE(SUM((r->>'amount')::int), 0)::int FROM jsonb_array_elements(p.received) r)";
const SAVED = 'p.updated_at AS version, p.updated_by AS changed_by';
const MONTHLY = `SELECT p.id::text AS id, 'month' AS kind, p.user_id::text AS user_id, to_char(p.month, 'YYYY-MM') AS month, NULL AS script_id, NULL AS title, NULL AS deadline,
  p.amount, p.received, 0 AS spent, ${SAVED} FROM client_payments p`;
/** A script `s` with its payment `p`; either can be missing. */
const SCRIPT_COLUMNS = `p.id::text AS id, 'script' AS kind, COALESCE(p.user_id, s.user_id)::text AS user_id, NULL AS month, s.id::text AS script_id, COALESCE(s.title, p.title) AS title,
  to_char(s.deadline, 'YYYY-MM-DD') AS deadline, p.amount, COALESCE(p.received, '[]') AS received,
  (SELECT COALESCE(SUM(x.amount), 0)::float8 FROM agency_expenses x WHERE x.agency_id = $1 AND x.script_id = s.id) AS spent, ${SAVED}`;
const SCRIPT = `SELECT ${SCRIPT_COLUMNS} FROM script_payments p LEFT JOIN scripts s ON s.id = p.script_id`;
/** Every script this person can read, also without a payment. */
const readable = (who) => `SELECT ${SCRIPT_COLUMNS} FROM scripts s LEFT JOIN script_payments p ON p.script_id = s.id AND p.agency_id = $1 WHERE s.user_id IN (${mine(who)}) AND ${seen(who)}`;
const EXPENSE = `SELECT e.id::text AS id, e.user_id::text AS user_id, e.script_id::text AS script_id, COALESCE(s.title, e.title) AS title, to_char(e.spent_on, 'YYYY-MM-DD') AS spent_on,
  e.amount, e.what, e.note, e.updated_at AS version, e.updated_by AS changed_by FROM agency_expenses e LEFT JOIN scripts s ON s.id = e.script_id`;

/** Shared clients, and those who left but still have a record. */
const CLIENTS = `SELECT u.id::text AS id, u.username, EXISTS (SELECT 1 FROM agency_users au WHERE au.agency_id = $1 AND au.user_id = u.id) AS shared FROM users u
  WHERE u.id IN (SELECT user_id FROM agency_users WHERE agency_id = $1 UNION SELECT user_id FROM client_payments WHERE agency_id = $1
    UNION SELECT user_id FROM script_payments WHERE agency_id = $1 UNION SELECT user_id FROM agency_expenses WHERE agency_id = $1 AND user_id IS NOT NULL)`;

/** Spent and received per client and month, the latest first. Without a client: general expenses. `only` adds a condition. */
const months = (only = '') => `SELECT user_id::text AS user_id, month, SUM(spent)::float8 AS spent, SUM(came)::float8 AS came FROM (
    SELECT user_id, to_char(spent_on, 'YYYY-MM') AS month, amount AS spent, 0 AS came FROM agency_expenses WHERE agency_id = $1
    UNION ALL SELECT p.user_id, left(r->>'date', 7), 0, (r->>'amount')::int FROM client_payments p, jsonb_array_elements(p.received) r WHERE p.agency_id = $1
    UNION ALL SELECT p.user_id, left(r->>'date', 7), 0, (r->>'amount')::int FROM script_payments p, jsonb_array_elements(p.received) r WHERE p.agency_id = $1
  ) x ${only} GROUP BY user_id, month ORDER BY month DESC`;
const slim = (rows) => rows.map(({ month, spent, came }) => ({ month, spent, came }));

/** The scripts with a deadline in the range, and what was spent in it. Completed scripts too: they still cost and pay. */
export async function loadMoneyCalendar(pool, who, from, to) {
  const [scripts, expenses] = await Promise.all([
    pool.query(`${readable(who)} AND s.deadline BETWEEN $2 AND $3 ORDER BY s.deadline, lower(s.title), s.id`, [who.id, from, to]),
    pool.query(`${EXPENSE} WHERE e.agency_id = $1 AND e.spent_on BETWEEN $2 AND $3 ORDER BY e.spent_on, e.id`, [who.id, from, to]),
  ]);
  return { from, to, scripts: scripts.rows, expenses: expenses.rows };
}

/** Everything the Finance page shows when it opens: each client with their months and every entry still owed, the general expenses, and the calendar. */
export async function loadFinance(pool, who, from, to) {
  const [clients, all, monthly, scripts, calendar] = await Promise.all([
    pool.query(`${CLIENTS} ORDER BY lower(u.username), u.id`, [who.id]),
    pool.query(months(), [who.id]),
    pool.query(`${MONTHLY} WHERE p.agency_id = $1 AND p.amount > ${GOT} ORDER BY p.month DESC`, [who.id]),
    pool.query(`${SCRIPT} WHERE p.agency_id = $1 AND p.amount > ${GOT} ORDER BY p.id DESC`, [who.id]),
    loadMoneyCalendar(pool, who, from, to),
  ]);
  const of = (rows, id) => rows.filter((r) => r.user_id === id);
  return {
    clients: clients.rows.map((c) => ({ ...c, months: slim(of(all.rows, c.id)), owed: [...of(monthly.rows, c.id), ...of(scripts.rows, c.id)] })),
    general: slim(of(all.rows, null)),
    calendar,
  };
}

/** A page of a client's scripts that have money: what is owed first. A payment whose script was deleted still shows. */
export async function listScriptMoney(pool, who, clientId, page) {
  const id = asId(clientId);
  if (!id) return null;
  const offset = LIST_PAGE * (Math.max(1, Math.min(1000, Number.parseInt(page, 10) || 1)) - 1);
  const { rows } = await pool.query(
    `SELECT m.*, COUNT(*) OVER ()::int AS total FROM (
       SELECT ${SCRIPT_COLUMNS} FROM (SELECT s.* FROM scripts s WHERE s.user_id = $2 AND s.user_id IN (${mine(who)}) AND ${seen(who)}) s
         FULL JOIN (SELECT * FROM script_payments WHERE agency_id = $1 AND user_id = $2) p ON p.script_id = s.id
        WHERE p.id IS NOT NULL OR EXISTS (SELECT 1 FROM agency_expenses x WHERE x.agency_id = $1 AND x.script_id = s.id)
     ) m ORDER BY (m.amount IS NOT NULL AND m.amount > (SELECT COALESCE(SUM((r->>'amount')::int), 0) FROM jsonb_array_elements(m.received) r)) DESC, m.deadline DESC NULLS LAST, m.script_id DESC NULLS LAST, m.id DESC
     LIMIT ${LIST_PAGE} OFFSET ${offset}`, [who.id, id]);
  return { total: rows[0]?.total ?? 0, scripts: rows.map(({ total: _total, ...r }) => r) };
}

/** One client: their totals, all their months, and the first scripts with money. Null when it isn't the agency's client. */
export async function loadClientFinance(pool, who, clientId) {
  const id = asId(clientId);
  if (!id) return null;
  const [client, all, monthly, due, other, scripts] = await Promise.all([
    pool.query(`${CLIENTS} AND u.id = $2`, [who.id, id]),
    pool.query(months('WHERE user_id = $2'), [who.id, id]),
    pool.query(`${MONTHLY} WHERE p.agency_id = $1 AND p.user_id = $2 ORDER BY p.month DESC`, [who.id, id]),
    pool.query(`SELECT COALESCE(SUM(p.amount - ${GOT}), 0)::float8 AS due FROM script_payments p WHERE p.agency_id = $1 AND p.user_id = $2 AND p.amount IS NOT NULL`, [who.id, id]),
    pool.query('SELECT COALESCE(SUM(amount), 0)::float8 AS spent FROM agency_expenses WHERE agency_id = $1 AND user_id = $2 AND script_id IS NULL', [who.id, id]),
    listScriptMoney(pool, who, id, 1),
  ]);
  if (!client.rows.length) return null;
  return { client: client.rows[0], months: slim(all.rows), monthly: monthly.rows, script_due: due.rows[0].due, other_spent: other.rows[0].spent, ...scripts };
}

/** Up to 20 scripts to choose from: those with `q` in the title, otherwise those of `date`, otherwise the latest. */
export async function findScripts(pool, who, { q, userId, date } = {}) {
  const params = [who.id];
  const where = [];
  const add = (value, sql) => { params.push(value); where.push(` AND ${sql.replace('?', `$${params.length}`)}`); };
  const search = String(q ?? '').trim().slice(0, 100);
  if (search) add(likeText(search), 's.title ILIKE ?');
  else if (normaliseDate(date)) add(normaliseDate(date), 's.deadline = ?');
  if (asId(userId)) add(asId(userId), 's.user_id = ?');
  return (await pool.query(`${readable(who)}${where.join('')} ORDER BY s.deadline DESC NULLS LAST, s.id DESC LIMIT ${LIST_PAGE}`, params)).rows;
}

/** A script's payment and every expense of it, or null when it isn't one of the agency's scripts. */
export async function loadScriptMoney(pool, who, scriptId) {
  const id = asId(scriptId);
  if (!id) return null;
  const [entry, expenses] = await Promise.all([
    pool.query(`${readable(who)} AND s.id = $2`, [who.id, id]),
    pool.query(`${EXPENSE} WHERE e.agency_id = $1 AND e.script_id = $2 ORDER BY e.spent_on DESC, e.id DESC`, [who.id, id]),
  ]);
  return entry.rows.length ? { entry: entry.rows[0], expenses: expenses.rows } : null;
}

// ----- Reading what someone typed -----

function readAmount(value, name, least) {
  if (value === null || value === '') return null;
  if (!Number.isInteger(value) || value < least || value > AMOUNT_MAX) throw problem(`${name}: enter whole rupees, from ${amount(least)} to ${amount(AMOUNT_MAX)}.`);
  return value;
}

function readDay(value, today) {
  const day = normaliseDate(value);
  if (!day) throw problem('Choose a date.');
  if (day > today) throw problem('The date can’t be after today.');
  return day;
}

function readReceived(list, today) {
  if (!Array.isArray(list) || list.length > RECEIVED_MAX) throw problem(`Up to ${RECEIVED_MAX} received amounts fit in one entry.`);
  return list.map((r) => {
    const got = readAmount(r?.amount ?? null, 'Amount received', 1);
    if (got === null) throw problem('Enter the amount received.');
    return { amount: got, date: readDay(r?.date, today) };
  }).sort((a, b) => a.date.localeCompare(b.date));
}

/** Checks the fields that are present. `today` is the person's own day, so nobody is refused around midnight. */
export function readMoney(body, kind, today = istDateString()) {
  const b = body && typeof body === 'object' ? body : {};
  const v = {};
  if (b.amount !== undefined) v.amount = readAmount(b.amount, 'Client pays', 1);
  if (b.received !== undefined) v.received = readReceived(b.received, today);
  if (kind === 'month') {
    if (b.month !== undefined) {
      if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(String(b.month))) throw problem('Choose the billing month.');
      v.month = `${b.month}-01`;
    }
    if (v.amount === null) throw problem('Enter the amount.');
    return v;
  }
  return v;
}

/** What is received can never be more than what the client pays. */
function checkTotals({ amount: due, received }) {
  const got = total(received);
  if (!got) return;
  if (due === null) throw problem('Money was already received for this script. Remove that first.');
  if (got > due) throw problem(`${amount(got)} is received, but the client pays ${amount(due)}. Check the amounts.`);
}

const sameVersion = (row, version) => new Date(row.updated_at).getTime() === new Date(version).getTime();

// ----- Monthly payments -----

const monthTaken = (err) => (err.code === '23505' ? problem('This month is already in the list.', 409) : err);
const oneMonth = async (db, who, id) => (await db.query(`${MONTHLY} WHERE p.agency_id = $1 AND p.id = $2`, [who.id, id])).rows[0];

/** Adds a month to a client. Returns the entry, or null when it isn't the agency's client. */
export async function addMonth(pool, who, body, today) {
  const userId = asId(body?.user_id);
  const v = readMoney(body, 'month', today);
  if (!v.month) throw problem('Choose the billing month.');
  if (!v.amount) throw problem('Enter the amount.');
  const received = v.received ?? [];
  checkTotals({ amount: v.amount, received });
  try {
    return await withTx(async (db) => {
      const { rows } = await db.query(
        `INSERT INTO client_payments (agency_id, user_id, month, amount, received, created_by, updated_by)
         SELECT $1, m.user_id, $3, $4, $5, $6, $6 FROM (${mine(who)} AND user_id = $2) m RETURNING id`, [who.id, userId, v.month, v.amount, JSON.stringify(received), who.person]);
      return rows.length ? oneMonth(db, who, rows[0].id) : null;
    }, pool);
  } catch (err) {
    throw monthTaken(err);
  }
}

/** Locks a record of this agency and checks that nobody changed it since `version`. Null when there is none. */
async function locked(db, who, table, recordId, version) {
  const id = asId(recordId);
  const row = id && (await db.query(`SELECT * FROM ${table} WHERE id = $2 AND agency_id = $1 FOR UPDATE`, [who.id, id])).rows[0];
  if (!row) return null;
  if (!sameVersion(row, version)) throw problem(CHANGED, 409);
  return row;
}

/** Changes the given fields of a month. Returns the entry, or null when there is no such month. */
export async function editMonth(pool, who, recordId, body, today) {
  const v = readMoney(body, 'month', today);
  try {
    return await withTx(async (db) => {
      const row = await locked(db, who, 'client_payments', recordId, body?.version);
      if (!row) return null;
      const next = { amount: row.amount, received: row.received, ...v };
      checkTotals(next);
      await db.query(
        'UPDATE client_payments SET month = COALESCE($3, month), amount = $4, received = $5, updated_by = $6, updated_at = clock_timestamp() WHERE id = $2 AND agency_id = $1',
        [who.id, row.id, v.month ?? null, next.amount, JSON.stringify(next.received), who.person]);
      return oneMonth(db, who, row.id);
    }, pool);
  } catch (err) {
    throw monthTaken(err);
  }
}

/** Deletes a month. Returns { ok }, or null when there is no such month. */
export const removeMonth = (pool, who, recordId, version) => withTx(async (db) => {
  const row = await locked(db, who, 'client_payments', recordId, version);
  if (!row) return null;
  await db.query('DELETE FROM client_payments WHERE id = $2 AND agency_id = $1', [who.id, row.id]);
  return { ok: true };
}, pool);

// ----- Script payments -----

const oneScript = async (db, who, id) => (await db.query(`${SCRIPT} WHERE p.agency_id = $1 AND p.id = $2`, [who.id, id])).rows[0];

/** Writes a locked record with its new values; one without an amount goes away. Returns { entry }, null when it is gone. */
async function writeScriptMoney(db, who, row, v) {
  const next = { amount: row.amount, received: row.received, ...v };
  checkTotals(next);
  if (next.amount === null) {
    await db.query('DELETE FROM script_payments WHERE id = $2 AND agency_id = $1', [who.id, row.id]);
    return { entry: null };
  }
  await db.query(
    `UPDATE script_payments SET amount = $3, received = $4, title = COALESCE((SELECT s.title FROM scripts s WHERE s.id = script_payments.script_id), title), updated_by = $5, updated_at = clock_timestamp()
      WHERE id = $2 AND agency_id = $1`, [who.id, row.id, next.amount, JSON.stringify(next.received), who.person]);
  return { entry: await oneScript(db, who, row.id) };
}

/**
 * What the client pays for a script, for the first time. When a record is already there it is changed. Returns { entry }, or null when it isn't a script of the agency's clients.
 */
export async function addScriptMoney(pool, who, body, today = istDateString()) {
  const v = readMoney(body, 'script', today);
  const scriptId = asId(body?.script_id);
  if (!scriptId) return null;
  return withTx(async (db) => {
    const script = (await db.query(`SELECT s.id, s.user_id, s.title FROM scripts s WHERE s.id = $2 AND s.user_id IN (${mine(who)}) AND ${seen(who)}`, [who.id, scriptId])).rows[0];
    if (!script) return null;
    await db.query(
      'INSERT INTO script_payments (agency_id, user_id, script_id, title, created_by, updated_by) VALUES ($1, $2, $3, $4, $5, $5) ON CONFLICT (agency_id, script_id) DO NOTHING',
      [who.id, script.user_id, script.id, script.title, who.person]);
    const row = (await db.query('SELECT * FROM script_payments WHERE agency_id = $1 AND script_id = $2 FOR UPDATE', [who.id, script.id])).rows[0];
    return writeScriptMoney(db, who, row, v);
  }, pool);
}

/** Changes the given fields. Returns { entry } (null when nothing is left in it), or null when there is no such record. */
export async function editScriptMoney(pool, who, recordId, body, today = istDateString()) {
  const v = readMoney(body, 'script', today);
  return withTx(async (db) => {
    const row = await locked(db, who, 'script_payments', recordId, body?.version);
    return row && writeScriptMoney(db, who, row, v);
  }, pool);
}

/** Forgets what the client pays for a script. The script and its expenses stay. */
export const removeScriptMoney = (pool, who, recordId, version) => withTx(async (db) => {
  const row = await locked(db, who, 'script_payments', recordId, version);
  if (!row) return null;
  await db.query('DELETE FROM script_payments WHERE id = $2 AND agency_id = $1', [who.id, row.id]);
  return { ok: true };
}, pool);

// ----- Expenses -----

/** Checks the fields that are present. */
export function readExpense(body, today = istDateString()) {
  const b = body && typeof body === 'object' ? body : {};
  const v = {};
  if (b.amount !== undefined) {
    v.amount = readAmount(b.amount, 'Amount', 1);
    if (v.amount === null) throw problem('Enter the amount.');
  }
  if (b.spent_on !== undefined) v.spent_on = readDay(b.spent_on, today);
  if (b.what !== undefined) {
    if (!KINDS.includes(b.what)) throw problem('Choose what it was for.');
    v.what = b.what;
  }
  if (b.note !== undefined) {
    v.note = typeof b.note === 'string' ? b.note.trim() : '';
    if (v.note.length > NOTE_MAX) throw problem(`Note: ${NOTE_MAX} characters max.`);
  }
  for (const k of ['user_id', 'script_id']) {
    if (b[k] === undefined) continue;
    v[k] = b[k] === null ? null : asId(b[k]);
    if (b[k] !== null && !v[k]) throw problem(k === 'user_id' ? 'Client not found.' : 'Script not found.', 404);
  }
  return v;
}

/** The client and script an expense belongs to. A script brings its own client along. */
async function placeOf(db, who, { user_id: userId = null, script_id: scriptId = null }) {
  if (scriptId) {
    const script = (await db.query(`SELECT s.id, s.user_id, s.title FROM scripts s WHERE s.id = $2 AND s.user_id IN (${mine(who)}) AND ${seen(who)}`, [who.id, scriptId])).rows[0];
    if (!script) throw problem('Script not found.', 404);
    return { user_id: script.user_id, script_id: script.id, title: script.title };
  }
  if (userId && !(await db.query(`${mine(who)} AND user_id = $2`, [who.id, userId])).rows.length) throw problem('Client not found.', 404);
  return { user_id: userId, script_id: null, title: null };
}

const oneExpense = async (db, who, id) => (await db.query(`${EXPENSE} WHERE e.agency_id = $1 AND e.id = $2`, [who.id, id])).rows[0];

export async function addExpense(pool, who, body, today = istDateString()) {
  const v = readExpense({ amount: null, spent_on: today, what: 'other', ...body }, today);
  return withTx(async (db) => {
    const at = await placeOf(db, who, v);
    const { rows } = await db.query(
      `INSERT INTO agency_expenses (agency_id, user_id, script_id, title, spent_on, amount, what, note, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9) RETURNING id`, [who.id, at.user_id, at.script_id, at.title, v.spent_on, v.amount, v.what, v.note ?? '', who.person]);
    return oneExpense(db, who, rows[0].id);
  }, pool);
}

/** Changes the given fields. The client and script are only looked up when they change, so an old expense of a client who left can still be corrected. */
export async function editExpense(pool, who, recordId, body, today = istDateString()) {
  const v = readExpense(body, today);
  return withTx(async (db) => {
    const row = await locked(db, who, 'agency_expenses', recordId, body?.version);
    if (!row) return null;
    const want = { user_id: row.user_id, script_id: row.script_id, ...v };
    const moved = ['user_id', 'script_id'].some((k) => String(want[k]) !== String(row[k]));
    const at = moved ? await placeOf(db, who, want) : row;
    const next = { ...row, ...v };
    await db.query(
      `UPDATE agency_expenses SET user_id = $3, script_id = $4, title = $5, spent_on = COALESCE($6::date, spent_on), amount = $7, what = $8, note = $9, updated_by = $10, updated_at = clock_timestamp()
        WHERE id = $2 AND agency_id = $1`, [who.id, row.id, at.user_id, at.script_id, at.title, v.spent_on ?? null, next.amount, next.what, next.note, who.person]);
    return oneExpense(db, who, row.id);
  }, pool);
}

/** Deletes an expense. Returns { ok }, or null when there is no such expense. */
export const removeExpense = (pool, who, recordId, version) => withTx(async (db) => {
  const row = await locked(db, who, 'agency_expenses', recordId, version);
  if (!row) return null;
  await db.query('DELETE FROM agency_expenses WHERE id = $2 AND agency_id = $1', [who.id, row.id]);
  return { ok: true };
}, pool);
