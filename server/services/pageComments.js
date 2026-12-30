import { toDate } from './policyEvents.js';

/**
 * Comments on a Facebook Page, as its `feed` webhook delivers them (pages_manage_metadata).
 * They are only shown on the Page's "Live events" tab, and are deleted after 30 days, with the Page, or once the comment is gone.
 */
export const KEEP_DAYS = 30;
const VERBS = { add: 'added', edit: 'edited', edited: 'edited', remove: 'deleted', delete: 'deleted', hide: 'hidden', unhide: 'shown' };
const list = (v) => (Array.isArray(v) ? v : []);
const str = (v) => (v === undefined || v === null || v === '' ? null : String(v));

export function extractCommentEvents(payload, now = new Date()) {
  if (payload?.object !== 'page') return [];
  const events = [];
  for (const entry of list(payload.entry)) {
    for (const change of list(entry?.changes)) {
      const v = change?.value;
      const pageId = str(entry.id);
      const action = VERBS[v?.verb];
      const commentId = str(v?.comment_id);
      if (change?.field !== 'feed' || v?.item !== 'comment' || !pageId || !commentId || !action) continue;
      const time = toDate(entry.time) ?? toDate(v.created_time) ?? now;
      const postId = str(v.post_id);
      const parentId = str(v.parent_id);
      events.push({
        pageId, action, commentId, postId, isReply: Boolean(parentId && parentId !== postId), fromName: str(v.from?.name),
        byPage: str(v.from?.id) === pageId, message: str(v.message), permalink: str(v.post?.permalink_url), time,
        key: `${commentId}:${action}:${time.getTime()}`.slice(0, 250),
      });
    }
  }
  return events;
}

/** Saves the comment events for every connected copy of the Page. Meta's retries hit the unique key. */
export async function savePageComments(payload, pool) {
  const results = [];
  for (const e of extractCommentEvents(payload)) {
    const { rowCount } = await pool.query(
      `INSERT INTO facebook_page_events (fb_page_id, event_key, action, comment_id, post_id, is_reply, from_name, by_page, message, permalink, event_time)
       SELECT id, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11 FROM facebook_pages WHERE page_id = $1
       ON CONFLICT (fb_page_id, event_key) DO NOTHING`,
      [e.pageId, e.key, e.action, e.commentId, e.postId, e.isReply, e.fromName, e.byPage, e.message, e.permalink, e.time.toISOString()]);
    // Someone deleted their comment: its text must not live on here.
    if (e.action === 'deleted') {
      await pool.query('UPDATE facebook_page_events SET message = NULL WHERE comment_id = $1 AND fb_page_id IN (SELECT id FROM facebook_pages WHERE page_id = $2)', [e.commentId, e.pageId]);
    }
    results.push({ action: `comment_${e.action}`, saved: rowCount > 0, matched: true });
  }
  return results;
}

export async function listPageComments(pool, fbPageRowId, limit = 50) {
  const { rows } = await pool.query(
    `SELECT id, action, comment_id, post_id, is_reply, from_name, by_page, message, permalink, event_time, received_at
       FROM facebook_page_events WHERE fb_page_id = $1 ORDER BY received_at DESC, id DESC LIMIT $2`, [fbPageRowId, limit]);
  return rows;
}
