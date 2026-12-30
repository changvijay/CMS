import { igGet } from './instagramApi.js';
import { checkToken, createComment, deleteComment, replyToComment } from './instagramMessaging.js';

/**
 * Chats and comments of one Instagram account, read live from Instagram and never stored here.
 * `api` holds the Instagram calls, so tests can pass fakes. Everything returns { data } or { error }.
 */
export const DM_MAX_BYTES = 1000;
export const COMMENT_MAX_CHARS = 2200;
export const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;
const CHATS = 15;
/** Instagram gives details for the 20 newest messages of a chat only. */
const MESSAGES = 20;
const MESSAGE_FIELDS = 'id,created_time,from,message';
const COMMENT_FIELDS = 'id,text,timestamp,username,from,hidden,like_count,parent_id';

const defaultApi = { igGet, checkToken, createComment, deleteComment, replyToComment };
const list = (v) => (Array.isArray(v?.data) ? v.data : []);

// Which username is "us". It costs a call and hardly changes, so it is kept for ten minutes per token.
const names = new Map();
async function ownIdentity(account, api) {
  const hit = names.get(account.access_token);
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return { data: hit.me };
  const r = await api.checkToken(account);
  if (r.error) return r;
  const me = { id: String(r.data.user_id ?? ''), username: r.data.username ?? '' };
  if (names.size > 200) names.clear();
  names.set(account.access_token, { me, at: Date.now() });
  return { data: me };
}

const isMe = (who, me) => Boolean(who) && ((Boolean(me.id) && String(who.id) === me.id) || (Boolean(me.username) && who.username === me.username));

export function shapeMessage(m, me) {
  return { id: String(m.id), text: m.message || '', at: m.created_time ?? null, mine: isMe(m.from, me) };
}

export function shapeChat(c, me) {
  const other = list(c.participants).find((p) => !isMe(p, me)) ?? null;
  const last = list(c.messages)[0];
  return {
    id: String(c.id), updated_at: c.updated_time ?? null, person: other ? { id: String(other.id), username: other.username ?? null } : null,
    last: last ? shapeMessage(last, me) : null,
  };
}

/** The newest chats. One unreadable chat makes Instagram refuse the whole list, so then each chat is read on its own. */
export async function listChats(account, api = defaultApi) {
  const fields = `id,updated_time,participants,messages.limit(1){${MESSAGE_FIELDS}}`;
  const [me, all] = await Promise.all([ownIdentity(account, api), api.igGet(account, 'me/conversations', { platform: 'instagram', fields, limit: CHATS })]);
  if (me.error) return me;
  let rows = list(all.data);
  let unreadable = 0;
  if (all.error) {
    const ids = await api.igGet(account, 'me/conversations', { platform: 'instagram', limit: CHATS });
    if (ids.error) return ids;
    const each = await Promise.all(list(ids.data).map((c) => api.igGet(account, String(c.id), { fields })));
    rows = each.filter((r) => !r.error).map((r) => r.data);
    unreadable = each.length - rows.length;
    if (each.length && !rows.length) return { error: each[0].error };
  }
  return { data: { chats: rows.map((c) => shapeChat(c, me.data)).filter((c) => c.person), unreadable } };
}

/** The newest messages of a chat, oldest first, and until when Instagram lets us answer. */
export async function readChat(account, chatId, api = defaultApi) {
  const [me, r] = await Promise.all([
    ownIdentity(account, api),
    api.igGet(account, chatId, { fields: `id,updated_time,participants,messages.limit(${MESSAGES}){${MESSAGE_FIELDS}}` }),
  ]);
  if (me.error) return me;
  if (r.error) return r;
  const chat = shapeChat(r.data, me.data);
  const messages = list(r.data.messages).map((m) => shapeMessage(m, me.data)).sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const theirs = messages.filter((m) => !m.mine && m.at).at(-1);
  // No message of theirs among the newest 20: we can't tell, so Instagram decides when we send.
  const until = theirs ? new Date(theirs.at).getTime() + REPLY_WINDOW_MS : null;
  return { data: { id: chat.id, person: chat.person, messages, reply_until: until ? new Date(until).toISOString() : null } };
}

export function shapeComment(c, me) {
  const from = c.from ?? { username: c.username };
  return {
    id: String(c.id), text: c.text || '', at: c.timestamp ?? null, username: c.username ?? c.from?.username ?? null, hidden: Boolean(c.hidden),
    likes: c.like_count ?? 0, mine: Boolean(from.self_ig_scoped_id) || isMe({ id: from.id, username: from.username ?? c.username }, me),
    parent_id: c.parent_id ? String(c.parent_id) : null, replies: [],
  };
}

/** Replies under their comment, oldest first. A reply whose comment is not in the list stays on its own. */
export function groupReplies(comments) {
  const byId = new Map(comments.map((c) => [c.id, c]));
  const top = comments.filter((c) => !byId.has(c.parent_id));
  for (const c of comments) byId.get(c.parent_id)?.replies.push(c);
  for (const c of comments) c.replies.sort((a, b) => String(a.at).localeCompare(String(b.at)));
  return top;
}

/** The 50 newest comments on a post. Instagram sends one flat list: replies are in it too, with their `parent_id`. */
export async function listComments(account, mediaId, api = defaultApi) {
  const [me, r] = await Promise.all([
    ownIdentity(account, api),
    api.igGet(account, `${mediaId}/comments`, { fields: COMMENT_FIELDS, limit: 50 }),
  ]);
  if (me.error) return me;
  if (r.error) return r;
  return { data: { comments: groupReplies(list(r.data).map((c) => shapeComment(c, me.data))) } };
}

/**
 * Instagram can't change a comment's text. "Editing" posts the new text in the same place and then deletes the old comment.
 * The new one goes first: if it fails nothing is lost, and if the delete fails the caller is told that both are there.
 */
export async function replaceComment(account, commentId, text, api = defaultApi) {
  const [me, old] = await Promise.all([ownIdentity(account, api), api.igGet(account, commentId, { fields: 'id,from,username,parent_id,media' })]);
  if (me.error) return me;
  if (old.error) return old;
  if (!shapeComment(old.data, me.data).mine) return { error: { code: 403, message: 'Only a comment written by this account can be edited.' } };
  const parent = old.data.parent_id;
  const mediaId = old.data.media?.id;
  if (!parent && !mediaId) return { error: { code: 502, message: 'Instagram did not say which post this comment is on.' } };
  const added = parent ? await api.replyToComment(account, String(parent), text) : await api.createComment(account, String(mediaId), text);
  if (added.error) return added;
  const removed = await api.deleteComment(account, commentId);
  return { data: { id: String(added.data.id), old_deleted: !removed.error, delete_error: removed.error?.message ?? null } };
}
