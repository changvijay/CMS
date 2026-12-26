/**
 * Messenger policy events (`messaging_policy_enforcement`): Meta warned, blocked or unblocked a Page's messaging.
 * Parsing and the status rule are pure; everything that needs the database takes the pool, so tests can pass a fake.
 */

const DEFAULT_LIMIT = 50;

/** Meta sends milliseconds, but some Page payloads carry seconds in `entry.time`. */
export function toDate(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  const date = new Date(n < 1e12 ? n * 1000 : n);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Live events come in `messaging[]`; the Test button in the Meta dashboard sends the same item inside `changes[]`. */
function policyItems(entry) {
  const messaging = Array.isArray(entry?.messaging) ? entry.messaging : [];
  const changes = Array.isArray(entry?.changes) ? entry.changes : [];
  return [...messaging, ...changes.filter((c) => c?.field === 'messaging_policy_enforcement').map((c) => c.value)];
}

/** Every policy event in a Page webhook. Other events are skipped; an action we don't know is kept as it is. */
export function extractPolicyEvents(payload, now = new Date()) {
  if (payload?.object !== 'page' || !Array.isArray(payload.entry)) return [];
  const events = [];
  for (const entry of payload.entry) {
    for (const item of policyItems(entry)) {
      const policy = item?.policy_enforcement;
      const sourceId = String(item?.recipient?.id ?? entry.id ?? '');
      if (!policy || typeof policy !== 'object' || !sourceId) continue;
      events.push({
        sourceId,
        action: String(policy.action || 'unknown').toLowerCase().slice(0, 30),
        reason: policy.reason ? String(policy.reason) : null,
        eventTime: toDate(item.timestamp) ?? toDate(entry.time) ?? now,
        raw: item,
      });
    }
  }
  return events;
}

/**
 * The Instagram user id behind the id Meta sent. Usually that is a Facebook Page id, which instagram_accounts does not
 * hold, so the Page's linked Instagram account is used. Database only: Meta expects an answer within 5 seconds.
 */
export async function findIgUserId(pool, sourceId) {
  const direct = await pool.query('SELECT COALESCE(ig_user_id, page_id) AS ig_user_id FROM instagram_accounts WHERE ig_user_id = $1 OR page_id = $1 LIMIT 1', [sourceId]);
  if (direct.rows[0]) return direct.rows[0].ig_user_id;
  const linked = await pool.query('SELECT ig_user_id FROM facebook_pages WHERE page_id = $1 AND ig_user_id IS NOT NULL ORDER BY updated_at DESC LIMIT 1', [sourceId]);
  return linked.rows[0]?.ig_user_id ?? null;
}

/** Saves every policy event in the payload. Meta's retries hit the unique key and are reported as duplicates. */
export async function processPolicyPayload(payload, { pool }) {
  const results = [];
  for (const event of extractPolicyEvents(payload)) {
    const igUserId = await findIgUserId(pool, event.sourceId);
    const { rows } = await pool.query(
      `INSERT INTO account_policy_events (source_id, ig_user_id, action, reason, event_time, raw_payload)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (source_id, event_time, action) DO NOTHING
       RETURNING id`,
      [event.sourceId, igUserId, event.action, event.reason, event.eventTime.toISOString(), JSON.stringify(event.raw)]
    );
    results.push({ action: event.action, saved: rows.length > 0, matched: Boolean(igUserId) });
  }
  return results;
}

/**
 * Current status from the newest event of each action. Only event times count, so an event that arrives late can't
 * undo a newer one. A warning lasts until a later unblock, and never blocks.
 */
export function policyStatus(latest) {
  const newest = (action) => latest.find((e) => e.action === action) ?? null;
  const time = (e) => (e ? new Date(e.event_time).getTime() : -Infinity);
  const [block, unblock, warning] = ['block', 'unblock', 'warning'].map(newest);
  const describe = (status, e) => ({ status, reason: e?.reason ?? null, since: e?.event_time ?? null });
  if (block && time(block) >= time(unblock)) return describe('blocked', block);
  if (warning && time(warning) > time(unblock)) return describe('warning', warning);
  return describe('ok', unblock);
}

/**
 * Status and history for one Instagram account. Events are also matched through the user's own Facebook Pages, so ones
 * that arrived before the Page was connected still show up.
 */
export async function loadPolicyEvents(pool, account, { limit = DEFAULT_LIMIT } = {}) {
  const ids = [account.ig_user_id, account.page_id].filter(Boolean).map(String);
  const mine = `(ig_user_id = ANY($1) OR source_id = ANY($1)
    OR source_id IN (SELECT page_id FROM facebook_pages WHERE user_id = $2 AND ig_user_id = ANY($1)))`;
  const [latest, history] = await Promise.all([
    pool.query(
      `SELECT DISTINCT ON (action) action, reason, event_time FROM account_policy_events
        WHERE ${mine} AND action IN ('block', 'unblock', 'warning') ORDER BY action, event_time DESC`, [ids, account.user_id]),
    pool.query(
      `SELECT id, source_id, action, reason, event_time, created_at FROM account_policy_events
        WHERE ${mine} ORDER BY event_time DESC, id DESC LIMIT $3`, [ids, account.user_id, limit]),
  ]);
  return { ...policyStatus(latest.rows), events: history.rows };
}
