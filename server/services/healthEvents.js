import { toDate } from './policyEvents.js';

/** Saving and resolving rows of account_health_events. Shared by every health feature. */

/** Saves one event; false when it was already there (Meta retries deliveries). */
export async function saveHealthEvent(pool, e) {
  const { rows } = await pool.query(
    `INSERT INTO account_health_events (source, platform, source_id, ig_user_id, event_key, event_type, status, message, content_id, permalink, details, event_time)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     ON CONFLICT (source, source_id, event_key) DO NOTHING
     RETURNING id`,
    [e.source, e.platform, e.sourceId, e.igUserId ?? null, e.key.slice(0, 250), e.type.slice(0, 40), e.status ?? 'open', e.message ?? null,
      e.contentId ?? null, e.permalink ?? null, JSON.stringify(e.details ?? {}), (e.time ?? new Date()).toISOString()]
  );
  return rows.length > 0;
}

/** Closes open events that `until` (default now) has made history. `types` / `contentId` / `feature` narrow it down. */
export async function resolveHealthEvents(pool, { source, sourceId, types = null, contentId = null, feature = null, until = new Date() }) {
  const { rowCount } = await pool.query(
    `UPDATE account_health_events SET status = 'resolved', resolved_at = NOW()
      WHERE source = $1 AND source_id = $2 AND status = 'open' AND event_time <= $3
        AND ($4::text[] IS NULL OR event_type = ANY($4)) AND ($5::text IS NULL OR content_id = $5)
        AND ($6::text IS NULL OR details->>'feature' = $6)`,
    [source, sourceId, until.toISOString(), types, contentId, feature]
  );
  return rowCount;
}

const list = (v) => (Array.isArray(v) ? v : []);
const str = (v) => (v === undefined || v === null || v === '' ? null : String(v));

// ---------------------------------------------------------------------------
// business_integrity
// ---------------------------------------------------------------------------

/**
 * Violations, restrictions and appeals in a Page webhook. Meta's docs show them inside `messaging[]`, the dashboard's
 * Test button sends `changes[]`, and one example puts restrictions beside `messaging`, so all three are read.
 */
export function extractIntegrityEvents(payload, now = new Date()) {
  if (payload?.object !== 'page') return [];
  const events = [];
  for (const entry of list(payload.entry)) {
    const pageId = str(entry?.id);
    if (!pageId) continue;
    const items = [
      ...list(entry.messaging),
      ...list(entry.changes).filter((c) => c?.field === 'business_integrity').map((c) => c.value),
      ...(entry.violations || entry.restrictions || entry.action_events ? [entry] : []),
    ];
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      const time = toDate(item.timestamp) ?? toDate(entry.time) ?? now;
      const add = (type, name, status, message, details, at = time) => events.push({
        source: 'page_integrity', platform: 'facebook', sourceId: pageId, type, status, message, time: at,
        key: `${type}:${name}:${at.getTime()}`, details,
      });
      const before = events.length;
      for (const v of list(item.violations)) {
        add('violation', v?.type ?? 'unknown', 'open', str(v?.description), { type: v?.type ?? null, url: v?.url ?? v?.link ?? null });
      }
      for (const r of list(item.restrictions)) {
        const lifted = String(r?.status).toUpperCase() === 'UNRESTRICTED';
        add(lifted ? 'restriction_lifted' : 'restriction', r?.feature ?? 'unknown', lifted ? 'info' : 'open', str(r?.description), {
          feature: r?.feature ?? null, applied_time: toDate(r?.applied_time), expiration_time: toDate(r?.expiration_time),
        });
      }
      for (const a of list(item.action_events ?? item.actions_events)) {
        add('action', `${a?.type ?? 'unknown'}:${a?.status ?? ''}`, 'info', null, { type: a?.type ?? null, status: a?.status ?? null }, toDate(a?.updated_time) ?? time);
      }
      // A bare status change ("status": "ok") still says something. Other messaging events have no such field.
      if (events.length === before && typeof item.status === 'string') add('status', item.status, 'info', null, { status: item.status });
    }
  }
  return events;
}

// ---------------------------------------------------------------------------
// feed
// ---------------------------------------------------------------------------

const CONTENT_ITEMS = new Set(['post', 'photo', 'video', 'status', 'album', 'share', 'link', 'event']);
const FEED_TYPES = {
  remove: 'content_removed', delete: 'content_removed', hide: 'content_hidden', unhide: 'content_unhidden',
  block: 'video_blocked', mute: 'video_muted', unblock: 'video_unblocked',
};
const FEED_MESSAGES = {
  content_removed: 'Content was removed from the Page. Meta does not say who removed it.',
  content_hidden: 'Content was hidden on the Page. Meta does not say who hid it.',
  content_unhidden: 'Content is visible on the Page again.',
  video_blocked: 'Facebook blocked a video.',
  video_muted: 'Facebook muted a video.',
  video_unblocked: 'Facebook unblocked a video.',
};
/** What an event undoes. */
const UNDOES = { content_unhidden: ['content_hidden'], video_unblocked: ['video_blocked', 'video_muted'] };

/** Posts, photos and videos that were removed, hidden, blocked or muted (or restored). Likes, comments and new posts are skipped. */
export function extractFeedEvents(payload, now = new Date()) {
  if (payload?.object !== 'page') return [];
  const events = [];
  for (const entry of list(payload.entry)) {
    for (const change of list(entry?.changes)) {
      const v = change?.value;
      const pageId = str(entry.id);
      if (change?.field !== 'feed' || !v || !pageId || !CONTENT_ITEMS.has(v.item)) continue;
      const type = FEED_TYPES[v.verb];
      const contentId = str(v.post_id ?? v.video_id ?? v.photo_id ?? v.album_id);
      if (!type || !contentId) continue;
      const time = toDate(entry.time) ?? toDate(v.created_time) ?? now;
      events.push({
        source: 'facebook_feed', platform: 'facebook', sourceId: pageId, type, status: UNDOES[type] ? 'info' : 'open',
        message: Number(v.video_flag_reason) === 1 ? `${FEED_MESSAGES[type]} It may contain content that belongs to someone else.` : FEED_MESSAGES[type],
        contentId, permalink: str(v.permalink_url), time, key: `${type}:${contentId}:${time.getTime()}`,
        // Who posted is kept only as "a visitor or the Page": names are not needed.
        details: { item: v.item, video_flag_reason: v.video_flag_reason ?? null, visitor_post: v.from?.id ? String(v.from.id) !== pageId : null },
        undoes: UNDOES[type] ?? null,
      });
    }
  }
  return events;
}

/** Saves everything health-related in a Page webhook. `refresh(pageId)` re-reads a Page's status after an integrity event. */
export async function processHealthPayload(payload, { pool, findIgUserId, refresh = async () => {} }) {
  const results = [];
  const changed = new Set();
  for (const event of [...extractIntegrityEvents(payload), ...extractFeedEvents(payload)]) {
    const igUserId = await findIgUserId(pool, event.sourceId);
    const saved = await saveHealthEvent(pool, { ...event, igUserId });
    const same = { source: event.source, sourceId: event.sourceId, until: event.time };
    if (event.type === 'restriction_lifted') await resolveHealthEvents(pool, { ...same, types: ['restriction'], feature: event.details.feature });
    if (event.undoes) await resolveHealthEvents(pool, { ...same, types: event.undoes, contentId: event.contentId });
    if (event.source === 'page_integrity') changed.add(event.sourceId);
    results.push({ action: event.type, saved, matched: Boolean(igUserId) });
  }
  // The events are safely stored; the status is a bonus here and is read again every night.
  await Promise.all([...changed].slice(0, 5).map((id) => refresh(id).catch((err) => console.warn(`Page status ${id}: ${err.message}`))));
  return results;
}
