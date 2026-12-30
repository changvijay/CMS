import { deleteObject, isStorageConfigured } from './storage.js';

/**
 * Keeps Social Post small: the 30 newest finished posts per user, and no uploaded file longer than it is needed.
 * Nothing is removed from Instagram, Facebook, YouTube or LinkedIn.
 *
 * It stays off until the owner has approved the first cleanup: that writes the 'post-cleanup' row in job_runs.
 */
export const KEEP_POSTS = 30;
const SWITCH = 'post-cleanup';

/** Finished posts of user $1, newest first. A post the platform still holds for later (schedule_at ahead) is not finished. */
export const FINISHED_POSTS = `
  SELECT p.id, ROW_NUMBER() OVER (ORDER BY GREATEST(p.updated_at, p.schedule_at) DESC, p.id DESC) AS place
    FROM posts p
   WHERE p.user_id = $1 AND p.status IN ('done', 'partial', 'failed') AND (p.schedule_at IS NULL OR p.schedule_at <= NOW())
     AND NOT EXISTS (SELECT 1 FROM post_targets t WHERE t.post_id = p.id AND t.status IN ('pending', 'scheduled', 'publishing'))`;

/**
 * Files nothing needs any more:
 * - every post using it succeeded on all its platforms, more than 24 hours ago (Facebook can still be fetching it before that),
 * - or no post uses it and it was uploaded more than 2 days ago.
 */
const UNNEEDED_FILES = `
  SELECT m.id, m.gcs_key, m.file_name, m.bytes, m.user_id, COUNT(p.id)::int AS posts
    FROM media_assets m
    LEFT JOIN posts p ON strpos(p.wizard_state::text, m.gcs_key) > 0
      OR EXISTS (SELECT 1 FROM post_targets t WHERE t.post_id = p.id AND strpos(t.fields::text, m.gcs_key) > 0)
   WHERE m.created_at < NOW() - INTERVAL '1 day'
   GROUP BY m.id
  HAVING (COUNT(p.id) = 0 AND m.created_at < NOW() - INTERVAL '2 days')
      OR (COUNT(p.id) > 0 AND BOOL_AND(p.status = 'done' AND GREATEST(p.updated_at, p.schedule_at) < NOW() - INTERVAL '24 hours'
            AND NOT EXISTS (SELECT 1 FROM post_targets t WHERE t.post_id = p.id AND t.status <> 'done')))
   ORDER BY m.id`;

export async function isCleanupOn(db) {
  const { rows } = await db.query('SELECT 1 FROM job_runs WHERE name = $1 AND finished_at IS NOT NULL', [SWITCH]);
  return rows.length > 0;
}

/** The owner said yes: from now on the cleanup runs by itself. */
export async function turnCleanupOn(db) {
  await db.query("INSERT INTO job_runs (name, period, started_at, finished_at) VALUES ($1, 'approved', NOW(), NOW()) ON CONFLICT (name) DO NOTHING", [SWITCH]);
}

export async function listOldPosts(db, userId) {
  const { rows } = await db.query(`SELECT id FROM (${FINISHED_POSTS}) f WHERE place > ${KEEP_POSTS}`, [userId]);
  return rows.map((r) => r.id);
}

export const listUnneededFiles = async (db) => (await db.query(UNNEEDED_FILES)).rows;

/** Deletes a user's finished posts beyond the newest 30. Auto-reply rules made with them stay. */
export async function trimPosts(db, userId) {
  if (!(await isCleanupOn(db))) return 0;
  const { rowCount } = await db.query(`DELETE FROM posts WHERE id IN (SELECT id FROM (${FINISHED_POSTS}) f WHERE place > ${KEEP_POSTS})`, [userId]);
  return rowCount;
}

/** Deletes the files from Google Cloud first, then their rows. A file Google refuses keeps its row and is tried again next night. */
export async function clearFiles(db, { remove = deleteObject } = {}) {
  const result = { files: 0, bytes: 0, failed: 0, error: null };
  for (const file of await listUnneededFiles(db)) {
    try {
      await remove(file.gcs_key);
      await db.query('DELETE FROM media_assets WHERE id = $1', [file.id]);
      result.files += 1;
      result.bytes += Number(file.bytes) || 0;
    } catch (err) {
      result.failed += 1;
      result.error = err.message;
      // No permission: the rest would fail the same way.
      if (Number(err.code) === 401 || Number(err.code) === 403) break;
    }
  }
  return result;
}

export async function runPostCleanup(db, { remove } = {}) {
  if (!(await isCleanupOn(db))) return null;
  let posts = 0;
  for (const { user_id: userId } of (await db.query('SELECT DISTINCT user_id FROM posts')).rows) posts += await trimPosts(db, userId);
  const files = remove || isStorageConfigured() ? await clearFiles(db, { remove }) : null;
  if (posts || files?.files) console.log(`Post cleanup: removed ${posts} old posts and ${files?.files ?? 0} files (${Math.round((files?.bytes ?? 0) / 1e6)} MB).`);
  if (files?.failed) console.error(`Post cleanup: ${files.failed} file(s) could not be deleted from Google Cloud: ${files.error}`);
  return { posts, files };
}
