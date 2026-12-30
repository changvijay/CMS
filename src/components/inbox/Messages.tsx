import { useEffect, useRef, useState, type FormEvent } from 'react';
import { fetchChat, fetchChats, sendInstagramMessage } from '../../services/instagramInbox';
import { timeAgo } from '../../utils/dates';
import { errorMessage } from '../../utils/errors';
import { SectionSkeleton } from '../Skeleton';
import { byteLength } from '../workspace/automationPreview';
import { useFresh } from './useFresh';

const MAX_BYTES = 1000;
const clock = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

export function Messages({ token, accountId, accountName }: { token: string; accountId: string; accountName: string }) {
  const [chatId, setChatId] = useState<string | null>(null);
  const chats = useFresh(() => fetchChats(token, accountId), 'chats');
  const open = chats.data?.chats.find((c) => c.id === chatId);

  return (
    <div className={`inbox${chatId ? ' has-open' : ''}`}>
      <section className="inbox-list" aria-label="Chats">
        <div className="inbox-head"><h3>Chats</h3><button type="button" className="btn btn-secondary" onClick={chats.reload}>Refresh</button></div>
        {chats.loading ? <SectionSkeleton variant="list" rows={5} label="Loading chats…" />
          : chats.error ? <div className="error-banner" role="alert"><span>{chats.error}</span></div>
            : chats.data?.chats.length === 0 ? <p className="inbox-empty">No chats yet. A chat appears here after someone messages this account.</p>
              : (
                <ul>
                  {chats.data?.chats.map((c) => (
                    <li key={c.id}>
                      <button type="button" className={c.id === chatId ? 'active' : ''} aria-current={c.id === chatId || undefined} onClick={() => setChatId(c.id)}>
                        <i aria-hidden="true">{(c.person.username ?? '?').charAt(0).toUpperCase()}</i>
                        <span><strong>{c.person.username ? `@${c.person.username}` : 'Instagram user'}</strong><small>{c.last ? `${c.last.mine ? 'You: ' : ''}${c.last.text || 'Photo, video or other content'}` : 'Open the chat'}</small></span>
                        {c.updated_at && <time dateTime={c.updated_at}>{timeAgo(c.updated_at)}</time>}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
        {(chats.data?.unreadable ?? 0) > 0 && <p className="inbox-empty">Instagram could not open {chats.data!.unreadable} {chats.data!.unreadable === 1 ? 'chat' : 'chats'}.</p>}
      </section>
      <section className="inbox-thread" aria-label="Chat">
        {chatId && open
          ? <Thread key={chatId} token={token} accountId={accountId} accountName={accountName} chatId={chatId} username={open.person.username} onBack={() => setChatId(null)} onSent={chats.reload} />
          : <p className="inbox-empty">Choose a chat to read it and reply.</p>}
      </section>
    </div>
  );
}

function Thread({ token, accountId, accountName, chatId, username, onBack, onSent }: {
  token: string; accountId: string; accountName: string; chatId: string; username: string | null; onBack: () => void; onSent: () => void;
}) {
  const chat = useFresh(() => fetchChat(token, accountId, chatId), chatId, 10_000);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const end = useRef<HTMLDivElement>(null);
  const messages = chat.data?.messages ?? [];
  const newest = messages.at(-1)?.id;
  const until = chat.data?.reply_until ? new Date(chat.data.reply_until).getTime() : null;
  const closed = until !== null && until <= now;
  const tooLong = byteLength(text.trim()) > MAX_BYTES;

  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  useEffect(() => { end.current?.scrollTo({ top: end.current.scrollHeight }); }, [newest]);

  async function send(e: FormEvent) {
    e.preventDefault();
    if (!chat.data?.person || !text.trim() || tooLong) return;
    setSending(true);
    setResult(null);
    try {
      await sendInstagramMessage(token, accountId, chat.data.person.id, text.trim());
      setText('');
      setResult({ ok: true, text: 'Sent to Instagram.' });
      chat.reload();
      onSent();
    } catch (err) {
      setResult({ ok: false, text: errorMessage(err, 'The message was not sent.') });
    } finally {
      setSending(false);
    }
  }

  return (
    <>
      <div className="inbox-head">
        <button type="button" className="btn btn-secondary inbox-back" onClick={onBack}>Back</button>
        <h3>{username ? `@${username}` : 'Instagram user'}</h3>
        <span className="ws-sub">Replying as {accountName}</span>
      </div>
      <div className="inbox-messages" ref={end} aria-live="polite">
        {chat.loading ? <SectionSkeleton variant="text" rows={5} label="Loading messages…" />
          : chat.error ? <div className="error-banner" role="alert"><span>{chat.error}</span></div>
            : messages.map((m) => (
              <div key={m.id} className={`bubble${m.mine ? ' mine' : ''}`}>
                <p>{m.text || <em>Photo, video or other content. Open Instagram to see it.</em>}</p>
                {m.at && <time dateTime={m.at}>{clock(m.at)}</time>}
              </div>
            ))}
      </div>
      {result && <div className={result.ok ? 'ws-notice ok' : 'error-banner'} role="status"><span>{result.text}</span></div>}
      {closed ? <p className="ws-notice">You can’t reply now. Instagram allows a reply for 24 hours after the person’s last message. It opens again when they write to you.</p> : (
        <form className="inbox-form" onSubmit={send}>
          <label className="sr-only" htmlFor="dm-text">Message</label>
          <textarea id="dm-text" rows={2} value={text} placeholder="Write a message" disabled={!chat.data} onChange={(e) => setText(e.target.value)} />
          <button type="submit" className="btn btn-primary" disabled={sending || !chat.data || !text.trim() || tooLong}>{sending ? 'Sending…' : 'Send'}</button>
          <small>{tooLong ? 'This message is too long for Instagram.' : until ? `You can reply until ${clock(new Date(until).toISOString())}.` : ''}</small>
        </form>
      )}
    </>
  );
}
