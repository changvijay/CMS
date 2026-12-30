import { describe, expect, it, vi } from 'vitest';
import { instagramHealth } from '../services/accountHealth.js';
import { checkAccount, errorKind, newPeopleReached, readFacebook, readInstagram, userScope } from '../services/accountChecks.js';
import { plainFlags, plainNotes, plainNumbers, reachTrend } from '../services/agencyView.js';

const now = new Date('2026-12-26T06:00:00Z').getTime();
const ago = (days) => new Date(now - days * 86400000).toISOString();
const reach = (value, results) => ({ data: [{ name: 'reach', total_value: { value, ...(results ? { breakdowns: [{ results: results.map(([k, v]) => ({ dimension_values: [k], value: v })) }] } : {}) } }] });
const healthy = instagramHealth({ events: [], now });
const flags = (numbers, health = healthy) => Object.fromEntries(plainFlags('instagram', health, numbers, null).map((f) => [f.id, f]));

describe('recommendations', () => {
  it('counts only people who don’t follow the account', () => {
    expect(newPeopleReached(reach(31, [['NON_FOLLOWER', 27], ['FOLLOWER', 4]]))).toBe(27);
    expect(newPeopleReached(reach(4, [['FOLLOWER', 4]]))).toBe(0);
    expect(newPeopleReached(reach(0))).toBe(0);
    expect(newPeopleReached(reach(12))).toBeNull();
    expect(newPeopleReached({ data: [] })).toBeNull();
  });
  it('is red only when a post had time to reach new people and didn’t', () => {
    const status = (numbers) => flags(numbers).recommendations.status;
    expect(status({ new_people: 0, judged_post: true })).toBe('attention');
    expect(status({ new_people: 0, judged_post: false })).toBe('unchecked');
    expect(status({ new_people: 3, judged_post: false })).toBe('clear');
    expect(status({ new_people: null, judged_post: true })).toBe('unchecked');
  });
});

describe('reach slowdown', () => {
  it('is a problem only when the account posted', () => {
    const state = (week, before, last) => reachTrend({ reach_week: week, reach_week_before: before, last_post_at: last }, now)?.state;
    expect(reachTrend({ reach_week: 550, reach_week_before: 1000, last_post_at: ago(1) }, now)).toEqual({ week: 550, before: 1000, change: -45, state: 'slow' });
    expect(state(303, 1119, ago(9))).toBe('expected');
    expect(state(710, 1000, ago(1))).toBe('steady');
    expect(state(2000, 1000, ago(1))).toBe('steady');
    expect(state(100, 1000, null)).toBe('steady');
    expect(state(2, 99, ago(1))).toBeUndefined(); // too few people to judge
    expect(state(null, 1000, ago(1))).toBeUndefined();
    expect(reachTrend(undefined, now)).toBeNull();
  });
});

describe('removed content', () => {
  it('is red when there are fewer posts than on an earlier day', () => {
    expect(flags({ posts: 73, posts_before: 75 }).removed_content).toMatchObject({ status: 'attention', problems: [{ title: '2 posts fewer than at the last check' }] });
    for (const n of [{ posts: 75, posts_before: 75 }, { posts: 76, posts_before: 75 }, { posts: 75, posts_before: null }, { posts: null, posts_before: 75 }]) {
      expect(flags(n).removed_content.status).toBe('clear');
    }
  });
  it('names a missing post once', () => {
    const health = instagramHealth({ now, events: [{ source: 'missing_media', event_type: 'post_missing', status: 'open', event_time: new Date(now), details: {} }] });
    expect(flags({ posts: 74, posts_before: 75 }, health).removed_content.problems).toHaveLength(1);
  });
});

describe('reading an account', () => {
  const answers = (over = {}) => async (_a, path, params) => {
    const key = path === 'me' ? 'profile' : path.endsWith('content_publishing_limit') ? 'quota' : path === 'me/media' ? 'media' : params.breakdown ? 'week' : params.until < now / 1000 - 86400 ? 'weekBefore' : 'twoDays';
    return over[key] ?? { data: {
      profile: { followers_count: 45, media_count: 75 }, quota: { data: [{ quota_usage: 2, config: { quota_total: 50 } }] },
      media: { data: [{ id: 'pinned', timestamp: ago(40), like_count: 9, comments_count: 1 }, { id: 'new', timestamp: ago(3), permalink: 'https://ig/p/new', like_count: 5 }] },
      twoDays: { data: [{ name: 'reach', total_value: { value: 50 } }, { name: 'views', total_value: { value: 80 } }] }, weekBefore: reach(400), week: reach(295, [['NON_FOLLOWER', 290], ['FOLLOWER', 6]]),
    }[key] };
  };
  it('collects the numbers and finds the newest post behind a pinned one', async () => {
    const { numbers } = await readInstagram({ id: 3, page_id: 'p' }, { get: answers(), now });
    expect(numbers).toMatchObject({ followers: 45, posts: 75, reach: 50, views: 80, engaged: null, new_people: 290, reach_week: 295, reach_week_before: 400, quota_used: 2, quota_total: 50, last_post_at: ago(3), last_post_link: 'https://ig/p/new', judged_post: true, recent_likes: 14, recent_comments: 1 });
  });
  it('fails only when the profile can’t be read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await readInstagram({ page_id: 'p' }, { get: answers({ profile: { error: { code: 190, message: 'x' } } }), now })).toEqual({ error: { code: 190, message: 'x' } });
    const { numbers } = await readInstagram({ page_id: 'p' }, { get: answers({ week: { error: { code: 1 } }, media: { error: { code: 1 } } }), now });
    expect(numbers).toMatchObject({ followers: 45, new_people: null });
    expect(plainNumbers('instagram', numbers).last_post_at).toBeNull();
    warn.mockRestore();
    expect([190, 4, 502].map((code) => errorKind({ code }))).toEqual(['connection', 'temporary', 'temporary']);
  });
  it('reads a Page and refreshes its status', async () => {
    const saved = [];
    const get = async (path) => ({ data: path.endsWith('page_status') ? { data: [{ status: 'ok' }] } : path.endsWith('published_posts')
      ? { data: [{ created_time: ago(1), permalink_url: 'https://fb/1', reactions: { summary: { total_count: 4 } }, comments: { summary: { total_count: 2 } } }] } : { followers_count: 310 } });
    const { numbers } = await readFacebook({ query: async (sql) => { saved.push(sql); return { rowCount: 0 }; } }, { page_id: 'F' }, { get, now });
    expect(numbers).toMatchObject({ followers: 310, last_post_at: ago(1), recent_likes: 4, recent_comments: 2 });
    expect(saved[0]).toContain('page_integrity_status');
    expect(plainNumbers('facebook', numbers)).not.toHaveProperty('reach');
  });
  it('mentions a used-up limit and a long silence without calling them problems', () => {
    expect(plainNotes({ quota_used: 50, quota_total: 50, last_post_at: ago(45) }, now)).toHaveLength(2);
    expect(plainNotes({ quota_used: 1, quota_total: 50, last_post_at: ago(3) }, now)).toEqual([]);
  });
});

describe('checking an account', () => {
  const setup = () => {
    let row = null;
    const pool = { query: async (sql, p) => {
      if (sql.startsWith('SELECT * FROM instagram_accounts')) return { rows: p[1] === '3' ? [{ id: '3', user_id: '1', page_id: 'p', ig_user_id: 'i', page_name: 'k' }] : [] };
      if (sql.startsWith('INSERT INTO account_daily_checks')) { row = { checked_at: p[3], numbers: JSON.parse(p[8]), error: p[9], flags: p.slice(4, 7) }; return { rowCount: 1 }; }
      if (sql.startsWith('SELECT checked_at')) return { rows: row ? [row] : [] };
      return { rows: [] };
    } };
    return { pool, saved: () => row };
  };
  const good = { numbers: { followers: 45, posts: 75, new_people: 9 } };
  it('saves the result, then reuses it for 10 minutes', async () => {
    const { pool, saved } = setup();
    const read = vi.fn(async () => good);
    const run = (t) => checkAccount(pool, userScope(1), 'instagram', '3', { read, now: t });
    const both = await Promise.all([run(now), run(now)]);
    expect(read).toHaveBeenCalledTimes(1); // two people clicking together share one check
    expect(both[0]).toMatchObject({ fresh: true, account: { status: 'clear', followers: 45 } });
    expect(saved().flags).toEqual(['clear', 'clear', 'clear']);
    expect((await run(now + 9 * 60000)).fresh).toBe(false);
    expect((await run(now + 11 * 60000)).fresh).toBe(true);
    expect(await checkAccount(pool, userScope(1), 'instagram', '9', { read, now })).toBeNull();
    expect(await checkAccount(pool, userScope(1), 'users', '3', { read, now })).toBeNull();
  });
  it('keeps the last numbers after a failure and may be repeated at once', async () => {
    const { pool, saved } = setup();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await checkAccount(pool, userScope(1), 'instagram', '3', { read: async () => good, now });
    const failed = await checkAccount(pool, userScope(1), 'instagram', '3', { read: async () => ({ error: { code: 190, message: 'SECRET' } }), now: now + 3600000 });
    expect(failed.account).toMatchObject({ status: 'unchecked', followers: 45 });
    expect(JSON.stringify(failed) + JSON.stringify(saved())).not.toContain('SECRET');
    expect((await checkAccount(pool, userScope(1), 'instagram', '3', { read: async () => good, now: now + 3601000 })).account.status).toBe('clear');
    warn.mockRestore();
  });
});
