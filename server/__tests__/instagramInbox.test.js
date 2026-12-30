import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInstagramInboxRouter } from '../routes/instagramInbox.js';
import { listChats, listComments, readChat, replaceComment } from '../services/instagramInbox.js';

const ok = (data) => ({ data });
const me = { user_id: '100', username: 'studio' };
let n = 0;
const account = () => ({ id: '2', page_id: '100', access_token: `t${++n}` });
const them = { id: '7', username: 'priya' };
const chat = (id, messages) => ({ id, updated_time: '2026-12-30T10:00:00+0000', participants: { data: [{ id: '100', username: 'studio' }, them] }, messages: { data: messages } });

describe('chats', () => {
  it('reads each chat on its own when one of them breaks the list', async () => {
    const igGet = vi.fn(async (_a, path, params) => {
      if (path === 'me/conversations') return params.fields ? { error: { code: 1, message: 'unknown' } } : ok({ data: [{ id: 'a' }, { id: 'b' }] });
      return path === 'a' ? ok(chat('a', [{ id: 'm', from: them, message: 'hi' }])) : { error: { code: 1 } };
    });
    const r = await listChats(account(), { igGet, checkToken: async () => ok(me) });
    expect(r.data.unreadable).toBe(1);
    expect(r.data.chats).toEqual([expect.objectContaining({ id: 'a', person: them, last: expect.objectContaining({ text: 'hi', mine: false }) })]);
  });

  it('puts messages oldest first and allows a reply for 24 hours after their last one', async () => {
    const igGet = async () => ok(chat('a', [
      { id: '3', created_time: '2026-12-30T12:00:00+0000', from: { id: '100' }, message: 'sure' },
      { id: '2', created_time: '2026-12-30T10:00:00+0000', from: them, message: 'price?' },
    ]));
    const { data } = await readChat(account(), 'a', { igGet, checkToken: async () => ok(me) });
    expect(data.messages.map((m) => [m.id, m.mine])).toEqual([['2', false], ['3', true]]);
    expect(data.reply_until).toBe('2026-12-31T10:00:00.000Z');
  });
});

describe('comments', () => {
  it('puts replies under their comment and knows which are ours', async () => {
    const igGet = async () => ok({ data: [{ id: '2', text: 'thanks', username: 'studio', parent_id: '1' }, { id: '1', text: 'nice', from: them, username: 'priya', hidden: true }] });
    const [c, ...rest] = (await listComments(account(), '9', { igGet, checkToken: async () => ok(me) })).data.comments;
    expect(c).toMatchObject({ mine: false, hidden: true, username: 'priya' });
    expect(rest).toEqual([]);
    expect(c.replies[0]).toMatchObject({ mine: true, parent_id: '1' });
  });

  const fakes = (old, over = {}) => ({
    igGet: async () => ok(old), checkToken: async () => ok(me), createComment: vi.fn(async () => ok({ id: '50' })), replyToComment: vi.fn(async () => ok({ id: '51' })),
    deleteComment: vi.fn(async () => ok({ success: true })), ...over,
  });

  it('edits by posting the new text in the same place, then deleting the old comment', async () => {
    const top = fakes({ id: '1', from: { id: '100' }, media: { id: '9' } });
    expect((await replaceComment(account(), '1', 'new', top)).data).toEqual({ id: '50', old_deleted: true, delete_error: null });
    expect(top.createComment.mock.calls[0].slice(1)).toEqual(['9', 'new']);
    const reply = fakes({ id: '2', username: 'studio', parent_id: '1', media: { id: '9' } });
    await replaceComment(account(), '2', 'new', reply);
    expect(reply.replyToComment.mock.calls[0].slice(1)).toEqual(['1', 'new']);
  });

  it('never edits someone else’s comment, and keeps the old one when the new one fails', async () => {
    const other = fakes({ id: '1', from: them, media: { id: '9' } });
    expect((await replaceComment(account(), '1', 'x', other)).error.code).toBe(403);
    expect(other.createComment).not.toHaveBeenCalled();
    const broken = fakes({ id: '1', from: { id: '100' }, media: { id: '9' } }, { createComment: async () => ({ error: { code: 4, message: 'limit' } }) });
    expect((await replaceComment(account(), '1', 'x', broken)).error.message).toBe('limit');
    expect(broken.deleteComment).not.toHaveBeenCalled();
  });
});

describe('inbox routes', () => {
  let server;
  let base;
  const api = {};
  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api', createInstagramInboxRouter((req, _res, next) => { req.user = { userId: 1 }; next(); }, { loadAccounts: async () => [{ id: 2 }], isReady: () => true, api }));
    server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
    base = `http://127.0.0.1:${server.address().port}/api/instagram-inbox`;
  });
  afterAll(() => server.close());
  beforeEach(() => { for (const k of ['sendDirectMessage', 'deleteComment', 'setCommentHidden', 'replaceComment']) api[k] = vi.fn(async () => ok({ success: true })); });
  const send = (method, path, body) => fetch(`${base}${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });

  it('refuses an account that is not the user’s own', async () => {
    expect((await send('POST', '/3/messages', { to: '7', text: 'hi' })).status).toBe(404);
    expect((await send('DELETE', '/3/comments/1')).status).toBe(404);
    expect(api.sendDirectMessage).not.toHaveBeenCalled();
  });

  it('sends a message, and refuses empty or too long ones', async () => {
    expect((await send('POST', '/2/messages', { to: '7', text: ' hi ' })).status).toBe(201);
    expect(api.sendDirectMessage.mock.calls[0].slice(1)).toEqual(['7', 'hi']);
    expect((await send('POST', '/2/messages', { to: '7', text: '  ' })).status).toBe(400);
    expect((await send('POST', '/2/messages', { to: '7', text: 'é'.repeat(501) })).status).toBe(400);
    expect((await send('POST', '/2/messages', { to: 'me/x', text: 'hi' })).status).toBe(400);
  });

  it('hides, edits and deletes, and passes Instagram’s error on without signing the user out', async () => {
    await send('PATCH', '/2/comments/5', { hidden: true });
    expect(api.setCommentHidden.mock.calls[0].slice(1)).toEqual(['5', true]);
    await send('PATCH', '/2/comments/5', { text: 'new' });
    expect(api.replaceComment.mock.calls[0].slice(1)).toEqual(['5', 'new']);
    api.deleteComment = async () => ({ error: { code: 190, message: 'expired' } });
    const res = await send('DELETE', '/2/comments/5');
    expect([res.status, (await res.json()).error_details.message]).toEqual([502, 'expired']);
  });
});
