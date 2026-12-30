import { useState } from 'react';
import { fetchPageEvents, fetchPageSubscription, subscribeFacebookPage, type PageEvent } from '../../services/api';
import { errorMessage } from '../../utils/errors';
import { useFresh } from '../inbox/useFresh';
import { SectionSkeleton } from '../Skeleton';
import { Panel } from './ui';

const ACTION: Record<PageEvent['action'], string> = { added: 'New comment', edited: 'Comment edited', deleted: 'Comment deleted', hidden: 'Comment hidden', shown: 'Comment shown again' };
const EVERY_MS = 4000;

/** Webhook subscription of a Page, and the comment events Facebook sends for it, appearing as they arrive. */
export function FbEventsTab({ token, pageId, pageName }: { token: string; pageId: string; pageName: string }) {
  const sub = useFresh(() => fetchPageSubscription(token, pageId), pageId);
  const events = useFresh(() => fetchPageEvents(token, pageId), pageId, EVERY_MS);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  async function subscribe() {
    setBusy(true);
    setResult(null);
    try {
      await subscribeFacebookPage(token, pageId);
      setResult({ ok: true, text: `${pageName} is subscribed. New comments on the Page will appear below.` });
      sub.reload();
    } catch (err) {
      setResult({ ok: false, text: errorMessage(err, 'Facebook did not accept the subscription.') });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Panel title="Page webhooks" sub={`Facebook tells CMS when something happens on ${pageName}.`}
        actions={<button type="button" className="btn btn-primary" disabled={busy || sub.loading} onClick={() => void subscribe()}>{busy ? 'Subscribing…' : sub.data?.subscribed ? 'Subscribe again' : 'Subscribe Page'}</button>}>
        {result && <div className={result.ok ? 'ws-notice ok' : 'error-banner'} role="status"><span>{result.text}</span></div>}
        {sub.loading ? <p className="trends-empty-inline">Checking with Facebook…</p>
          : sub.error ? <div className="error-banner" role="alert"><span>{sub.error}</span></div>
            : (
              <p>
                <span className={`admin-status${sub.data?.subscribed ? ' is-on' : ''}`}>{sub.data?.subscribed ? 'Subscribed' : 'Not subscribed'}</span>{' '}
                {sub.data?.fields.map((f) => <span key={f} className="tag" style={{ marginLeft: 6 }}>{f}</span>)}
              </p>
            )}
      </Panel>
      <Panel title="Live events" sub="Comments on this Page, a few seconds after they happen. Kept for 30 days.">
        {events.loading ? <SectionSkeleton variant="table" rows={3} label="Loading events…" />
          : events.error ? <div className="error-banner" role="alert"><span>{events.error}</span></div>
            : events.data?.events.length === 0 ? <p className="trends-empty-inline" role="status">Waiting for the first event. Comment on a post of this Page and it will show here.</p>
              : (
                <div className="admin-table-wrap">
                  <table className="admin-table">
                    <thead><tr><th>Event</th><th>From</th><th>Comment</th><th>Received</th><th><span className="sr-only">Open</span></th></tr></thead>
                    <tbody aria-live="polite">
                      {events.data?.events.map((e) => (
                        <tr key={e.id}>
                          <td><strong>{ACTION[e.action]}</strong>{e.is_reply && <small>Reply to a comment</small>}</td>
                          <td data-label="From">{e.by_page ? pageName : e.from_name ?? 'Facebook user'}</td>
                          <td data-label="Comment" style={{ overflowWrap: 'anywhere' }}>{e.message ?? '–'}</td>
                          <td data-label="Received" className="admin-date">{new Date(e.received_at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', second: '2-digit' })}</td>
                          <td className="admin-act">{e.permalink && /^https:\/\//.test(e.permalink) && <a className="btn btn-secondary" href={e.permalink} target="_blank" rel="noreferrer">Open post</a>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
      </Panel>
    </>
  );
}
