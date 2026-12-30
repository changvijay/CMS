import cron from 'node-cron';
import { getAllFacebookPages, getAllInstagramAccounts, getAllLinkedInAccounts, getAllYoutubeAccounts, isDbReady, pool } from '../db.js';
import { addDays, istDateString } from '../utils/dates.js';
import { invalidateLiveInsights } from '../services/dailyInsights.js';
import { invalidateFacebookPage } from '../services/facebookInsights.js';
import { refreshAllLinkedInTokens } from '../services/linkedinAuth.js';
import { refreshAllInstagramTokens } from '../services/instagramAuth.js';
import { runHealthJob } from './health.js';
import { runRetentionJob } from '../services/retention.js';
import { runPostCleanup } from '../services/postCleanup.js';
import { tidyAutoDms } from '../services/autoDmCounts.js';
import { syncFacebookPage, syncInstagramAccount, syncInstagramStories, syncLinkedInAccount, syncYoutubeAccount } from '../services/syncService.js';

export async function runSnapshotJob() {
  if (!isDbReady()) {
    console.warn('Snapshot job skipped: database not connected.');
    return;
  }
  for (const account of await getAllInstagramAccounts()) {
    try {
      const r = await syncInstagramAccount(account, { days: 7 });
      invalidateLiveInsights('instagram', account.id);
      console.log(`Snapshot instagram#${account.id}: ${r.days_synced} days, ${r.media_snapshots} media`);
    } catch (err) {
      console.warn(`Snapshot instagram#${account.id} failed: ${err.message}`);
    }
  }
  for (const account of await getAllYoutubeAccounts()) {
    try {
      const r = await syncYoutubeAccount(account, { days: 7 });
      invalidateLiveInsights('youtube', account.id);
      console.log(`Snapshot youtube#${account.id}: ${r.days_synced} days, ${r.media_snapshots} videos`);
    } catch (err) {
      console.warn(`Snapshot youtube#${account.id} failed: ${err.message}`);
    }
  }
  for (const account of await getAllLinkedInAccounts()) {
    try {
      const r = await syncLinkedInAccount(account, { days: 7 });
      invalidateLiveInsights('linkedin', account.id);
      console.log(`Snapshot linkedin#${account.id}: ${r.days_synced} days, ${r.media_snapshots} posts`);
    } catch (err) {
      console.warn(`Snapshot linkedin#${account.id} failed: ${err.message}`);
    }
  }
  for (const page of await getAllFacebookPages()) {
    try {
      const r = await syncFacebookPage(page, { days: 7 });
      invalidateFacebookPage(page);
      console.log(`Snapshot facebook#${page.id}: ${r.days_synced} days, ${r.media_snapshots} posts, ${r.reels} reels`);
    } catch (err) {
      console.warn(`Snapshot facebook#${page.id} failed: ${err.message}`);
    }
  }
}

/** Stories last 24 hours, so catching them only once a day would lose most of them. */
export async function runStoriesJob() {
  if (!isDbReady()) return;
  for (const account of await getAllInstagramAccounts()) {
    try {
      const r = await syncInstagramStories(account);
      if (r.stories) console.log(`Stories instagram#${account.id}: captured ${r.stories}`);
    } catch (err) {
      console.warn(`Stories instagram#${account.id} failed: ${err.message}`);
    }
  }
}

// ---------------------------------------------------------------------------
// The nightly update: 02:00 IST, once a day
// ---------------------------------------------------------------------------

/** Hour (IST) of the nightly update. */
export const NIGHTLY_HOUR_IST = 2;
/** A run that started this long ago and never finished (the server was stopped) may be started again. */
const STUCK_AFTER_MS = 2 * 60 * 60 * 1000;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/**
 * Which night's update is due at `now`: the IST date of the most recent 02:00 IST.
 * At 01:59 IST on the 5th that is still the 4th; from 02:00 IST it is the 5th.
 */
export function dueNightlyPeriod(now = new Date()) {
  const today = istDateString(now);
  const istHour = new Date(now.getTime() + IST_OFFSET_MS).getUTCHours();
  return istHour >= NIGHTLY_HOUR_IST ? today : addDays(today, -1);
}

/**
 * Atomically claims `name` for `period`. True only for the one caller that should do the work: the period is newer
 * than the last run, or the last run was left unfinished long enough ago that its server must have stopped.
 */
export async function claimJob(name, period, db = pool) {
  const { rowCount } = await db.query(
    `INSERT INTO job_runs (name, period, started_at, finished_at) VALUES ($1, $2, now(), NULL)
     ON CONFLICT (name) DO UPDATE SET period = EXCLUDED.period, started_at = now(), finished_at = NULL
     WHERE job_runs.period < EXCLUDED.period
        OR (job_runs.finished_at IS NULL AND job_runs.started_at < now() - ($3 || ' milliseconds')::interval)`,
    [name, period, String(STUCK_AFTER_MS)]
  );
  return rowCount === 1;
}

export async function finishJob(name, period, db = pool) {
  await db.query('UPDATE job_runs SET finished_at = now() WHERE name = $1 AND period = $2', [name, period]);
}

/** When the last nightly update started and finished (for the status endpoint). */
export async function lastNightlyRun(db = pool) {
  const { rows } = await db.query("SELECT period, started_at, finished_at FROM job_runs WHERE name = 'nightly'");
  return rows[0] ?? null;
}

/**
 * Runs the nightly update if tonight's has not run yet: every account's last 7 days and posts, then old rows are
 * cleared and tokens topped up. Safe to call from anywhere and any number of times: only one caller does the work.
 * Returns { ran, period }.
 */
export async function runNightlyIfDue(trigger, now = new Date()) {
  if (!isDbReady()) return { ran: false, period: null, reason: 'database not connected' };
  const period = dueNightlyPeriod(now);
  if (!(await claimJob('nightly', period))) return { ran: false, period, reason: 'already done' };
  console.log(`Nightly update ${period} started (${trigger}).`);
  const t0 = Date.now();
  try {
    await runSnapshotJob().catch((err) => console.error('Snapshot job crashed:', err));
    await runHealthJob(period).catch((err) => console.error('Health job crashed:', err));
    // Old insights are removed after the snapshot, so the database only holds the retention window.
    await runRetentionJob().catch((err) => console.error('Retention job crashed:', err));
    await tidyAutoDms(pool).catch((err) => console.error('Auto DM tidy-up crashed:', err));
    await runPostCleanup(pool).catch((err) => console.error('Post cleanup crashed:', err));
    // Tokens are topped up well before they expire, so nobody has to reconnect.
    await refreshAllLinkedInTokens().catch((err) => console.error('LinkedIn refresh job crashed:', err));
    await refreshAllInstagramTokens().catch((err) => console.error('Instagram refresh job crashed:', err));
  } finally {
    await finishJob('nightly', period).catch((err) => console.error('Could not mark the nightly update done:', err));
    console.log(`Nightly update ${period} finished in ${Math.round((Date.now() - t0) / 1000)}s.`);
  }
  return { ran: true, period };
}

/** Stories every 6 hours, once per slot across all instances. */
export async function runStoriesIfDue(trigger, now = new Date()) {
  if (!isDbReady()) return { ran: false };
  const slot = `${istDateString(now)}T${String(Math.floor(new Date(now.getTime() + IST_OFFSET_MS).getUTCHours() / 6) * 6).padStart(2, '0')}`;
  if (!(await claimJob('stories', slot))) return { ran: false, period: slot };
  try {
    await runStoriesJob();
  } finally {
    await finishJob('stories', slot).catch(() => {});
  }
  console.log(`Stories ${slot} captured (${trigger}).`);
  return { ran: true, period: slot };
}

/**
 * The built-in timers. On Cloud Run they only fire while an instance is running with CPU (min-instances=1 and
 * --no-cpu-throttling); Cloud Scheduler calling /api/cron/nightly is the reliable trigger. Both are safe together.
 */
export function startSnapshotSchedule() {
  if (process.env.DISABLE_SNAPSHOT_CRON === 'true') return;
  const log = (what) => (err) => console.error(`${what} crashed:`, err);
  cron.schedule(`0 ${NIGHTLY_HOUR_IST} * * *`, () => { runNightlyIfDue('timer').catch(log('Nightly update')); }, { timezone: 'Asia/Kolkata' });
  // Catch-up: if the server was asleep or restarting at 02:00, the missed update runs as soon as it is up again.
  cron.schedule('*/15 * * * *', () => { runNightlyIfDue('catch-up').catch(log('Nightly update')); }, { timezone: 'Asia/Kolkata' });
  setTimeout(() => runNightlyIfDue('boot').catch(log('Nightly update')), 60 * 1000).unref();
  cron.schedule('0 */6 * * *', () => { runStoriesIfDue('timer').catch(log('Stories job')); }, { timezone: 'Asia/Kolkata' });
}
