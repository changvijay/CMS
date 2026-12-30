import { useSearchParams, Link } from 'react-router-dom';
import '../../assets/css/workspace.css';
import './inbox.css';
import { getInstagramAccounts } from '../../services/api';
import { PageSkeleton } from '../Skeleton';
import { useLive } from '../workspace/useLive';
import { Comments } from './Comments';
import { Messages } from './Messages';

/** Instagram messages and comments for one connected account, answered by hand. */
export default function InstagramInbox({ token }: { token: string }) {
  const [params, setParams] = useSearchParams();
  const { data: accounts, error } = useLive(() => getInstagramAccounts(token), 'accounts:instagram');
  const tab = params.get('tab') === 'comments' ? 'comments' : 'messages';
  const account = accounts?.find((a) => String(a.id) === params.get('account')) ?? accounts?.[0];
  const go = (next: Record<string, string>) => setParams({ tab, ...(account ? { account: String(account.id) } : {}), ...next }, { replace: true });

  if (!accounts && !error) return <PageSkeleton label="Loading your Instagram accounts…" />;
  return (
    <div className="ws">
      <main className="ws-main">
        <div className="ws-pagehead">
          <div>
            <h2>Instagram inbox</h2>
            <p className="ws-sub">Read and answer messages, and manage the comments on your posts.</p>
          </div>
          {accounts && accounts.length > 0 && (
            <label className="ws-field">
              <span className="ws-field-label">Instagram account</span>
              <select value={String(account?.id)} onChange={(e) => go({ account: e.target.value })}>
                {accounts.map((a) => <option key={a.id} value={String(a.id)}>{a.page_name}</option>)}
              </select>
            </label>
          )}
        </div>
        {error ? <div className="error-banner" role="alert"><span>{error}</span></div> : !account ? (
          <div className="ws-empty ws-empty-cta">
            <h3>Connect an Instagram account first</h3>
            <p>Its messages and comments show up here.</p>
            <Link className="btn btn-primary" to="/accounts">Connect Instagram</Link>
          </div>
        ) : (
          <>
            <nav className="ws-tabs" aria-label="Instagram inbox">
              {(['messages', 'comments'] as const).map((t) => (
                <button key={t} type="button" className={`ws-tab ${tab === t ? 'active' : ''}`} aria-current={tab === t ? 'page' : undefined} onClick={() => go({ tab: t })}>{t === 'messages' ? 'Messages' : 'Comments'}</button>
              ))}
            </nav>
            {tab === 'messages'
              ? <Messages key={account.id} token={token} accountId={String(account.id)} accountName={account.page_name} />
              : <Comments key={account.id} token={token} accountId={String(account.id)} />}
          </>
        )}
      </main>
    </div>
  );
}
