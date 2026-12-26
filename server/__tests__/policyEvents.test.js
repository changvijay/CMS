import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { extractPolicyEvents, findIgUserId, policyStatus, processPolicyPayload } from '../services/policyEvents.js';
import { PAGE_WEBHOOK_FIELDS, subscribePageWebhooks } from '../services/facebookApi.js';

const T = 1766716000000;
const item = (action, { id = 'PAGE', time = T, reason } = {}) => ({ recipient: { id }, timestamp: time, policy_enforcement: { action, ...(reason ? { reason } : {}) } });
const page = (...messaging) => ({ object: 'page', entry: [{ id: 'PAGE', time: T, messaging }] });

/** Stands in for pg's pool, with the unique key of account_policy_events. */
function fakePool({ accounts = [], pages = [] } = {}) {
  const saved = [];
  return {
    saved,
    query: async (sql, p) => {
      if (sql.includes('FROM instagram_accounts')) return { rows: accounts.filter((a) => a.ig_user_id === p[0] || a.page_id === p[0]).map((a) => ({ ig_user_id: a.ig_user_id ?? a.page_id })) };
      if (sql.includes('FROM facebook_pages')) return { rows: pages.filter((x) => x.page_id === p[0] && x.ig_user_id) };
      if (sql.includes('INSERT INTO account_policy_events')) {
        const key = [p[0], p[4], p[2]].join('|');
        if (saved.some((s) => s.key === key)) return { rows: [] };
        saved.push({ key, source_id: p[0], ig_user_id: p[1], action: p[2], reason: p[3], event_time: p[4] });
        return { rows: [{ id: saved.length }] };
      }
      throw new Error(`unexpected query: ${sql}`);
    },
  };
}

describe('extractPolicyEvents', () => {
  it('reads every action, with or without a reason', () => {
    const events = extractPolicyEvents(page(item('warning', { reason: 'Spam' }), item('block'), item('unblock')));
    expect(events.map((e) => [e.action, e.reason])).toEqual([['warning', 'Spam'], ['block', null], ['unblock', null]]);
    expect(events[0].eventTime.getTime()).toBe(T);
  });

  it('reads several entries and keeps unknown actions', () => {
    const payload = { object: 'page', entry: [{ id: 'A', messaging: [item('block', { id: 'A' })] }, { id: 'B', messaging: [item('limit', { id: 'B' })] }] };
    expect(extractPolicyEvents(payload).map((e) => [e.sourceId, e.action])).toEqual([['A', 'block'], ['B', 'limit']]);
  });

  it('ignores other events, other objects and malformed payloads', () => {
    expect(extractPolicyEvents(page({ sender: { id: '1' }, message: { text: 'hi' } }, null))).toEqual([]);
    expect(extractPolicyEvents({ ...page(item('block')), object: 'instagram' })).toEqual([]);
    expect(extractPolicyEvents({ object: 'page', entry: [null, { id: 'A', changes: [] }] })).toEqual([]);
    expect(extractPolicyEvents(null)).toEqual([]);
  });

  it('reads the dashboard Test button format, with a timestamp in seconds as text', () => {
    const value = { recipient: { id: '23245' }, timestamp: '1527459824', policy_enforcement: { action: 'warning', reason: 'Warning reason message' } };
    const payload = { object: 'page', entry: [{ id: '0', time: 1527459824, changes: [{ field: 'messaging_policy_enforcement', value }, { field: 'feed', value: {} }] }] };
    expect(extractPolicyEvents(payload)).toEqual([{ sourceId: '23245', action: 'warning', reason: 'Warning reason message', eventTime: new Date(1527459824000), raw: value }]);
  });

  it('falls back to the entry time, in seconds or milliseconds', () => {
    const payload = { object: 'page', entry: [{ id: 'A', time: T / 1000, messaging: [{ policy_enforcement: { action: 'block' } }] }] };
    expect(extractPolicyEvents(payload)[0]).toMatchObject({ sourceId: 'A', eventTime: new Date(T) });
  });
});

describe('matching and saving', () => {
  it('matches instagram_accounts directly, or through the linked Facebook Page', async () => {
    const pool = fakePool({ accounts: [{ ig_user_id: '1784', page_id: '392' }], pages: [{ page_id: 'PAGE', ig_user_id: '1784' }] });
    expect(await findIgUserId(pool, '1784')).toBe('1784');
    expect(await findIgUserId(pool, '392')).toBe('1784');
    expect(await findIgUserId(pool, 'PAGE')).toBe('1784');
    expect(await findIgUserId(pool, 'OTHER')).toBeNull();
  });

  it('saves an event once, however often Meta sends it', async () => {
    const pool = fakePool({ pages: [{ page_id: 'PAGE', ig_user_id: '1784' }] });
    expect(await processPolicyPayload(page(item('block')), { pool })).toEqual([{ action: 'block', saved: true, matched: true }]);
    expect(await processPolicyPayload(page(item('block')), { pool })).toEqual([{ action: 'block', saved: false, matched: true }]);
    expect(pool.saved).toHaveLength(1);
  });

  it('keeps events of an unknown Page, unmatched', async () => {
    const pool = fakePool();
    await processPolicyPayload(page(item('block')), { pool });
    expect(pool.saved[0]).toMatchObject({ source_id: 'PAGE', ig_user_id: null });
  });

  it('lets a database failure through, so the route answers 500', async () => {
    await expect(processPolicyPayload(page(item('block')), { pool: { query: async () => { throw new Error('db down'); } } })).rejects.toThrow('db down');
  });
});

describe('policyStatus', () => {
  const e = (action, minute, reason = null) => ({ action, reason, event_time: new Date(T + minute * 60000) });
  it('follows event time, whatever order events arrive in', () => {
    expect(policyStatus([]).status).toBe('ok');
    expect(policyStatus([e('block', 1, 'Spam')])).toMatchObject({ status: 'blocked', reason: 'Spam' });
    expect(policyStatus([e('unblock', 2), e('block', 1)]).status).toBe('ok');
    expect(policyStatus([e('block', 3), e('unblock', 2)]).status).toBe('blocked');
  });

  it('shows a warning until a later unblock, and never lets it hide a block', () => {
    expect(policyStatus([e('warning', 1)]).status).toBe('warning');
    expect(policyStatus([e('warning', 1), e('unblock', 2)]).status).toBe('ok');
    expect(policyStatus([e('warning', 5), e('block', 1)]).status).toBe('blocked');
  });
});

describe('subscribePageWebhooks', () => {
  const target = { page_id: 'PAGE', access_token: 'token' };
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
  let fields;
  let posts;

  function fakeGraph({ tokenApp = 'APP', getError = false, postError = false, refuse = null, drop = [] } = {}) {
    vi.stubGlobal('fetch', async (url, init) => {
      if (String(url).includes('debug_token')) return json({ data: { app_id: tokenApp } });
      if (init?.method === 'POST') {
        posts.push(new URLSearchParams(init.body).get('subscribed_fields'));
        if (refuse && posts.at(-1).split(',').includes(refuse)) return json({ error: { code: 200, message: `no ${refuse}` } }, 403);
        if (postError) return json({ error: { code: 200, message: 'needs pages_messaging' } }, 403);
        fields = posts.at(-1).split(',').filter((f) => !drop.includes(f));
        return json({ success: true });
      }
      if (getError) return json({ error: { code: 190, message: 'expired' } }, 400);
      return json({ data: [{ id: 'OTHER', subscribed_fields: ['feed'] }, ...(fields.length ? [{ id: 'APP', subscribed_fields: fields }] : [])] });
    });
  }

  beforeEach(() => { vi.stubEnv('FACEBOOK_APP_ID', 'APP'); fields = []; posts = []; });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it('keeps the fields this app already had', async () => {
    fields = ['feed', 'messages'];
    fakeGraph();
    expect((await subscribePageWebhooks(target)).data.subscribed_fields).toEqual(['feed', 'messages', 'messaging_policy_enforcement', 'business_integrity']);
    expect(posts).toEqual(['feed,messages,messaging_policy_enforcement,business_integrity']);
  });

  it('sends nothing when already subscribed', async () => {
    fields = [...PAGE_WEBHOOK_FIELDS];
    fakeGraph();
    expect((await subscribePageWebhooks(target)).error).toBeUndefined();
    expect(posts).toEqual([]);
  });

  it('never subscribes when the current fields cannot be read, or the token is from another app', async () => {
    fakeGraph({ getError: true });
    expect((await subscribePageWebhooks(target)).error.code).toBe(190);
    fakeGraph({ tokenApp: 'ELSE' });
    expect((await subscribePageWebhooks(target)).error.code).toBe(409);
    expect(posts).toEqual([]);
  });

  it('reports a refused or incomplete subscription', async () => {
    fakeGraph({ postError: true });
    expect((await subscribePageWebhooks(target)).error.message).toContain('pages_messaging');
    fakeGraph({ drop: PAGE_WEBHOOK_FIELDS });
    expect((await subscribePageWebhooks(target)).error.code).toBe(502);
  });

  it('turns on the other fields when Meta refuses one, and says which', async () => {
    fields = ['messages'];
    fakeGraph({ refuse: 'business_integrity' });
    const { data } = await subscribePageWebhooks(target);
    expect(data.subscribed_fields).toEqual(['messages', 'messaging_policy_enforcement', 'feed']);
    expect(data.missing).toEqual([{ field: 'business_integrity', error: 'no business_integrity' }]);
  });
});
