import { pool } from '../../db.js';
import {
  FOLDER_FIELDS, SCRIPT_FIELDS, TODO_FIELDS, mergeFields, validateCategory, validateFolder, validateGoal, validateScript, validateTodo,
} from './validation.js';
import { applyGoalChanges, goalLinkChanges } from './goalProgress.js';
import { SCRIPT_SELECT, VISIBLE, asId, getScript, insertScript, withTx, writeScript } from './store.js';

/**
 * Sync with the ScriptVault app: one call takes the phone's changes and gives back what changed in the CMS since `cursor`,
 * the number the phone got last time. The script_changes table is kept by database triggers (server/schema.sql).
 */

/** Completed and untouched this long: left out of every sync. The phone asks for them with olderScripts. */
export const SLEEPING = "(s.status = 'completed' AND s.modified_at < NOW() - INTERVAL '30 days')";
/** How long a deletion is remembered. A phone away for longer gets the list of ids that still exist instead. */
export const KEEP_DELETED_DAYS = 30;
export const MAX_ITEMS = 200;
export const OLDER_PAGE = 20;

export const KINDS = ['folder', 'category', 'goal', 'todo', 'script'];
const TABLES = { folder: 'script_folders', category: 'script_categories', goal: 'script_goals', todo: 'script_todos', script: 'scripts' };
const SELECTS = {
  folder: 'SELECT id, name, color, description, created_at FROM script_folders',
  category: 'SELECT id, name, color FROM script_categories',
  goal: "SELECT id, title, target_value, current_progress, to_char(deadline, 'YYYY-MM-DD') AS deadline, completed, created_at FROM script_goals",
  todo: "SELECT id, text, completed, priority, to_char(due_date, 'YYYY-MM-DD') AS due_date, created_at FROM script_todos",
};
const TEXT_FIELDS = ['title', 'notes', 'reference'];

/** A problem with the whole request, shown to the phone as is. */
const refuse = (message) => { throw Object.assign(new Error(message), { status: 400 }); };

/** A date the phone gave, never in the future; null when there is none. */
const pastDate = (v) => {
  const t = Date.parse(v ?? '');
  return Number.isNaN(t) ? null : new Date(Math.min(t, Date.now()));
};

/** Checks the shape of the request. Bad values inside one item are answered per item instead, so they can't block the rest. */
export function readRequest(body) {
  const cursor = body?.cursor ?? 0;
  if (!Number.isSafeInteger(cursor) || cursor < 0) refuse('The sync position is not valid.');
  const device = body?.device;
  if (typeof device !== 'string' || !/^[\w-]{8,64}$/.test(device)) refuse('The phone id is not valid.');
  const changes = body?.changes ?? [];
  if (!Array.isArray(changes) || changes.length > MAX_ITEMS) refuse(`Send up to ${MAX_ITEMS} changes at a time.`);
  for (const c of changes) {
    if (!KINDS.includes(c?.kind) || typeof c.key !== 'string' || !c.key || c.key.length > 80) refuse('A change is not valid.');
    if (c.id != null && !asId(c.id)) refuse('A change is not valid.');
  }
  return { cursor, device, changes };
}

async function pushChanges(db, userId, { cursor, device, changes }) {
  const ids = [];
  const rejected = [];
  const conflicts = [];
  const written = new Set();
  /** Sent back even when the change list doesn't ask for it: the phone's copy differs from what was kept. */
  const echo = { folder: new Set(), category: new Set(), goal: new Set(), todo: new Set(), script: new Set() };
  const clientKey = (key) => `${device}:${key}`;

  const idOf = async (kind, key) => (await db.query(
    'SELECT item_id::text AS id FROM script_sync_ids WHERE user_id = $1 AND kind = $2 AND client_key = $3', [userId, kind, clientKey(key)])).rows[0]?.id ?? null;
  const remember = async (kind, key, id) => {
    await db.query(
      'INSERT INTO script_sync_ids (user_id, kind, client_key, item_id) VALUES ($1,$2,$3,$4) ON CONFLICT (user_id, kind, client_key) DO UPDATE SET item_id = EXCLUDED.item_id',
      [userId, kind, clientKey(key), id]);
    ids.push({ kind, key, id: String(id) });
  };
  /** A reference is a CMS id, or "key:<phone id>" for something made on the phone. Unknown ones become null. */
  const resolve = async (kind, ref) => {
    if (ref == null || ref === '') return null;
    const id = String(ref).startsWith('key:') ? await idOf(kind, String(ref).slice(4)) : asId(ref);
    if (!id) return null;
    return (await db.query(`SELECT 1 FROM ${TABLES[kind]} WHERE id = $1 AND user_id = $2`, [id, userId])).rows.length ? id : null;
  };
  const changedElsewhere = async (kind, id) => (await db.query(
    'SELECT 1 FROM script_changes WHERE user_id = $1 AND kind = $2 AND item_id = $3 AND seq > $4 AND device IS DISTINCT FROM $5', [userId, kind, id, cursor, device])).rows.length > 0;
  const find = async (kind, id) => (id
    ? (await db.query(`${SELECTS[kind]} WHERE id = $1 AND user_id = $2`, [id, userId])).rows[0] ?? null : null);

  const reject = (c, errors) => rejected.push({ kind: c.kind, key: c.key, error: errors.join(' ') });

  /** Folders and categories: a name is used once, so the same name is the same item. */
  const saveNamed = async (c, fields, validate, insert, update) => {
    const id = c.id ?? await idOf(c.kind, c.key);
    const existing = await find(c.kind, id);
    if (!existing && c.id) return; // deleted in the CMS: the phone hears about it below
    const { errors, value: v } = validate(mergeFields(existing ?? {}, c.data, fields));
    if (errors.length) return reject(c, errors);
    const { rows: same } = await db.query(`SELECT id::text AS id FROM ${TABLES[c.kind]} WHERE user_id = $1 AND lower(name) = lower($2)`, [userId, v.name]);
    if (!existing) {
      const newId = same[0]?.id ?? await insert(v);
      if (same.length) echo[c.kind].add(newId);
      return remember(c.kind, c.key, newId);
    }
    if (same.some((s) => s.id !== String(id))) {
      echo[c.kind].add(String(id));
      return reject(c, [`There is already a ${c.kind} called “${v.name}”.`]);
    }
    await update(id, v);
    if (!c.id) await remember(c.kind, c.key, id);
  };

  const save = {
    folder: (c) => saveNamed(c, FOLDER_FIELDS, validateFolder,
      async (v) => (await db.query('INSERT INTO script_folders (user_id, name, color, description) VALUES ($1,$2,$3,$4) RETURNING id::text AS id', [userId, v.name, v.color, v.description])).rows[0].id,
      (id, v) => db.query('UPDATE script_folders SET name=$3, color=$4, description=$5, updated_at=NOW() WHERE id=$1 AND user_id=$2', [id, userId, v.name, v.color, v.description])),
    category: (c) => saveNamed(c, ['name', 'color'], validateCategory,
      async (v) => (await db.query('INSERT INTO script_categories (user_id, name, color) VALUES ($1,$2,$3) RETURNING id::text AS id', [userId, v.name, v.color])).rows[0].id,
      (id, v) => db.query('UPDATE script_categories SET name=$3, color=$4 WHERE id=$1 AND user_id=$2', [id, userId, v.name, v.color])),
    // `progress_added` is everything this phone ever added to the goal by hand. Only what is new since last time counts, so
    // sending it twice adds nothing, and scripts linked in the CMS keep counting too.
    goal: async (c) => {
      const id = c.id ?? await idOf('goal', c.key);
      const existing = await find('goal', id);
      if (!existing && c.id) return;
      const added = Number.isInteger(c.data?.progress_added) && Math.abs(c.data.progress_added) <= 1_000_000 ? c.data.progress_added : 0;
      const before = !existing ? 0 : (await db.query('SELECT progress FROM script_sync_ids WHERE user_id = $1 AND kind = $2 AND client_key = $3', [userId, 'goal', clientKey(c.key)])).rows[0]?.progress ?? 0;
      const progress = Math.max(0, (existing?.current_progress ?? 0) + added - before);
      const { errors, value: v } = validateGoal({ ...mergeFields(existing ?? {}, c.data, ['title', 'target_value', 'deadline']), current_progress: progress });
      if (errors.length) return reject(c, errors);
      const values = [v.title, v.target_value, v.current_progress, v.deadline, v.completed];
      if (existing) await db.query('UPDATE script_goals SET title=$3, target_value=$4, current_progress=$5, deadline=$6, completed=$7, updated_at=NOW() WHERE id=$1 AND user_id=$2', [id, userId, ...values]);
      const saved = existing ? id : (await db.query('INSERT INTO script_goals (user_id, title, target_value, current_progress, deadline, completed) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id::text AS id', [userId, ...values])).rows[0].id;
      echo.goal.add(String(saved));
      await remember('goal', c.key, saved);
      await db.query('UPDATE script_sync_ids SET progress = $4 WHERE user_id = $1 AND kind = $2 AND client_key = $3', [userId, 'goal', clientKey(c.key), added]);
    },
    todo: async (c) => {
      const id = c.id ?? await idOf('todo', c.key);
      const existing = await find('todo', id);
      if (!existing && c.id) return;
      const { errors, value: v } = validateTodo(mergeFields(existing ?? {}, c.data, TODO_FIELDS));
      if (errors.length) return reject(c, errors);
      const values = [v.text, v.priority, v.due_date, v.completed];
      if (existing) await db.query('UPDATE script_todos SET text=$3, priority=$4, due_date=$5, completed=$6, updated_at=NOW() WHERE id=$1 AND user_id=$2', [id, userId, ...values]);
      const saved = existing ? id : (await db.query('INSERT INTO script_todos (user_id, text, priority, due_date, completed) VALUES ($1,$2,$3,$4,$5) RETURNING id::text AS id', [userId, ...values])).rows[0].id;
      if (!c.id) await remember('todo', c.key, saved);
    },
    // The phone sends the whole script and says which fields it changed, so a script deleted in the CMS can be written again.
    script: async (c) => {
      const data = { ...c.data };
      data.folder_id = await resolve('folder', data.folder_id);
      data.goal_id = await resolve('goal', data.goal_id);
      const categories = [];
      for (const ref of (Array.isArray(data.category_ids) ? data.category_ids : []).slice(0, 100)) categories.push(await resolve('category', ref));
      data.category_ids = categories.filter(Boolean);
      const id = c.id ?? await idOf('script', c.key);
      const existing = id ? await getScript(db, userId, id) : null;
      const modified = pastDate(c.data?.modified_at);

      if (!existing) {
        const { errors, value: v } = validateScript(data);
        if (errors.length) return reject(c, errors);
        // The first upload of a phone's old library: a script the CMS already has word for word is the same script.
        const { rows: same } = c.match !== true ? { rows: [] } : await db.query(
          `SELECT s.id::text AS id FROM scripts s WHERE s.user_id = $1 AND s.${VISIBLE} AND s.title = $2 AND s.notes = $3 AND s.reference = $4 ORDER BY s.id LIMIT 1`, [userId, v.title, v.notes, v.reference]);
        if (same.length) { echo.script.add(same[0].id); return remember('script', c.key, same[0].id); }
        const newId = String(await insertScript(db, userId, v));
        // When it was really written, so an old finished script doesn't come back as new.
        await db.query('UPDATE scripts SET created_at = COALESCE($3, created_at), modified_at = COALESCE($4, modified_at) WHERE id = $1 AND user_id = $2', [newId, userId, pastDate(c.data?.created_at), modified]);
        written.add(newId);
        return remember('script', c.key, newId);
      }

      const sent = Array.isArray(c.fields) ? SCRIPT_FIELDS.filter((f) => c.fields.includes(f)) : SCRIPT_FIELDS;
      const { errors, value: v } = validateScript(mergeFields(existing, data, sent));
      if (errors.length) return reject(c, errors);
      const textDiffers = sent.some((f) => TEXT_FIELDS.includes(f) && v[f] !== existing[f]);
      if (textDiffers && await changedElsewhere('script', id)) {
        conflicts.push({ key: c.key, id: String(id) });
        echo.script.add(String(id));
        if (!c.id) await remember('script', c.key, id);
        return;
      }
      await writeScript(db, userId, existing, v, sent.includes('category_ids'));
      // Fields the phone didn't send may be newer here; send the script back when they are.
      if (await changedElsewhere('script', id)) echo.script.add(String(id));
      else written.add(String(id));
      if (!c.id) await remember('script', c.key, id);
    },
  };

  const remove = async (c) => {
    const id = c.id ?? await idOf(c.kind, c.key);
    if (!id) return;
    // Someone kept working on it in the CMS: their version stays and comes back to the phone.
    if (c.kind === 'script' && await changedElsewhere('script', id)) { echo.script.add(String(id)); return; }
    const { rows } = await db.query(
      `DELETE FROM ${TABLES[c.kind]} WHERE id = $1 AND user_id = $2 ${c.kind === 'script' ? `AND ${VISIBLE} RETURNING goal_id` : 'RETURNING id'}`, [id, userId]);
    if (c.kind === 'script' && rows.length) await applyGoalChanges(db, userId, goalLinkChanges(rows[0].goal_id, null));
  };

  // Folders, categories and goals first: the scripts point at them. Deletions last, scripts before what they point at.
  for (const kind of KINDS) for (const c of changes) if (c.kind === kind && !c.deleted) await save[kind](c);
  for (const kind of [...KINDS].reverse()) for (const c of changes) if (c.kind === kind && c.deleted) await remove(c);
  return { ids, rejected, conflicts, written, echo };
}

async function pullChanges(db, userId, cursor, { written, echo }) {
  const { rows: state } = await db.query('SELECT seq::float8 AS seq, pruned_seq::float8 AS pruned_seq FROM script_sync_state WHERE user_id = $1', [userId]);
  const now = state[0]?.seq ?? 0;
  const full = cursor === 0;
  const changed = Object.fromEntries(KINDS.map((k) => [k, new Set(echo[k])]));
  const deleted = [];
  if (!full) {
    const { rows } = await db.query(
      'SELECT kind, item_id::text AS id, deleted FROM script_changes WHERE user_id = $1 AND seq > $2 AND seq <= $3 ORDER BY seq', [userId, cursor, now]);
    for (const r of rows) {
      if (r.deleted) deleted.push({ kind: r.kind, id: r.id });
      else if (!(r.kind === 'script' && written.has(r.id))) changed[r.kind].add(r.id);
    }
  }
  const items = {};
  for (const kind of KINDS) {
    const list = [...changed[kind]];
    if (!full && !list.length) { items[kind] = []; continue; }
    const params = full ? [userId] : [userId, list];
    // A conflicting script always comes back, even one that sleeps.
    items[kind] = (await db.query(kind === 'script'
      ? `${SCRIPT_SELECT} WHERE s.user_id = $1 AND s.${VISIBLE} ${full ? `AND NOT ${SLEEPING}` : `AND s.id = ANY($2::bigint[]) AND (NOT ${SLEEPING} OR s.id = ANY($3::bigint[]))`} GROUP BY s.id ORDER BY s.id`
      : `${SELECTS[kind]} WHERE user_id = $1 ${full ? '' : 'AND id = ANY($2::bigint[])'} ORDER BY id`,
    kind === 'script' && !full ? [...params, [...echo.script]] : params)).rows;
  }
  // Away for so long that some deletions are forgotten: say what still exists, and the phone drops the rest.
  let existing = null;
  if (!full && cursor < (state[0]?.pruned_seq ?? 0)) {
    existing = {};
    for (const kind of KINDS) {
      existing[kind] = (await db.query(`SELECT id::text AS id FROM ${TABLES[kind]} WHERE user_id = $1${kind === 'script' ? ` AND ${VISIBLE}` : ''}`, [userId])).rows.map((r) => r.id);
    }
  }
  const older = (await db.query(`SELECT COUNT(*)::int AS n FROM scripts s WHERE s.user_id = $1 AND s.${VISIBLE} AND ${SLEEPING}`, [userId])).rows[0].n;
  // Never 0: that means "never synced".
  return { cursor: Math.max(now, 1), items, deleted, existing, older };
}

/** The phone's one sync call. */
export async function syncScripts(userId, body, db = pool) {
  const request = readRequest(body);
  const nothing = { ids: [], rejected: [], conflicts: [], written: new Set(), echo: Object.fromEntries(KINDS.map((k) => [k, new Set()])) };
  const pushed = !request.changes.length ? nothing : await withTx(async (tx) => {
    // The triggers read it, so this phone's own changes are not mistaken for someone else's.
    await tx.query("SELECT set_config('cms.device', $1, TRUE)", [request.device]);
    return pushChanges(tx, userId, request);
  }, db);
  // Read from one moment, so the number given back matches the items.
  const pulled = await withTx(async (tx) => {
    await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    return pullChanges(tx, userId, request.cursor, pushed);
  }, db);
  return { ...pulled, ids: pushed.ids, rejected: pushed.rejected, conflicts: pushed.conflicts };
}

/** The mark "new changes available": did anything change that this phone hasn't seen and didn't do itself? */
export async function hasNewChanges(userId, cursor, device, db = pool) {
  if (!Number.isSafeInteger(cursor) || cursor < 0) return false;
  const { rows } = await db.query(
    'SELECT EXISTS (SELECT 1 FROM script_changes WHERE user_id = $1 AND seq > $2 AND device IS DISTINCT FROM $3) AS yes', [userId, cursor, String(device ?? '')]);
  return rows[0].yes;
}

/** Sleeping scripts, newest first, a page at a time. `before` is the id of the last one the phone got. */
export async function olderScripts(userId, { before } = {}, db = pool) {
  const params = [userId];
  let after = '';
  if (asId(before)) {
    params.push(asId(before));
    after = 'AND (s.modified_at, s.id) < (SELECT modified_at, id FROM scripts WHERE id = $2 AND user_id = $1)';
  }
  const { rows } = await db.query(
    `${SCRIPT_SELECT} WHERE s.user_id = $1 AND s.${VISIBLE} AND ${SLEEPING} ${after} GROUP BY s.id ORDER BY s.modified_at DESC, s.id DESC LIMIT ${OLDER_PAGE + 1}`, params);
  return { scripts: rows.slice(0, OLDER_PAGE), more: rows.length > OLDER_PAGE };
}

/** Forgets old deletions, and phone ids nobody will send again. */
export async function pruneScriptSync(db = pool) {
  await db.query(
    `WITH gone AS (DELETE FROM script_changes WHERE deleted AND changed_at < NOW() - INTERVAL '${KEEP_DELETED_DAYS} days' RETURNING user_id, seq)
     UPDATE script_sync_state s SET pruned_seq = GREATEST(s.pruned_seq, g.seq) FROM (SELECT user_id, MAX(seq) AS seq FROM gone GROUP BY user_id) g WHERE g.user_id = s.user_id`);
  // A goal's row holds what was already added to it, so that one stays as long as the goal.
  await db.query(
    `DELETE FROM script_sync_ids i WHERE i.created_at < NOW() - INTERVAL '${KEEP_DELETED_DAYS} days'
        AND (i.kind <> 'goal' OR NOT EXISTS (SELECT 1 FROM script_goals g WHERE g.id = i.item_id))`);
}
