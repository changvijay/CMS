import { sendJson } from './api';

export interface InboxMessage { id: string; text: string; at: string | null; mine: boolean }
export interface InboxPerson { id: string; username: string | null }
export interface InboxChat { id: string; updated_at: string | null; person: InboxPerson; last: InboxMessage | null }
export interface InboxThread {
  id: string;
  person: InboxPerson | null;
  messages: InboxMessage[];
  /** Until when Instagram accepts a reply; null when it can't be told from the newest messages. */
  reply_until: string | null;
}
export interface InboxComment {
  id: string; text: string; at: string | null; username: string | null; hidden: boolean; likes: number; mine: boolean; parent_id: string | null; replies: InboxComment[];
}

const at = (accountId: string, path: string) => `instagram-inbox/${accountId}/${path}`;

export const fetchChats = (token: string, accountId: string) => sendJson<{ chats: InboxChat[]; unreadable: number }>(token, 'GET', at(accountId, 'chats'));
export const fetchChat = (token: string, accountId: string, chatId: string) => sendJson<InboxThread>(token, 'GET', at(accountId, `chats/${encodeURIComponent(chatId)}`));
export const sendInstagramMessage = (token: string, accountId: string, to: string, text: string) => sendJson<{ message_id: string }>(token, 'POST', at(accountId, 'messages'), { to, text });

export const fetchComments = (token: string, accountId: string, mediaId: string) => sendJson<{ comments: InboxComment[] }>(token, 'GET', at(accountId, `media/${mediaId}/comments`));
export const addComment = (token: string, accountId: string, mediaId: string, text: string) => sendJson<{ id: string }>(token, 'POST', at(accountId, `media/${mediaId}/comments`), { text });
export const replyToComment = (token: string, accountId: string, commentId: string, text: string) => sendJson<{ id: string }>(token, 'POST', at(accountId, `comments/${commentId}/replies`), { text });
export const editComment = (token: string, accountId: string, commentId: string, text: string) =>
  sendJson<{ id: string; old_deleted: boolean; delete_error: string | null }>(token, 'PATCH', at(accountId, `comments/${commentId}`), { text });
export const hideComment = (token: string, accountId: string, commentId: string, hidden: boolean) => sendJson<{ success: boolean }>(token, 'PATCH', at(accountId, `comments/${commentId}`), { hidden });
export const deleteComment = (token: string, accountId: string, commentId: string) => sendJson<{ success: boolean }>(token, 'DELETE', at(accountId, `comments/${commentId}`));
