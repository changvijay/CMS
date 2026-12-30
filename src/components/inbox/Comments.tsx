import { useState, type FormEvent } from 'react';
import { fetchAutomationMedia, type AutomationMedia } from '../../services/api';
import { addComment, deleteComment, editComment, fetchComments, hideComment, replyToComment, type InboxComment } from '../../services/instagramInbox';
import { timeAgo } from '../../utils/dates';
import { errorMessage } from '../../utils/errors';
import { SectionSkeleton } from '../Skeleton';
import { useFresh } from './useFresh';

type Run = (work: () => Promise<string>) => Promise<boolean>;

export function Comments({ token, accountId }: { token: string; accountId: string }) {
  const media = useFresh(() => fetchAutomationMedia(token, accountId), 'media');
  const [picked, setPicked] = useState<string | null>(null);
  const post = media.data?.find((m) => m.id === picked) ?? null;

  return (
    <div className={`inbox${post ? ' has-open' : ''}`}>
      <section className="inbox-list" aria-label="Posts">
        <div className="inbox-head"><h3>Your posts</h3></div>
        {media.loading ? <SectionSkeleton variant="list" rows={5} label="Loading posts…" />
          : media.error ? <div className="error-banner" role="alert"><span>{media.error}</span></div>
            : media.data?.length === 0 ? <p className="inbox-empty">This account has no posts yet.</p>
              : (
                <ul>
                  {media.data?.map((m) => (
                    <li key={m.id}>
                      <button type="button" className={m.id === picked ? 'active' : ''} aria-current={m.id === picked || undefined} onClick={() => setPicked(m.id)}>
                        {m.thumbnail_url ? <img src={m.thumbnail_url} alt="" loading="lazy" /> : <i aria-hidden="true">{m.type === 'reel' ? 'R' : 'P'}</i>}
                        <span><strong>{m.caption || '(no caption)'}</strong><small>{m.type === 'reel' ? 'Reel' : 'Post'}{m.timestamp ? `, ${timeAgo(m.timestamp)}` : ''}</small></span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
      </section>
      <section className="inbox-thread" aria-label="Comments">
        {post ? <PostComments key={post.id} token={token} accountId={accountId} post={post} onBack={() => setPicked(null)} /> : <p className="inbox-empty">Choose a post to see its comments.</p>}
      </section>
    </div>
  );
}

function PostComments({ token, accountId, post, onBack }: { token: string; accountId: string; post: AutomationMedia; onBack: () => void }) {
  const state = useFresh(() => fetchComments(token, accountId, post.id), post.id);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const run: Run = async (work) => {
    setBusy(true);
    setResult(null);
    try {
      setResult({ ok: true, text: await work() });
      return true;
    } catch (err) {
      setResult({ ok: false, text: errorMessage(err, 'That did not work.') });
      return false;
    } finally {
      setBusy(false);
      state.reload();
    }
  };

  return (
    <>
      <div className="inbox-head">
        <button type="button" className="btn btn-secondary inbox-back" onClick={onBack}>Back</button>
        <h3>Comments</h3>
        <button type="button" className="btn btn-secondary" onClick={state.reload}>Refresh</button>
        {post.permalink && <a className="btn btn-secondary" href={post.permalink} target="_blank" rel="noreferrer">Open on Instagram</a>}
      </div>
      {result && <div className={result.ok ? 'ws-notice ok' : 'error-banner'} role="status"><span>{result.text}</span></div>}
      <TextForm label="Add a comment" submit="Add comment" busy={busy}
        onSubmit={(text) => run(async () => { await addComment(token, accountId, post.id, text); return 'Comment added on Instagram.'; })} />
      {state.loading ? <SectionSkeleton variant="text" rows={5} label="Loading comments…" />
        : state.error ? <div className="error-banner" role="alert"><span>{state.error}</span></div>
          : state.data?.comments.length === 0 ? <p className="inbox-empty">No comments on this post yet.</p>
            : <ul className="inbox-comments">{state.data?.comments.map((c) => <CommentRow key={c.id} c={c} token={token} accountId={accountId} busy={busy} run={run} />)}</ul>}
    </>
  );
}

function CommentRow({ c, token, accountId, busy, run }: { c: InboxComment; token: string; accountId: string; busy: boolean; run: Run }) {
  const [mode, setMode] = useState<'idle' | 'reply' | 'edit' | 'delete'>('idle');
  const close = () => setMode('idle');
  const done = async (work: () => Promise<string>) => { const ok = await run(work); if (ok) close(); return ok; };
  const who = c.username ? `@${c.username}` : 'Instagram user';

  return (
    <li>
      <div className={`inbox-comment${c.hidden ? ' is-hidden' : ''}`}>
        <p><strong>{who}</strong> {c.mine && <span className="tag tag-rate">You</span>} {c.hidden && <span className="tag">Hidden</span>} {c.at && <time dateTime={c.at}>{timeAgo(c.at)}</time>}</p>
        <p>{c.text}</p>
        {mode === 'idle' && (
          <div className="inbox-actions">
            <button type="button" onClick={() => setMode('reply')}>Reply</button>
            {c.mine ? <button type="button" onClick={() => setMode('edit')}>Edit</button> : (
              <button type="button" disabled={busy} onClick={() => void run(async () => { await hideComment(token, accountId, c.id, !c.hidden); return c.hidden ? 'The comment is visible on Instagram again.' : 'The comment is hidden on Instagram.'; })}>{c.hidden ? 'Show' : 'Hide'}</button>
            )}
            <button type="button" className="danger" onClick={() => setMode('delete')}>Delete</button>
          </div>
        )}
        {mode === 'reply' && (
          // Instagram keeps replies one level deep, so an answer to a reply goes under the same comment.
          <TextForm label={`Reply to ${who}`} submit="Reply" busy={busy} onCancel={close}
            onSubmit={(text) => done(async () => { await replyToComment(token, accountId, c.parent_id ?? c.id, text); return 'Reply added on Instagram.'; })} />
        )}
        {mode === 'edit' && (
          <TextForm label="Edit your comment" submit="Save" busy={busy} initial={c.text} onCancel={close}
            hint={`Instagram can’t change a comment’s text, so saving posts the new text and deletes the old comment.${c.replies.length ? ` Its ${c.replies.length === 1 ? 'reply is' : `${c.replies.length} replies are`} deleted with it.` : ''}`}
            onSubmit={(text) => done(async () => {
              const r = await editComment(token, accountId, c.id, text);
              return r.old_deleted ? 'Comment updated on Instagram.' : `The new comment is posted, but the old one could not be deleted (${r.delete_error}). Delete it yourself.`;
            })} />
        )}
        {mode === 'delete' && (
          <div className="inbox-confirm" role="group" aria-label="Delete this comment?">
            <span>Delete this comment from Instagram?{c.replies.length > 0 && ' Its replies go too.'} This can’t be undone.</span>
            <button type="button" className="btn btn-secondary btn-danger" disabled={busy} onClick={() => void done(async () => { await deleteComment(token, accountId, c.id); return 'Comment deleted from Instagram.'; })}>Yes, delete</button>
            <button type="button" className="btn btn-secondary" onClick={close}>Keep it</button>
          </div>
        )}
      </div>
      {c.replies.length > 0 && <ul>{c.replies.map((r) => <CommentRow key={r.id} c={r} token={token} accountId={accountId} busy={busy} run={run} />)}</ul>}
    </li>
  );
}

function TextForm({ label, submit, busy, onSubmit, onCancel, initial = '', hint }: {
  label: string; submit: string; busy: boolean; onSubmit: (text: string) => Promise<boolean>; onCancel?: () => void; initial?: string; hint?: string;
}) {
  const [text, setText] = useState(initial);
  async function send(e: FormEvent) {
    e.preventDefault();
    if (await onSubmit(text.trim())) setText('');
  }
  return (
    <form className="inbox-form" onSubmit={send}>
      <textarea rows={2} maxLength={2200} aria-label={label} placeholder={label} value={text} autoFocus={Boolean(onCancel)} onChange={(e) => setText(e.target.value)} />
      <button type="submit" className="btn btn-primary" disabled={busy || !text.trim() || text.trim() === initial.trim()}>{busy ? 'Saving…' : submit}</button>
      {onCancel && <button type="button" className="btn btn-secondary" onClick={onCancel}>Cancel</button>}
      {hint && <small>{hint}</small>}
    </form>
  );
}
