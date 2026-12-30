import express from 'express';
import { pool, isDbReady, getInstagramAccountsByUserId, getLinkedInAccountsByUserId, getYoutubeAccountsByUserId } from '../db.js';
import { pickAccount } from '../utils/accounts.js';
import { syncFacebookPage, syncInstagramAccount, syncLinkedInAccount, syncYoutubeAccount } from '../services/syncService.js';
import { getFacebookPagesByUserId } from './facebookInsights.js';
import { loadAccess } from '../services/clientAccess.js';
import { isAuthError } from '../utils/authErrors.js';
import {
  METRICS,
  PRIMARY_METRIC,
  sumMetrics,
  computeDeltas,
  movingAverage,
  detectAnomalies,
  linearForecast,
  bestWeekday,
} from '../services/analytics.js';
import { invalidateLiveInsights, loadDaily } from '../services/dailyInsights.js';
import { invalidateFacebookPage } from '../services/facebookInsights.js';
import { lastNightlyRun } from '../jobs/snapshot.js';
import { addDays, daysBetween, isDateString, istDateString } from '../utils/dates.js';

/** One account may not hold up the rest: past this, it is reported as failed and the others still answer. */
const SYNC_TIMEOUT_MS = 90 * 1000;

/** "Update data" may run once an hour per user (the nightly update keeps everything current anyway). */
export const MANUAL_SYNC_INTERVAL_MS = 60 * 60 * 1000;
const INTERVAL_SQL = `(${MANUAL_SYNC_INTERVAL_MS} || ' milliseconds')::interval`;

/**
 * Takes this hour's "Update data" for the user. Atomic, so two clicks or two devices at once cannot both pass.
 * Returns { ok: true } or { ok: false, nextAllowedAt }.
 */
export async function claimManualSync(userId, db = pool) {
  const claimed = await db.query(
    `UPDATE users SET last_manual_sync_at = now()
     WHERE id = $1 AND (last_manual_sync_at IS NULL OR last_manual_sync_at <= now() - ${INTERVAL_SQL})`,
    [userId]
  );
  if (claimed.rowCount === 1) return { ok: true };
  return { ok: false, nextAllowedAt: await nextManualSyncAt(userId, db) };
}

/** When the user may press "Update data" again (null: now). */
export async function nextManualSyncAt(userId, db = pool) {
  const { rows } = await db.query(
    `SELECT CASE WHEN last_manual_sync_at > now() - ${INTERVAL_SQL} THEN last_manual_sync_at + ${INTERVAL_SQL} END AS next_at
     FROM users WHERE id = $1`,
    [userId]
  );
  return rows[0]?.next_at ?? null;
}

/** Gives the hour back when an update saved nothing (every account failed), so the user can retry after fixing it. */
async function releaseManualSync(userId, db = pool) {
  await db.query('UPDATE users SET last_manual_sync_at = NULL WHERE id = $1', [userId]);
}

/** Once `sync` settles (saved or failed part way), forget cached live numbers for that account. */
function clearCachesWhenDone(platform, account, sync) {
  const clear = () => {
    if (platform === 'facebook') invalidateFacebookPage(account);
    else invalidateLiveInsights(platform, account.id);
  };
  return sync.then((result) => { clear(); return result; }, (err) => { clear(); throw err; });
}

function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error(message), { status: 504 })), ms); }),
  ]).finally(() => clearTimeout(timer));
}

const TABLES = {
  instagram: { table: 'ig_daily_metrics' },
  youtube: { table: 'yt_daily_metrics' },
  linkedin: { table: 'li_daily_metrics' },
};

const MEDIA_NUMERIC = ['reach', 'views', 'likes', 'comments', 'saves', 'shares', 'reposts', 'total_interactions', 'follows',
  'profile_visits', 'replies', 'link_clicks', 'skip_rate', 'avg_watch_seconds', 'total_watch_seconds', 'duration_seconds'];

/** Postgres returns BIGINT/NUMERIC as strings; the UI does arithmetic on these, so convert them. */
export function normalizeMediaRow(row) {
  const out = { ...row };
  for (const k of MEDIA_NUMERIC) out[k] = row[k] === null || row[k] === undefined ? null : Number(row[k]);
  return out;
}

/** True for ?live=1 / ?live=true: the user picked a custom range and wants numbers straight from the platform. */
export const wantsLive = (value) => value === '1' || value === 'true';

/**
 * The comparison period. Stored when it is inside the retention window, otherwise fetched live and kept for hours
 * (past days don't change). If the platform can't provide it, the comparison is simply left out.
 */
export async function loadPrevious(platform, accounts, since, until, opts = {}) {
  try {
    return (await loadDaily(platform, accounts, since, until, { ...opts, past: true })).rows;
  } catch {
    return [];
  }
}

/** An error whose status and JSON body go back to the caller as they are (bad input, not found, platform refused). */
const clientError = (status, body) => Object.assign(new Error(body.error), { status, body, expose: true });

/**
 * One Instagram, YouTube or LinkedIn account's daily numbers over [since, until] (default: the last 30 days), with
 * totals, changes against the period before, a 7-day average, unusual days, a 7-day forecast and the best weekday.
 * `deltas` is empty for a client whose agency doesn't show changes. Used by the History pages and the MCP tools. Throws clientError for bad input, no account, or a platform refusal.
 */
export async function loadPlatformHistory(userId, platform, { accountId, since: sinceIn, until: untilIn, live = false } = {}) {
  if (!TABLES[platform]) throw clientError(400, { error: 'platform must be instagram, youtube or linkedin.' });
  const account = await pickAccount(platform, userId, accountId);
  if (!account) throw clientError(404, { error: `No ${platform} account found for user.` });

  const until = isDateString(untilIn) ? untilIn : addDays(istDateString(), -1);
  const since = isDateString(sinceIn) ? sinceIn : addDays(until, -29);
  if (since > until) throw clientError(400, { error: 'since must be on or before until.' });

  const span = daysBetween(since, until) + 1;
  const prevUntil = addDays(since, -1);
  const prevSince = addDays(prevUntil, -(span - 1));

  const { changes } = await loadAccess(userId);
  let current, previous;
  try {
    [current, previous] = await Promise.all([
      loadDaily(platform, [account], since, until, { live }),
      changes ? loadPrevious(platform, [account], prevSince, prevUntil) : [],
    ]);
  } catch (error) {
    if (error.status === 400) throw clientError(400, { error: error.message });
    throw error;
  }
  if (current.errors.length) {
    const e = current.errors[0];
    const status = Number.isInteger(e.code) && e.code >= 400 && e.code < 600 ? e.code : 502;
    throw clientError(status, { error: e.message, error_details: { code: e.code, message: e.message, reason: e.reason } });
  }
  const daily = current.rows;

  const metrics = METRICS[platform];
  const primary = PRIMARY_METRIC[platform];
  const points = daily.map((r) => ({ date: r.metric_date, value: r[primary] ?? 0 }));
  const values = points.map((p) => p.value);
  const ma7 = movingAverage(values, 7);

  return {
    platform,
    source: current.source,
    account: { id: account.id, name: account.page_name || account.channel_name },
    range: { since, until, days: span, previous_since: prevSince, previous_until: prevUntil },
    coverage: { days_with_data: daily.length, previous_days_with_data: previous.length },
    primary_metric: primary,
    daily: daily.map((r, i) => ({
      date: r.metric_date,
      ...Object.fromEntries(metrics.map((m) => [m, r[m] ?? null])),
      [`${primary}_ma7`]: ma7[i],
    })),
    totals: sumMetrics(daily, metrics),
    deltas: changes ? computeDeltas(sumMetrics(daily, metrics), sumMetrics(previous, metrics)) : {},
    anomalies: detectAnomalies(points),
    forecast: linearForecast(values, 7),
    best_weekday: bestWeekday(points),
    last_synced_at: current.source === 'stored' && daily.length ? daily[daily.length - 1].synced_at : null,
    fetched_at: current.source === 'live' ? new Date().toISOString() : null,
  };
}

/** The latest saved numbers of one account's posts or videos, newest first (at most 200). */
export async function loadStoredMedia(userId, platform, { accountId, limit } = {}) {
  if (!TABLES[platform]) throw clientError(400, { error: 'platform must be instagram, youtube or linkedin.' });
  const account = await pickAccount(platform, userId, accountId);
  if (!account) throw clientError(404, { error: `No ${platform} account found for user.` });
  const max = Math.min(parseInt(limit, 10) || 50, 200);
  // Latest snapshot per media item, newest posts first
  const { rows } = await pool.query(
    `SELECT * FROM (
       SELECT DISTINCT ON (media_id) *
         FROM media_snapshots
        WHERE platform = $1 AND account_id = $2
        ORDER BY media_id, captured_on DESC
     ) latest
     ORDER BY published_at DESC NULLS LAST
     LIMIT $3`,
    [platform, account.id, max]
  );
  return { platform, account_id: account.id, media: rows.map(normalizeMediaRow) };
}

/**
 * "Update data" for one user: all accounts, one platform, or one account, at the same time and each on its own,
 * so one that fails, hangs or is logged out never stops the others. Once an hour per user.
 * Returns { status, body, retryAfter? } in the shape POST /sync answers with.
 */
export async function runManualSync(userId, { platform, accountId: onlyId, mediaLimit: mediaLimitIn } = {}) {
  let slot;
  try {
    slot = await claimManualSync(userId);
  } catch (err) {
    console.error('Update limit check failed:', err.message);
    return { status: 500, body: { error: 'Could not start the update. Try again in a moment.' } };
  }
  if (!slot.ok) {
    const retryAfter = Math.max(1, Math.ceil((new Date(slot.nextAllowedAt).getTime() - Date.now()) / 1000));
    return {
      status: 429,
      retryAfter,
      body: {
        error: 'You can update data once an hour. Your numbers also update automatically every night at 2 AM.',
        next_allowed_at: slot.nextAllowedAt,
        retry_after_seconds: retryAfter,
      },
    };
  }
  const requested = parseInt(mediaLimitIn, 10);
  const mediaLimit = Number.isFinite(requested) ? Math.min(Math.max(requested, 5), 200) : undefined;
  const want = (p) => !platform || platform === p;

  const SOURCES = [
    { platform: 'instagram', load: getInstagramAccountsByUserId, name: (a) => a.page_name, sync: (a) => syncInstagramAccount(a, { mediaLimit }) },
    { platform: 'youtube', load: getYoutubeAccountsByUserId, name: (a) => a.channel_name, sync: (a) => syncYoutubeAccount(a, { mediaLimit }) },
    { platform: 'linkedin', load: getLinkedInAccountsByUserId, name: (a) => a.page_name ?? a.name, sync: (a) => syncLinkedInAccount(a, { mediaLimit }) },
    { platform: 'facebook', load: getFacebookPagesByUserId, name: (a) => a.name, sync: (a) => syncFacebookPage(a) },
  ].filter((src) => want(src.platform));

  const errors = [];
  // Loading one platform's account list can fail on its own too.
  const lists = await Promise.all(SOURCES.map(async (src) => {
    try {
      return (await src.load(userId)).filter((a) => !onlyId || String(a.id) === String(onlyId));
    } catch (err) {
      errors.push({ platform: src.platform, account_id: null, name: null, code: 500, message: `Could not load ${src.platform} accounts: ${err.message}`, auth: false });
      return [];
    }
  }));

  const settled = await Promise.allSettled(SOURCES.flatMap((src, i) => lists[i].map((account) =>
    // The server's short-lived caches are cleared when the sync really ends, even after it timed out here:
    // a slow account keeps saving in the background, and its fresh rows must not hide behind a cached copy.
    withTimeout(clearCachesWhenDone(src.platform, account, src.sync(account)), SYNC_TIMEOUT_MS, `${src.platform} took too long to answer`)
      .then((result) => ({ ...result, platform: src.platform, account_id: account.id, name: src.name(account) }))
      .catch((err) => Promise.reject(Object.assign(err instanceof Error ? err : new Error(String(err)), { src, account }))))));

  const results = [];
  for (const s of settled) {
    if (s.status === 'fulfilled') { results.push(s.value); continue; }
    const err = s.reason;
    errors.push({
      platform: err.src.platform,
      account_id: err.account.id,
      name: err.src.name(err.account),
      code: Number.isInteger(err.status) ? err.status : 500,
      reason: err.reason,
      message: err.message,
      auth: isAuthError(err),
    });
  }
  if (!results.length) await releaseManualSync(userId).catch((err) => console.error('Could not release the update slot:', err.message));
  const nextAllowedAt = results.length ? await nextManualSyncAt(userId).catch(() => null) : null;
  return { status: errors.length && !results.length ? 502 : 200, body: { results, errors, next_allowed_at: nextAllowedAt } };
}

export function createHistoryRouter(authenticateToken) {
  const router = express.Router();

  router.get('/history/:platform', authenticateToken, async (req, res) => {
    if (!isDbReady()) return res.status(503).json({ error: 'Database is not connected; stored history is unavailable.' });
    try {
      const { platform } = req.params;
      return res.json(await loadPlatformHistory(req.user.userId, platform, {
        accountId: req.query.accountId, since: req.query.since, until: req.query.until, live: wantsLive(req.query.live),
      }));
    } catch (error) {
      if (error.expose) return res.status(error.status).json(error.body);
      console.error('History error:', error);
      return res.status(500).json({ error: 'Failed to load history.' });
    }
  });

  router.get('/history/:platform/media', authenticateToken, async (req, res) => {
    if (!isDbReady()) return res.status(503).json({ error: 'Database is not connected; stored history is unavailable.' });
    try {
      return res.json(await loadStoredMedia(req.user.userId, req.params.platform, { accountId: req.query.accountId, limit: req.query.limit }));
    } catch (error) {
      if (error.expose) return res.status(error.status).json(error.body);
      console.error('Media history error:', error);
      return res.status(500).json({ error: 'Failed to load stored media.' });
    }
  });

  // Manual sync of the current user's accounts (all, or one platform / account).
  // Every account runs at the same time and on its own: one that fails, hangs or is logged out never stops the others.
  // When "Update data" can be pressed again, and when the nightly update last ran.
  router.get('/sync/status', authenticateToken, async (req, res) => {
    if (!isDbReady()) return res.status(503).json({ error: 'Database is not connected.' });
    try {
      const [nextAt, nightly] = await Promise.all([nextManualSyncAt(req.user.userId), lastNightlyRun()]);
      return res.json({
        next_allowed_at: nextAt,
        interval_minutes: MANUAL_SYNC_INTERVAL_MS / 60000,
        nightly: nightly && { period: nightly.period, started_at: nightly.started_at, finished_at: nightly.finished_at },
      });
    } catch (err) {
      console.error('Sync status failed:', err.message);
      return res.status(500).json({ error: 'Could not load the update status.' });
    }
  });

  router.post('/sync', authenticateToken, async (req, res) => {
    if (!isDbReady()) return res.status(503).json({ error: 'Database is not connected; cannot store snapshots.' });
    const { status, body, retryAfter } = await runManualSync(req.user.userId, {
      platform: req.body?.platform, accountId: req.body?.accountId, mediaLimit: req.body?.mediaLimit,
    });
    if (retryAfter) res.setHeader('Retry-After', String(retryAfter));
    return res.status(status).json(body);
  });

  return router;
}
