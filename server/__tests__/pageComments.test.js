import { describe, expect, it, vi } from 'vitest';
import { extractCommentEvents, savePageComments } from '../services/pageComments.js';
import { fillFacebookLinks } from '../services/publishRunner.js';

const payload = (value, time = 1767090000) => ({ object: 'page', entry: [{ id: '55', time, changes: [{ field: 'feed', value }] }] });
const comment = { item: 'comment', verb: 'add', comment_id: '9_1', post_id: '55_9', parent_id: '55_9', message: 'hello', from: { id: '3', name: 'Priya' } };

describe('Page comment events', () => {
  it('reads a new comment and skips everything else', () => {
    expect(extractCommentEvents(payload(comment))).toEqual([expect.objectContaining({ pageId: '55', action: 'added', isReply: false, byPage: false, fromName: 'Priya', message: 'hello' })]);
    expect(extractCommentEvents(payload({ ...comment, parent_id: '9_0', from: { id: '55' } }))[0]).toMatchObject({ isReply: true, byPage: true });
    expect(extractCommentEvents(payload({ ...comment, item: 'reaction' }))).toEqual([]);
    expect(extractCommentEvents({ object: 'instagram', entry: [] })).toEqual([]);
  });

  it('gives a retry the same key and a later edit another one', () => {
    const key = (v, t) => extractCommentEvents(payload(v, t))[0].key;
    expect(key(comment)).toBe(key(comment));
    expect(key({ ...comment, verb: 'edited' }, 1)).not.toBe(key({ ...comment, verb: 'edited' }, 2));
  });

  it('forgets the text of a deleted comment', async () => {
    const pool = { query: vi.fn(async () => ({ rowCount: 1 })) };
    await savePageComments(payload(comment), pool);
    expect(pool.query).toHaveBeenCalledTimes(1);
    await savePageComments(payload({ ...comment, verb: 'remove' }), pool);
    expect(pool.query.mock.calls.at(-1)).toEqual([expect.stringContaining('SET message = NULL'), ['9_1', '55']]);
  });
});

describe('fillFacebookLinks', () => {
  it('fills a scheduled post’s link once its time has passed', async () => {
    const target = (id, schedule_at, permalink = null) => ({ id, platform: 'facebook', status: 'done', external_id: `v${id}`, schedule_at, permalink });
    const targets = [target(1, '2026-01-01'), target(2, '2026-03-01'), target(3, null, 'https://x')];
    const db = { query: vi.fn(async () => ({})) };
    await fillFacebookLinks(targets, 1, { db, load: async () => ({ page: {} }), get: async () => ({ data: { permalink_url: '/reel/1/' } }), now: Date.parse('2026-02-01') });
    expect(targets.map((t) => t.permalink)).toEqual(['https://www.facebook.com/reel/1/', null, 'https://x']);
    expect(db.query).toHaveBeenCalledTimes(1);
  });
});
