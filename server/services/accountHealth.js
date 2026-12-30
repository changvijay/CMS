import { loadPolicyEvents } from './policyEvents.js';

/** Turns everything stored about an account into the five things people see in Instagram's Account Status. */

const RECENT_MS = 30 * 24 * 60 * 60 * 1000;
const NOT_AVAILABLE = { status: 'not_available', note: 'Meta does not share this with other apps. Check Account Status in the app.' };
const item = (reasons, otherwise, note = null) => ({ status: reasons.length ? 'issue' : otherwise, reasons, ...(note && !reasons.length ? { note } : {}) });
const reason = (e) => ({ type: e.event_type, message: e.message, permalink: e.permalink, since: e.event_time, ...(e.details?.title ? { content_title: e.details.title } : {}) });

const epoch = (v) => (typeof v === 'number' ? v * 1000 : new Date(v).getTime());
/** Restrictions still in force. */
export const activeRestrictions = (rows, now = Date.now()) => (rows || []).filter((r) =>
  String(r.status).toUpperCase() !== 'UNRESTRICTED' && !(r.expiration_time && epoch(r.expiration_time) <= now));

const recentOpen = (events, now) => events.filter((e) => e.status === 'open' && now - new Date(e.event_time).getTime() < RECENT_MS);

/** `integrity` is a page_integrity_status row (or null), `policy` the Messenger status, `events` this Page's health events. */
export function pageHealth({ integrity, policy, events, now = Date.now() }) {
  const known = Boolean(integrity?.status);
  const open = recentOpen(events, now);
  // Meta's own answer wins; the events only fill in when it could not be read.
  const restrictions = known
    ? activeRestrictions(integrity.restrictions, now).map((r) => ({ type: r.feature, message: r.description ?? null, since: r.applied_time ? new Date(epoch(r.applied_time)) : null }))
    : open.filter((e) => e.event_type === 'restriction' && !(e.details?.expiration_time && new Date(e.details.expiration_time) <= now)).map((e) => ({ ...reason(e), type: e.details?.feature ?? 'restriction' }));
  const violations = known
    ? (integrity.violations || []).map((x) => ({ type: x.type, message: x.description ?? null, url: x.url ?? x.link ?? null }))
    : open.filter((e) => e.event_type === 'violation').map((e) => ({ ...reason(e), type: e.details?.type ?? 'violation' }));
  if (known && integrity.status === 'suspended' && !restrictions.length) restrictions.push({ type: 'suspended', message: 'Meta suspended this Page.', since: null });

  const messaging = restrictions.filter((r) => String(r.type).startsWith('page_messaging'));
  // Meta never withdraws a warning, so an old one stops counting; a block counts until it is lifted.
  const oldWarning = policy.status === 'warning' && now - new Date(policy.since).getTime() >= RECENT_MS;
  if (policy.status !== 'ok' && !oldWarning) messaging.push({ type: `messenger_${policy.status}`, message: policy.reason, since: policy.since });
  const content = open.filter((e) => e.source === 'facebook_feed').map(reason);
  const otherwise = known ? 'ok' : 'unknown';
  return {
    page_status: integrity?.status ?? null,
    checked_at: integrity?.checked_at ?? null,
    last_error: integrity?.last_error ?? null,
    items: {
      features: item(restrictions, otherwise),
      content_and_messages: item([...violations, ...messaging, ...content], otherwise),
      recommendations: NOT_AVAILABLE,
      under_18: NOT_AVAILABLE,
      monetization: NOT_AVAILABLE,
    },
    recommended_actions: integrity?.recommended_actions ?? [],
  };
}

/** Instagram never confirms that all is well, so without a problem the answer is "unknown", not "ok". */
export function instagramHealth({ events, now = Date.now() }) {
  const open = recentOpen(events, now);
  const note = 'No problem noticed. Instagram does not confirm this through its API.';
  return {
    items: {
      features: item(open.filter((e) => e.source === 'publish_error').map(reason), 'unknown', note),
      content_and_messages: item(open.filter((e) => ['missing_media', 'copyright'].includes(e.source)).map(reason), 'unknown', note),
      recommendations: NOT_AVAILABLE,
      under_18: NOT_AVAILABLE,
      monetization: NOT_AVAILABLE,
    },
  };
}

async function loadEvents(pool, platform, ids) {
  const { rows } = await pool.query(
    `SELECT id, source, platform, source_id, event_type, status, message, content_id, permalink, details, event_time, resolved_at
       FROM account_health_events WHERE platform = $1 AND source_id = ANY($2) AND status <> 'pending'
      ORDER BY (status = 'open') DESC, event_time DESC, id DESC LIMIT 100`, [platform, ids]);
  return rows;
}

/** `page` is a facebook_pages row of the signed-in user. */
export async function loadPageHealth(pool, page) {
  const [integrity, policy, events] = await Promise.all([
    pool.query('SELECT * FROM page_integrity_status WHERE page_id = $1', [page.page_id]),
    // Only this Page's own events: policy rows store the Page id as source_id.
    loadPolicyEvents(pool, { page_id: page.page_id, user_id: page.user_id }),
    loadEvents(pool, 'facebook', [page.page_id]),
  ]);
  return { page_id: page.page_id, name: page.name, disconnected: Boolean(page.deauthorized_at), ...pageHealth({ integrity: integrity.rows[0] ?? null, policy, events }), alerts: events };
}

/** `account` is an instagram_accounts row of the signed-in user. The linked Page's health is separate: it is not Instagram's. */
export async function loadInstagramHealth(pool, account) {
  const ids = [account.ig_user_id, account.page_id].filter(Boolean).map(String);
  const [events, pages] = await Promise.all([
    loadEvents(pool, 'instagram', ids),
    pool.query('SELECT * FROM facebook_pages WHERE user_id = $1 AND ig_user_id = ANY($2) ORDER BY updated_at DESC LIMIT 1', [account.user_id, ids]),
  ]);
  return {
    account_id: account.id, name: account.page_name, disconnected: Boolean(account.deauthorized_at), ...instagramHealth({ events }), alerts: events,
    linked_facebook_page: pages.rows[0] ? await loadPageHealth(pool, pages.rows[0]) : null,
  };
}
