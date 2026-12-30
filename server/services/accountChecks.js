import { addDays, istDateString } from '../utils/dates.js';
import { loadInstagramHealth, loadPageHealth } from './accountHealth.js';
import { plainFlags, plainHistory, plainNotes, plainNumbers, reachTrend, summarize } from './agencyView.js';
import { fbGet } from './facebookApi.js';
import { igGet } from './instagramApi.js';
import { refreshPageIntegrity } from './pageIntegrity.js';
import { loadPolicyEvents } from './policyEvents.js';

/**
 * The morning check: reads an account's numbers from Meta, keeps one row a day in account_daily_checks, and shows them
 * together with the saved alerts. Used by the agency pages and by the owner's Health page.
 */

export const CHECK_DAYS = 30;
/** A result this fresh is shown again instead of asking Meta once more. */
const COOLDOWN_MS = 10 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 20000;
const TABLE = { instagram: 'instagram_accounts', facebook: 'facebook_pages' };

/** The id alerts and checks are stored under, in JavaScript and in SQL. */
const sourceId = (platform, row) => String(platform === 'instagram' ? row.ig_user_id || row.page_id : row.page_id);
const SOURCE_SQL = { instagram: "COALESCE(NULLIF(ig_user_id, ''), page_id)", facebook: 'page_id' };

/** Whose accounts: `where` gives a condition with $1 for a platform's table, `id` its value. */
export const userScope = (userId) => ({ where: () => 'user_id = $1', id: userId });
export const agencyScope = (agencyId) => ({
  where: (platform) => `user_id IN (SELECT user_id FROM agency_users WHERE agency_id = $1)
    AND NOT EXISTS (SELECT 1 FROM agency_unmapped_accounts un WHERE un.agency_id = $1 AND un.platform = '${platform}' AND un.source_id = ${SOURCE_SQL[platform]})`,
  id: agencyId,
});
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const sum = (list, pick) => list.reduce((total, x) => total + (num(pick(x)) ?? 0), 0);

// ----- Reading from Meta -----

/** 'connection' needs the owner to connect again; anything else may work on the next try. */
export const errorKind = (error) => ([10, 102, 190, 200].includes(Number(error?.code)) ? 'connection' : 'temporary');

/** People reached who don't follow the account, or null when Instagram gave no answer. */
export function newPeopleReached(json) {
  const total = json?.data?.find((m) => m.name === 'reach')?.total_value;
  if (!total) return null;
  const results = total.breakdowns?.[0]?.results;
  if (Array.isArray(results)) return sum(results.filter((r) => r.dimension_values?.includes('NON_FOLLOWER')), (r) => r.value);
  return total.value === 0 ? 0 : null; // reach without a breakdown says nothing about who was reached
}

function postNumbers(posts, now, { time, likes, comments, link }) {
  // Pinned posts can come first, so the newest is found by date.
  const byDate = posts.filter((p) => !Number.isNaN(new Date(time(p)).getTime())).sort((a, b) => new Date(time(b)) - new Date(time(a)));
  const age = (p) => now - new Date(time(p)).getTime();
  const recent = byDate.slice(0, 5);
  return {
    last_post_at: byDate[0] ? new Date(time(byDate[0])).toISOString() : null,
    last_post_link: byDate[0] ? link(byDate[0]) ?? null : null,
    // Reach is reported late, so a post only counts once it is a day old.
    judged_post: byDate.some((p) => age(p) >= DAY_MS && age(p) <= 7 * DAY_MS),
    recent_posts: recent.length, recent_likes: sum(recent, likes), recent_comments: sum(recent, comments),
  };
}

/** Returns { numbers } or { error }. Only the profile is essential; whatever else fails is left out. */
export async function readInstagram(account, { get = igGet, now = Date.now() } = {}) {
  const ask = (path, params) => get(account, path, params, { timeoutMs: TIMEOUT_MS });
  const profile = await ask('me', { fields: 'followers_count,media_count' });
  if (profile.error) return { error: profile.error };
  const until = Math.floor(now / 1000);
  const insights = (days, params, end = until) => ask('me/insights', { period: 'day', metric_type: 'total_value', since: end - days * 86400, until: end, ...params });
  const [quota, media, twoDays, week, weekBefore] = await Promise.all([
    ask(`${account.page_id}/content_publishing_limit`, { fields: 'quota_usage,config' }),
    ask('me/media', { fields: 'id,timestamp,permalink,like_count,comments_count', limit: 10 }),
    insights(2, { metric: 'reach,views,accounts_engaged,total_interactions' }),
    insights(7, { metric: 'reach', breakdown: 'follow_type' }),
    insights(7, { metric: 'reach' }, until - 7 * 86400),
  ]);
  for (const [name, r] of Object.entries({ quota, media, twoDays, week, weekBefore })) if (r.error) console.warn(`Check instagram#${account.id} ${name}: ${r.error.message}`);
  const metric = (name, r = twoDays) => num(r.data?.data?.find((m) => m.name === name)?.total_value?.value);
  const q = quota.data?.data?.[0];
  return {
    numbers: {
      followers: num(profile.data.followers_count), posts: num(profile.data.media_count),
      ...(Array.isArray(media.data?.data) ? postNumbers(media.data.data, now, { time: (p) => p.timestamp, likes: (p) => p.like_count, comments: (p) => p.comments_count, link: (p) => p.permalink }) : {}),
      reach: metric('reach'), views: metric('views'), engaged: metric('accounts_engaged'), interactions: metric('total_interactions'),
      reach_week: metric('reach', week), reach_week_before: metric('reach', weekBefore),
      new_people: week.error ? null : newPeopleReached(week.data),
      quota_used: num(q?.quota_usage), quota_total: num(q?.config?.quota_total),
    },
  };
}

/** Also refreshes the Page's saved status, which the first two flags are read from. */
export async function readFacebook(pool, page, { get = fbGet, now = Date.now() } = {}) {
  const timed = { fetchImpl: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) }) };
  const ask = (path, params) => get(path, page.page_access_token, params, timed);
  const [status, profile, posts] = await Promise.all([
    refreshPageIntegrity(pool, page, { get }),
    ask(page.page_id, { fields: 'followers_count' }),
    ask(`${page.page_id}/published_posts`, { fields: 'id,created_time,permalink_url,reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0)', limit: 10 }),
  ]);
  if (status.error) return { error: { code: status.code, message: status.error } };
  for (const [name, r] of Object.entries({ profile, posts })) if (r.error) console.warn(`Check facebook#${page.id} ${name}: ${r.error.message}`);
  return {
    numbers: {
      followers: num(profile.data?.followers_count),
      ...(Array.isArray(posts.data?.data) ? postNumbers(posts.data.data, now, { time: (p) => p.created_time, likes: (p) => p.reactions?.summary?.total_count, comments: (p) => p.comments?.summary?.total_count, link: (p) => p.permalink_url }) : {}),
    },
  };
}

// ----- Showing -----

const latestCheck = async (pool, platform, id) => (await pool.query(
  'SELECT checked_at, numbers, error FROM account_daily_checks WHERE platform = $1 AND source_id = $2 ORDER BY check_date DESC LIMIT 1', [platform, id])).rows[0] ?? null;

/** Why there is no answer, or null when there is one. Raw error texts stay on the server. */
function whyUnchecked(platform, row, health, check) {
  const app = platform === 'instagram' ? 'Instagram' : 'Facebook';
  if (row.deauthorized_at) return 'The account is disconnected. Ask its owner to connect it again.';
  if (!check) return 'Not checked yet. Click Check all accounts.';
  if (check.error === 'connection') return `The connection to ${app} stopped working. Ask the account owner to connect it again.`;
  if (check.error) return `${app} didn’t answer the last check. Try again in a few minutes.`;
  if (platform === 'facebook' && !health.page_status) return 'Facebook hasn’t shared this Page’s status yet. Ask its owner to connect the Page again.';
  return null;
}

async function view(pool, platform, row, given) {
  const [health, check] = await Promise.all([
    platform === 'facebook' ? loadPageHealth(pool, row) : loadInstagramHealth(pool, row),
    given ?? latestCheck(pool, platform, sourceId(platform, row)),
  ]);
  const why = whyUnchecked(platform, row, health, check);
  const flags = plainFlags(platform, health, check?.numbers ?? {}, why);
  return {
    health, check, why, flags,
    account: {
      platform, id: String(row.id), name: platform === 'facebook' ? row.name : row.page_name,
      picture: (platform === 'facebook' ? row.picture_url : row.profile_picture_url) || null,
      ...summarize(flags, why),
      flags: flags.map(({ id, label, status }) => ({ id, label, status })),
      followers: check?.numbers.followers ?? null, last_post_at: check?.numbers.last_post_at ?? null,
      reach: platform === 'instagram' && !why ? reachTrend(check?.numbers, new Date(check?.checked_at ?? 0).getTime()) : null,
      checked_at: check ? new Date(check.checked_at).toISOString() : null,
    },
  };
}

const ORDER = { attention: 0, unchecked: 1, clear: 2 };

/** Every account in `scope`, problems first. An account connected by two of the users is listed once. */
export async function listAccounts(pool, scope) {
  const [ig, fb] = await Promise.all([
    pool.query(`SELECT DISTINCT ON (${SOURCE_SQL.instagram}) * FROM instagram_accounts WHERE ${scope.where('instagram')}
                 ORDER BY ${SOURCE_SQL.instagram}, (deauthorized_at IS NOT NULL), (last_refresh_error IS NOT NULL), id`, [scope.id]),
    pool.query(`SELECT DISTINCT ON (page_id) * FROM facebook_pages WHERE ${scope.where('facebook')} ORDER BY page_id, (deauthorized_at IS NOT NULL), id`, [scope.id]),
  ]);
  const rows = [...ig.rows.map((r) => ['instagram', r]), ...fb.rows.map((r) => ['facebook', r])];
  const accounts = [];
  // A few at a time, so one agency with many accounts can't use up the database connections.
  for (let i = 0; i < rows.length; i += 4) {
    accounts.push(...(await Promise.all(rows.slice(i, i + 4).map(([platform, row]) => view(pool, platform, row)))).map((v) => v.account));
  }
  return accounts.sort((a, b) => ORDER[a.status] - ORDER[b.status] || String(a.name).localeCompare(String(b.name)));
}

const findRow = async (pool, scope, platform, id) => (TABLE[platform] && /^\d{1,18}$/.test(String(id))
  ? (await pool.query(`SELECT * FROM ${TABLE[platform]} WHERE id = $2 AND ${scope.where(platform)}`, [scope.id, id])).rows[0] ?? null : null);

/** Takes one account away from an agency. Returns false when the agency can't see it. */
export async function unmapAccount(pool, agencyId, platform, id) {
  const row = await findRow(pool, agencyScope(agencyId), platform, id);
  if (!row) return false;
  await pool.query('INSERT INTO agency_unmapped_accounts (agency_id, platform, source_id, name) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING',
    [agencyId, platform, sourceId(platform, row), platform === 'facebook' ? row.name : row.page_name]);
  return true;
}

/** The last CHECK_DAYS days, oldest first. A day without a check is 'unchecked'. */
async function loadDays(pool, platform, id, today) {
  const start = addDays(today, 1 - CHECK_DAYS);
  const { rows } = await pool.query(
    `SELECT check_date::text AS date, features, removed_content, recommendations, reasons FROM account_daily_checks
      WHERE platform = $1 AND source_id = $2 AND check_date >= $3`, [platform, id, start]);
  const byDate = new Map(rows.map((r) => [r.date, r]));
  return Array.from({ length: CHECK_DAYS }, (_, i) => {
    const date = addDays(start, i);
    const r = byDate.get(date);
    const flags = r ? [r.features, r.removed_content, r.recommendations] : [];
    return { date, status: flags.includes('attention') ? 'attention' : flags.includes('clear') ? 'clear' : 'unchecked', reasons: r?.reasons ?? [] };
  });
}

/** One account in full, or null when it isn't in `scope`. */
export async function loadAccount(pool, scope, platform, id, { today = istDateString() } = {}) {
  const row = await findRow(pool, scope, platform, id);
  if (!row) return null;
  const { account, flags, why, health, check } = await view(pool, platform, row);
  const [policy, days] = await Promise.all([
    platform === 'facebook' ? loadPolicyEvents(pool, { page_id: row.page_id, user_id: row.user_id }).then((p) => p.events) : [],
    loadDays(pool, platform, sourceId(platform, row), today),
  ]);
  let linked = null;
  if (health.linked_facebook_page) {
    const page = (await pool.query(`SELECT * FROM facebook_pages WHERE user_id = $2 AND page_id = $3 AND ${scope.where('facebook')}`, [scope.id, row.user_id, health.linked_facebook_page.page_id])).rows[0];
    if (page) linked = (await view(pool, 'facebook', page)).account;
  }
  return {
    account, why_unchecked: why, flags, history: plainHistory(health.alerts, policy), linked_page: linked, days,
    numbers: plainNumbers(platform, check?.numbers), notes: plainNotes(check?.numbers),
  };
}

// ----- Checking -----

const running = new Map();

async function check(pool, platform, row, { read, now }) {
  const id = sourceId(platform, row);
  const today = istDateString(new Date(now));
  const r = await read(pool, platform, row, now);
  if (r.error) console.warn(`Check ${platform}#${row.id} failed: ${r.error.code} ${r.error.message}`);
  const error = r.error ? errorKind(r.error) : null;
  // Compared with an earlier day, not with this morning's first click, so checking twice doesn't hide a removed post.
  const before = (await pool.query(
    `SELECT numbers->'posts' AS posts FROM account_daily_checks
      WHERE platform = $1 AND source_id = $2 AND check_date < $3 AND jsonb_typeof(numbers->'posts') = 'number' ORDER BY check_date DESC LIMIT 1`, [platform, id, today])).rows[0];
  // After a failed read the last known numbers stay on screen.
  const numbers = r.numbers ? { ...r.numbers, posts_before: before?.posts ?? null } : (await latestCheck(pool, platform, id))?.numbers ?? {};
  const result = await view(pool, platform, row, { checked_at: new Date(now), numbers, error });
  const status = Object.fromEntries(result.flags.map((f) => [f.id, f.status]));
  await pool.query(
    `INSERT INTO account_daily_checks (platform, source_id, check_date, checked_at, features, removed_content, recommendations, reasons, numbers, error)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     ON CONFLICT (platform, source_id, check_date) DO UPDATE SET checked_at = EXCLUDED.checked_at, features = EXCLUDED.features,
       removed_content = EXCLUDED.removed_content, recommendations = EXCLUDED.recommendations, reasons = EXCLUDED.reasons, numbers = EXCLUDED.numbers, error = EXCLUDED.error`,
    [platform, id, today, new Date(now).toISOString(), status.features, status.removed_content, status.recommendations,
      JSON.stringify(result.flags.flatMap((f) => f.problems.map((p) => p.title))), JSON.stringify(numbers), error]);
  return result.account;
}

const readMeta = (pool, platform, row, now) => (platform === 'instagram' ? readInstagram(row, { now }) : readFacebook(pool, row, { now }));

/** Checks one account now. Returns { account, fresh }, or null when it isn't in `scope`. `fresh` is false when the last result was reused. */
export async function checkAccount(pool, scope, platform, id, { read = readMeta, now = Date.now() } = {}) {
  const row = await findRow(pool, scope, platform, id);
  if (!row) return null;
  const key = `${platform}:${sourceId(platform, row)}`;
  const last = await latestCheck(pool, platform, sourceId(platform, row));
  // A failed check may be repeated at once.
  if (row.deauthorized_at || (last && !last.error && now - new Date(last.checked_at).getTime() < COOLDOWN_MS)) {
    return { account: (await view(pool, platform, row, last)).account, fresh: false };
  }
  if (!running.has(key)) running.set(key, check(pool, platform, row, { read, now }).finally(() => running.delete(key)));
  return { account: { ...(await running.get(key)), id: String(row.id) }, fresh: true };
}
