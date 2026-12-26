import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { extractFeedEvents, extractIntegrityEvents } from '../services/healthEvents.js';
import { copyrightMatch, isGone, publishRefusal } from '../services/instagramHealth.js';
import { instagramHealth, pageHealth } from '../services/accountHealth.js';
import { parseSignedRequest } from '../services/metaDeletion.js';
import { publishInstagram } from '../services/publishers/instagram.js';

const T = 1760977876; // seconds, as Meta sends them here
const page = (entry) => ({ object: 'page', entry: [{ id: 'PAGE', time: T * 1000, ...entry }] });
const item = {
  timestamp: T, status: 'restricted',
  violations: [{ type: 'SPAM', description: 'Too much', url: 'https://policy' }],
  restrictions: [{ feature: 'page_messaging_api', status: 'RESTRICTED', description: '1 day', applied_time: T, expiration_time: T + 86400 }],
};

describe('extractIntegrityEvents', () => {
  it('reads the same event from messaging[], changes[] and beside messaging', () => {
    const forms = [page({ messaging: [item] }), page({ changes: [{ field: 'business_integrity', value: item }] }), page({ messaging: [], ...item })];
    for (const payload of forms) {
      const events = extractIntegrityEvents(payload);
      expect(events.map((e) => [e.type, e.status, e.time.getTime()])).toEqual([['violation', 'open', T * 1000], ['restriction', 'open', T * 1000]]);
      expect(events[1].details.expiration_time.getTime()).toBe((T + 86400) * 1000);
    }
  });

  it('accepts `link`, lifted restrictions, appeals and a bare status', () => {
    const types = (i) => extractIntegrityEvents(page({ messaging: [{ timestamp: T, ...i }] })).map((e) => [e.type, e.status]);
    expect(extractIntegrityEvents(page({ messaging: [{ violations: [{ type: 'NUDITY', link: 'https://l' }] }] }))[0].details.url).toBe('https://l');
    expect(types({ status: 'ok', restrictions: [{ feature: 'page_publish', status: 'UNRESTRICTED' }] })).toEqual([['restriction_lifted', 'info']]);
    expect(types({ action_events: [{ type: 'FILE_APPEAL', status: 'OPEN' }] })).toEqual([['action', 'info']]);
    expect(types({ status: 'warning' })).toEqual([['status', 'info']]);
  });

  it('ignores chats, policy events and malformed entries', () => {
    expect(extractIntegrityEvents(page({ messaging: [{ message: { text: 'hi' } }, { policy_enforcement: { action: 'block' } }, null] }))).toEqual([]);
    expect(extractIntegrityEvents({ object: 'page', entry: [null, {}] })).toEqual([]);
    expect(extractIntegrityEvents({ object: 'instagram', entry: [{ id: '1', messaging: [item] }] })).toEqual([]);
  });
});

describe('extractFeedEvents', () => {
  const feed = (value) => extractFeedEvents(page({ changes: [{ field: 'feed', value }] }));
  it('keeps removed, hidden and blocked content, without names', () => {
    const [e] = feed({ item: 'post', verb: 'remove', post_id: 'P1', from: { id: '9', name: 'Asha' } });
    expect(e).toMatchObject({ type: 'content_removed', status: 'open', contentId: 'P1', details: { visitor_post: true } });
    expect(JSON.stringify(e)).not.toContain('Asha');
    expect(feed({ item: 'video', verb: 'block', video_id: 'V1', video_flag_reason: 1 })[0].message).toContain('belongs to someone else');
    expect(feed({ item: 'post', verb: 'unhide', post_id: 'P1' })[0]).toMatchObject({ status: 'info', undoes: ['content_hidden'] });
  });
  it('skips everyday activity', () => {
    expect(feed({ item: 'comment', verb: 'remove', comment_id: 'C', post_id: 'P' })).toEqual([]);
    expect(feed({ item: 'reaction', verb: 'add', post_id: 'P' })).toEqual([]);
    expect(feed({ item: 'post', verb: 'add', post_id: 'P' })).toEqual([]);
  });
});

describe('Instagram signals', () => {
  it('only "does not exist" means a post is gone', () => {
    expect(isGone({ code: 100, subcode: 33 })).toBe(true);
    for (const e of [{ code: 190 }, { code: 4 }, { code: 502 }, { code: 100 }, null]) expect(isGone(e)).toBe(false);
  });
  it('recognises restriction and spam refusals', () => {
    expect(publishRefusal({ code: 25, subcode: 2207050 }).type).toBe('account_restricted');
    expect(publishRefusal({ code: 4, subcode: 2207051 }).type).toBe('spam_suspected');
    expect(publishRefusal({ code: 422, message: 'Instagram could not process the media: Error 2207051' }).type).toBe('spam_suspected');
    expect(publishRefusal({ code: 4, message: 'rate limit' })).toBeNull();
  });
  it('reads both shapes of the copyright answer', () => {
    expect(copyrightMatch({ status: 'completed', matches_found: true })).toEqual({ matched: true, matches: [] });
    expect(copyrightMatch({ status: { status: 'completed', matches_found: false } })).toMatchObject({ matched: false });
    expect(copyrightMatch({ status: { status: 'in_progress' } })).toBeNull();
    expect(copyrightMatch(undefined)).toBeNull();
  });

  const publish = (copyright) => publishInstagram({ postType: 'reel', fields: { media: [{ url: 'https://cdn/x.mp4', kind: 'video' }] } }, { account: { page_id: '1', access_token: 't' } }, () => {}, {
    call: async (method, url, _t, params) => {
      if (params?.fields === 'copyright_check_status') return copyright;
      if (params?.fields === 'status_code,status') return { data: { status_code: 'FINISHED' } };
      return { data: { id: url.endsWith('media_publish') ? 'M1' : 'C1' } };
    },
  });
  it('publishes a video with a copyright match and reports it', async () => {
    expect(await publish({ data: { copyright_check_status: { status: 'completed', matches_found: true } } })).toMatchObject({ externalId: 'M1', copyright: { matched: true } });
  });
  it('publishes as usual when the copyright check is refused', async () => {
    const r = await publish({ error: { code: 100, message: 'nonexisting field' } });
    expect(r.externalId).toBe('M1');
    expect(r.copyright).toBeUndefined();
  });
});

describe('the five items', () => {
  const now = T * 1000;
  const ok = { status: 'ok' };
  const integrity = { status: 'restricted', violations: item.violations, restrictions: item.restrictions };
  const event = (source, event_type, extra = {}) => ({ source, event_type, status: 'open', event_time: new Date(now - 1000), details: {}, ...extra });

  it('shows Page restrictions and violations, and drops expired ones', () => {
    const { items } = pageHealth({ integrity, policy: ok, events: [], now });
    expect(items.features).toMatchObject({ status: 'issue', reasons: [{ type: 'page_messaging_api' }] });
    expect(items.content_and_messages.reasons.map((r) => r.type)).toEqual(['SPAM', 'page_messaging_api']);
    expect([items.recommendations, items.under_18, items.monetization].map((i) => i.status)).toEqual(Array(3).fill('not_available'));
    expect(pageHealth({ integrity, policy: ok, events: [], now: now + 2 * 86400000 }).items.features.status).toBe('ok');
  });
  it('is unknown, not ok, when the status was never read; events still count', () => {
    expect(pageHealth({ integrity: null, policy: ok, events: [], now }).items.features.status).toBe('unknown');
    expect(pageHealth({ integrity: { status: null }, policy: ok, events: [event('page_integrity', 'restriction')], now }).items.features.status).toBe('issue');
    expect(pageHealth({ integrity: { status: 'suspended' }, policy: ok, events: [], now }).items.features.status).toBe('issue');
  });
  it('never claims an Instagram account is fine', () => {
    expect(instagramHealth({ events: [], now }).items.features.status).toBe('unknown');
    const { items } = instagramHealth({ events: [event('missing_media', 'post_missing'), event('publish_error', 'account_restricted', { status: 'resolved' })], now });
    expect([items.content_and_messages.status, items.features.status]).toEqual(['issue', 'unknown']);
  });
});

describe('parseSignedRequest', () => {
  const make = (data, secret = 's') => {
    const payload = Buffer.from(JSON.stringify(data)).toString('base64url');
    return `${crypto.createHmac('sha256', secret).update(payload).digest('base64url')}.${payload}`;
  };
  const data = { algorithm: 'HMAC-SHA256', user_id: 218471 };
  it('accepts a request signed with any of our secrets', () => {
    expect(parseSignedRequest(make(data), ['other', 's']).user_id).toBe('218471');
  });
  it('refuses wrong signatures, algorithms and junk', () => {
    expect(parseSignedRequest(make(data, 'x'), ['s'])).toBeNull();
    expect(parseSignedRequest(make({ ...data, algorithm: 'none' }), ['s'])).toBeNull();
    expect(parseSignedRequest(make({ algorithm: 'HMAC-SHA256' }), ['s'])).toBeNull();
    for (const junk of [undefined, '', 'a', 'a.b', 'a.b.c', ['x']]) expect(parseSignedRequest(junk, ['s'])).toBeNull();
  });
});
