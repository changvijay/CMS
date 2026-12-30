import { fbGet } from './facebookApi.js';
import { resolveHealthEvents } from './healthEvents.js';

/** Meta's page_status API: is this Facebook Page restricted, and why. */

const list = (v) => (Array.isArray(v) ? v : []);
const timed = (ms) => ({ fetchImpl: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(ms) }) });

/** `page` is { page_id, page_access_token }. Saves the answer; a failed read keeps the last good one. Never throws on API errors. */
export async function refreshPageIntegrity(pool, page, { timeoutMs = 15000, get = fbGet } = {}) {
  const r = await get(`${page.page_id}/page_status`, page.page_access_token, {}, timed(timeoutMs));
  const body = Array.isArray(r.data?.data) ? r.data.data[0] : r.data;
  if (r.error || !body?.status) {
    const message = r.error ? `Error ${r.error.code}: ${r.error.message}` : 'Facebook returned no status.';
    await pool.query(
      `INSERT INTO page_integrity_status (page_id, last_error) VALUES ($1, $2)
       ON CONFLICT (page_id) DO UPDATE SET last_error = EXCLUDED.last_error, updated_at = NOW()`, [page.page_id, message]);
    return { error: message, code: r.error?.code };
  }
  const status = String(body.status).toLowerCase().slice(0, 20);
  const violations = list(body.violations);
  const restrictions = list(body.restrictions);
  await pool.query(
    `INSERT INTO page_integrity_status (page_id, status, violations, restrictions, recommended_actions, action_events, checked_at, last_error)
     VALUES ($1,$2,$3,$4,$5,$6,NOW(),NULL)
     ON CONFLICT (page_id) DO UPDATE SET status = EXCLUDED.status, violations = EXCLUDED.violations, restrictions = EXCLUDED.restrictions,
       recommended_actions = EXCLUDED.recommended_actions, action_events = EXCLUDED.action_events, checked_at = NOW(), last_error = NULL, updated_at = NOW()`,
    [page.page_id, status, JSON.stringify(violations), JSON.stringify(restrictions), JSON.stringify(list(body.recommended_actions)),
      JSON.stringify(list(body.actions_events ?? body.action_events))]
  );
  if (status === 'ok' && !violations.length && !restrictions.length) await resolveHealthEvents(pool, { source: 'page_integrity', sourceId: page.page_id });
  return { status };
}

/** Refreshes a Page known only by its id, with the newest token we hold. Quick, because Meta waits 5 seconds for a webhook answer. */
export async function refreshPageIntegrityById(pool, pageId) {
  const { rows } = await pool.query(
    'SELECT page_id, page_access_token FROM facebook_pages WHERE page_id = $1 AND deauthorized_at IS NULL ORDER BY updated_at DESC LIMIT 1', [pageId]);
  return rows[0] ? refreshPageIntegrity(pool, rows[0], { timeoutMs: 3000 }) : null;
}
