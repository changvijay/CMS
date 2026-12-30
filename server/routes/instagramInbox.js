import express from 'express';
import { getInstagramAccountsByUserId, isDbReady } from '../db.js';
import { COMMENT_MAX_CHARS, DM_MAX_BYTES, listChats, listComments, readChat, replaceComment } from '../services/instagramInbox.js';
import { createComment, deleteComment, replyToComment, sendDirectMessage, setCommentHidden } from '../services/instagramMessaging.js';

const services = { listChats, readChat, listComments, replaceComment, createComment, deleteComment, replyToComment, sendDirectMessage, setCommentHidden };
const NUMERIC = /^\d{1,40}$/;
const CHAT_ID = /^[\w=-]{1,400}$/;

/**
 * Instagram messages and comments, by hand (instagram_business_manage_messages, instagram_business_manage_comments).
 * Every call names one of the signed-in user's own accounts and uses only that account's token.
 */
export function createInstagramInboxRouter(authenticateToken, { loadAccounts = getInstagramAccountsByUserId, isReady = isDbReady, api = services } = {}) {
  const router = express.Router();

  const reply = (res, result, status = 200) => {
    if (!result.error) return res.status(status).json(result.data);
    const { code, message, reason } = result.error;
    // 401 would sign the user out of CMS, and Instagram's own codes (190, 10...) are not HTTP codes.
    return res.status(code >= 400 && code < 600 && code !== 401 ? code : 502).json({ error_details: { code: code ?? 500, message: message ?? 'Unknown error', reason } });
  };

  const route = (method, path, handler) => router[method](`/instagram-inbox/:accountId${path}`, authenticateToken, async (req, res) => {
    if (!isReady()) return res.status(503).json({ error: 'Database is not connected.' });
    res.setHeader('Cache-Control', 'no-store'); // private conversations
    try {
      const account = (await loadAccounts(req.user.userId)).find((a) => String(a.id) === req.params.accountId);
      if (!account) return res.status(404).json({ error: 'Choose one of your connected Instagram accounts.' });
      return await handler(req, res, account);
    } catch (err) {
      console.error('Instagram inbox error:', err.message);
      return res.status(500).json({ error: 'Something went wrong. Please try again.' });
    }
  });

  /** The text to send, or null after answering 400. */
  const textOf = (req, res, tooLong) => {
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    const problem = !text ? 'Write something first.' : tooLong(text);
    if (problem) res.status(400).json({ error: problem });
    return problem ? null : text;
  };
  const commentText = (req, res) => textOf(req, res, (t) => ([...t].length > COMMENT_MAX_CHARS ? `A comment can be up to ${COMMENT_MAX_CHARS} characters.` : null));
  const valid = (res, id, pattern = NUMERIC) => pattern.test(id) || (res.status(400).json({ error: 'That id is not valid.' }), false);

  route('get', '/chats', async (req, res, account) => reply(res, await api.listChats(account)));

  route('get', '/chats/:chatId', async (req, res, account) => {
    if (valid(res, req.params.chatId, CHAT_ID)) reply(res, await api.readChat(account, req.params.chatId));
  });

  route('post', '/messages', async (req, res, account) => {
    const to = String(req.body?.to ?? '');
    if (!valid(res, to)) return;
    const text = textOf(req, res, (t) => (Buffer.byteLength(t) > DM_MAX_BYTES ? 'This message is too long for Instagram (1000 bytes at most).' : null));
    if (text) reply(res, await api.sendDirectMessage(account, to, text), 201);
  });

  route('get', '/media/:mediaId/comments', async (req, res, account) => {
    if (valid(res, req.params.mediaId)) reply(res, await api.listComments(account, req.params.mediaId));
  });

  route('post', '/media/:mediaId/comments', async (req, res, account) => {
    if (!valid(res, req.params.mediaId)) return;
    const text = commentText(req, res);
    if (text) reply(res, await api.createComment(account, req.params.mediaId, text), 201);
  });

  route('post', '/comments/:commentId/replies', async (req, res, account) => {
    if (!valid(res, req.params.commentId)) return;
    const text = commentText(req, res);
    if (text) reply(res, await api.replyToComment(account, req.params.commentId, text), 201);
  });

  // { text } replaces one of our own comments; { hidden } hides or shows someone else's.
  route('patch', '/comments/:commentId', async (req, res, account) => {
    if (!valid(res, req.params.commentId)) return;
    if (typeof req.body?.hidden === 'boolean') return reply(res, await api.setCommentHidden(account, req.params.commentId, req.body.hidden));
    const text = commentText(req, res);
    if (text) reply(res, await api.replaceComment(account, req.params.commentId, text));
  });

  route('delete', '/comments/:commentId', async (req, res, account) => {
    if (valid(res, req.params.commentId)) reply(res, await api.deleteComment(account, req.params.commentId));
  });

  return router;
}
