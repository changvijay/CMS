import { pool } from '../../db.js';
import { istDateString } from '../../utils/dates.js';
import { applyGoalChanges, goalLinkChanges } from './goalProgress.js';
import { SCRIPT_STATUSES, SCRIPT_FIELDS, mergeFields, validateFolder, validateScript } from './validation.js';

/**
 * Scripts and folders in the database, shared by the Scripts routes and the MCP tools.
 * Every function is scoped to one user: rows of other users are never read or changed.
 */

export const SCRIPT_SELECT = `
  SELECT s.id, s.title, s.notes, s.reference, s.status, to_char(s.deadline, 'YYYY-MM-DD') AS deadline, s.goal_id, s.folder_id,
         s.created_at, s.modified_at,
         COALESCE(array_agg(l.category_id::text ORDER BY l.category_id) FILTER (WHERE l.category_id IS NOT NULL), '{}') AS category_ids
    FROM scripts s LEFT JOIN script_category_links l ON l.script_id = s.id`;

/** What a row in a web list shows, and nothing more. The rest comes when the script is opened. */
export const SCRIPT_ROW_SELECT = "SELECT s.id, s.title, s.status, to_char(s.deadline, 'YYYY-MM-DD') AS deadline, s.folder_id FROM scripts s";

/** A finished script nobody has changed for a week. Only a rule over existing columns: nothing is moved, and editing one brings it back. */
export const ARCHIVED = "(s.status = 'completed' AND s.modified_at < NOW() - INTERVAL '7 days')";

/**
 * Scripts an agency's team writes stay hidden from the client until they are approved. Every query for the client needs
 * this; only server/services/agencyScripts.js leaves it out. `s.` is needed where scripts is joined.
 */
export const VISIBLE = "approved_status = 'approved'";

export const MAX_PAGE_SIZE = 100;
/** Typed text as an ILIKE pattern that finds it anywhere, with its own % and _ taken literally. */
export const likeText = (text) => `%${text.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;

export const asId = (v) => (/^\d{1,18}$/.test(String(v ?? '')) ? String(v) : null);

export const withTx = async (fn, db = pool) => {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
};

/** `hidden` also finds one that isn't approved yet: for the agency only. */
export const getScript = async (db, userId, id, { hidden = false } = {}) => {
  const { rows } = await db.query(`${SCRIPT_SELECT} WHERE s.id = $1 AND s.user_id = $2${hidden ? '' : ` AND s.${VISIBLE}`} GROUP BY s.id`, [id, userId]);
  return rows[0] ?? null;
};

/** One of the user's scripts by id, or null (also for ids that are not theirs or not numbers). */
export async function getScriptById(userId, id) {
  return asId(id) ? getScript(pool, userId, id) : null;
}

const ownedGoal = async (db, userId, goalId) => {
  if (!goalId) return true;
  const { rows } = await db.query('SELECT 1 FROM script_goals WHERE id = $1 AND user_id = $2', [goalId, userId]);
  return rows.length > 0;
};

export const ownedFolder = async (db, userId, folderId) => {
  if (!folderId) return true;
  const { rows } = await db.query('SELECT 1 FROM script_folders WHERE id = $1 AND user_id = $2', [folderId, userId]);
  return rows.length > 0;
};

/** The goal and folder a script points at must both belong to the same user. */
export const checkLinks = async (userId, v, db = pool) => {
  if (!(await ownedGoal(db, userId, v.goal_id))) return 'Linked goal not found.';
  if (!(await ownedFolder(db, userId, v.folder_id))) return 'Folder not found.';
  return null;
};

export const setCategories = async (db, userId, scriptId, categoryIds) => {
  await db.query('DELETE FROM script_category_links WHERE script_id = $1', [scriptId]);
  if (categoryIds.length) {
    await db.query(
      `INSERT INTO script_category_links (script_id, category_id)
       SELECT $1, id FROM script_categories WHERE user_id = $2 AND id = ANY($3::bigint[]) ON CONFLICT DO NOTHING`,
      [scriptId, userId, categoryIds]
    );
  }
};

/** A script that isn't approved counts toward its goal only once it is. */
export const insertScript = async (db, userId, v, approved = 'approved') => {
  const { rows } = await db.query(
    `INSERT INTO scripts (user_id, title, notes, reference, status, deadline, goal_id, folder_id, approved_status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [userId, v.title, v.notes, v.reference, v.status, v.deadline, v.goal_id, v.folder_id ?? null, approved]
  );
  const id = rows[0].id;
  await setCategories(db, userId, id, v.category_ids);
  if (approved === 'approved') await applyGoalChanges(db, userId, goalLinkChanges(null, v.goal_id));
  return id;
};

/** Saves one user's rows from parseImport. `newFolders` (names) are created first; `folders` are the ones they already have. */
export const insertImported = async (db, userId, { rows, newFolders, folders }, insert = insertScript) => {
  const folderIds = new Map(folders.map((f) => [f.name.toLowerCase(), String(f.id)]));
  for (const name of newFolders) {
    const { rows: made } = await db.query(
      `INSERT INTO script_folders (user_id, name) VALUES ($1, $2)
       ON CONFLICT (user_id, lower(name)) DO UPDATE SET updated_at = NOW() RETURNING id`, [userId, name]);
    folderIds.set(name.toLowerCase(), String(made[0].id));
  }
  for (const row of rows) {
    await insert(db, userId, { ...row, folder_id: row.folder_name ? folderIds.get(row.folder_name.toLowerCase()) ?? null : null });
  }
  return rows.length;
};

/** Folder rows with their script counts. `t` is the placeholder number of "today" (overdue and next deadline). */
export const folderSelect = (t) => `
  SELECT f.id, f.name, f.color, f.description, f.created_at,
         COUNT(s.id)::int AS script_count,
         COUNT(s.id) FILTER (WHERE s.status = 'completed')::int AS done_count,
         COUNT(s.id) FILTER (WHERE s.status = 'in_progress')::int AS in_progress_count,
         COUNT(s.id) FILTER (WHERE s.status <> 'completed' AND s.deadline < $${t})::int AS overdue_count,
         to_char(MIN(s.deadline) FILTER (WHERE s.status <> 'completed' AND s.deadline >= $${t}), 'YYYY-MM-DD') AS next_deadline,
         to_char(MIN(s.deadline) FILTER (WHERE s.status <> 'completed'), 'YYYY-MM-DD') AS earliest_deadline,
         GREATEST(f.updated_at, MAX(s.modified_at)) AS last_modified
    FROM script_folders f LEFT JOIN scripts s ON s.folder_id = f.id AND s.${VISIBLE}`;

export const getFolder = async (userId, id, today = istDateString()) =>
  (await pool.query(`${folderSelect(3)} WHERE f.id = $1 AND f.user_id = $2 GROUP BY f.id`, [id, userId, today])).rows[0] ?? null;

/**
 * One page of the user's scripts, earliest deadline first. `status` is a script status, 'open' (not completed) or
 * empty for all; `folder` is a folder id or 'none'. `archived` true gives only archived scripts, false leaves them out.
 * `short` gives only what a row shows.
 */
export async function listScripts(userId, { q, status, category, folder, archived, short = false, page, pageSize } = {}, db = pool) {
  const where = ['s.user_id = $1', `s.${VISIBLE}`];
  const params = [userId];
  const text = String(q ?? '').trim();
  if (text) {
    params.push(likeText(text));
    where.push(`(s.title ILIKE $${params.length} OR s.notes ILIKE $${params.length} OR s.reference ILIKE $${params.length})`);
  }
  const st = String(status ?? '');
  if (SCRIPT_STATUSES.includes(st)) {
    params.push(st);
    where.push(`s.status = $${params.length}`);
  } else if (st === 'open') {
    // Everything still to do: the list view's default, so finished scripts don't crowd it.
    where.push(`s.status <> 'completed'`);
  }
  if (archived !== undefined) where.push(archived ? ARCHIVED : `NOT ${ARCHIVED}`);
  if (asId(category)) {
    params.push(asId(category));
    where.push(`EXISTS (SELECT 1 FROM script_category_links c WHERE c.script_id = s.id AND c.category_id = $${params.length})`);
  }
  if (folder === 'none') where.push('s.folder_id IS NULL');
  else if (asId(folder)) {
    params.push(asId(folder));
    where.push(`s.folder_id = $${params.length}`);
  }
  const size = Math.min(Math.max(parseInt(pageSize, 10) || 5, 1), MAX_PAGE_SIZE);
  const wanted = Math.max(parseInt(page, 10) || 1, 1);
  const whereSql = where.join(' AND ');
  // Deadline order: earliest (overdue) first, undated last; same day → most recently edited first.
  const load = (n) => db.query(
    `${short ? SCRIPT_ROW_SELECT : SCRIPT_SELECT} WHERE ${whereSql} GROUP BY s.id ORDER BY s.deadline ASC NULLS LAST, s.modified_at DESC, s.id DESC LIMIT ${size} OFFSET ${(n - 1) * size}`,
    params
  );
  // Together, because every trip to the database costs far more than the query itself.
  const [count, found] = await Promise.all([db.query(`SELECT COUNT(*)::int AS n FROM scripts s WHERE ${whereSql}`, params), load(wanted)]);
  const total = Number(count.rows[0]?.n ?? 0);
  const pages = Math.max(1, Math.ceil(total / size));
  const current = Math.min(wanted, pages);
  const { rows } = current === wanted ? found : await load(current);
  return { scripts: rows, total, page: current, pages, pageSize: size };
}

/** A validation or ownership problem the caller should see as is. */
const invalid = (errors, status = 400) => ({ status, error: errors.join(' '), errors });

/** Creates a script. Returns { script } or { status, error, errors }. */
export async function createScript(userId, input) {
  const { errors, value } = validateScript(input ?? {});
  if (errors.length) return invalid(errors);
  const linkError = await checkLinks(userId, value);
  if (linkError) return invalid([linkError]);
  return { script: await withTx(async (db) => getScript(db, userId, await insertScript(db, userId, value))) };
}

/** Writes validated values over a script; categories only when `withCategories`. Run it in a transaction. */
export const writeScript = async (db, userId, existing, v, withCategories, countGoals = true) => {
  await db.query(
    `UPDATE scripts SET title=$3, notes=$4, reference=$5, status=$6, deadline=$7, goal_id=$8, folder_id=$9, modified_at=NOW() WHERE id=$1 AND user_id=$2`,
    [existing.id, userId, v.title, v.notes, v.reference, v.status, v.deadline, v.goal_id, v.folder_id]
  );
  if (withCategories) await setCategories(db, userId, existing.id, v.category_ids);
  if (countGoals) await applyGoalChanges(db, userId, goalLinkChanges(existing.goal_id, v.goal_id));
};

/** Changes the given fields of one of the user's scripts. Returns { script } or { status, error, errors? }. */
export async function updateScript(userId, id, patch) {
  if (!asId(id)) return { status: 404, error: 'Script not found.' };
  const existing = await getScript(pool, userId, id);
  if (!existing) return { status: 404, error: 'Script not found.' };
  const { errors, value: v } = validateScript(mergeFields(existing, patch, SCRIPT_FIELDS));
  if (errors.length) return invalid(errors);
  const linkError = await checkLinks(userId, v);
  if (linkError) return invalid([linkError]);
  const script = await withTx(async (db) => {
    await writeScript(db, userId, existing, v, patch?.category_ids !== undefined);
    return getScript(db, userId, existing.id);
  });
  return { script };
}

/** The user's folders with their script counts, plus how many scripts are in no folder. */
export async function listFolders(userId, today = istDateString()) {
  const [folders, unfiled] = await Promise.all([
    pool.query(`${folderSelect(2)} WHERE f.user_id = $1 GROUP BY f.id ORDER BY last_modified DESC NULLS LAST, f.id DESC`, [userId, today]),
    pool.query(
      `SELECT COUNT(*)::int AS script_count, COUNT(*) FILTER (WHERE status = 'completed')::int AS done_count
         FROM scripts WHERE user_id = $1 AND folder_id IS NULL AND ${VISIBLE}`, [userId]),
  ]);
  return { folders: folders.rows, unfiled: unfiled.rows[0] ?? { script_count: 0, done_count: 0 } };
}

/** Creates a folder. Returns { folder } or { status, error, errors }. */
export async function createFolder(userId, input) {
  const { errors, value: v } = validateFolder(input ?? {});
  if (errors.length) return invalid(errors);
  try {
    const { rows } = await pool.query('INSERT INTO script_folders (user_id, name, color, description) VALUES ($1,$2,$3,$4) RETURNING id', [userId, v.name, v.color, v.description]);
    return { folder: await getFolder(userId, rows[0].id) };
  } catch (err) {
    if (err?.code === '23505') return invalid(['You already have a folder with this name.']);
    throw err;
  }
}

/** The user's scripts and to-dos with a date in the range. `short` is for the web: rows only, without archived scripts. */
export async function loadCalendar(userId, from, to, { short = false } = {}) {
  const [scripts, todos] = await Promise.all([
    pool.query(`${short ? SCRIPT_ROW_SELECT : SCRIPT_SELECT} WHERE s.user_id = $1 AND s.${VISIBLE} AND s.deadline BETWEEN $2 AND $3${short ? ` AND NOT ${ARCHIVED}` : ''} GROUP BY s.id ORDER BY s.deadline, s.title`, [userId, from, to]),
    pool.query(
      `SELECT id, text, completed, priority, to_char(due_date, 'YYYY-MM-DD') AS due_date${short ? '' : ', created_at'}
         FROM script_todos WHERE user_id = $1 AND due_date BETWEEN $2 AND $3 ORDER BY due_date, completed, text`, [userId, from, to]),
  ]);
  return { scripts: scripts.rows.map(({ notes: _notes, ...s }) => s), todos: todos.rows };
}

/** How many scripts a web list loads at a time. */
export const LIST_PAGE = 20;

/** The first cards of each board column, plus how many archived scripts match the same search. */
export async function loadBoard(userId, { q, category, folder } = {}) {
  const list = (status, archived, pageSize) => listScripts(userId, { q, category, folder, status, archived, short: true, pageSize });
  const [notStarted, inProgress, completed, archived] = await Promise.all([
    list('not_started', undefined, LIST_PAGE), list('in_progress', undefined, LIST_PAGE), list('completed', false, LIST_PAGE), list('completed', true, 1),
  ]);
  return { columns: { not_started: notStarted, in_progress: inProgress, completed }, archived: archived.total };
}
