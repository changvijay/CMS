import { Link, useLocation, useParams } from 'react-router-dom';
import { ArrowLeft } from '@phosphor-icons/react';
import type { AgencyAccountDetail, CheckNumbers, HealthApi, HealthFlag, HealthProblem, HistoryEntry } from '../../services/agency';
import { TableSkeleton } from '../Skeleton';
import { formatAgo, formatCount, formatDay, formatWhen, PLATFORM_LABEL } from './format';
import { AccountPicture, FlagMark, LoadError, StatusMark } from './parts';
import { useAgencyData } from './useAgencyData';

const STATE_LABEL: Record<HistoryEntry['state'], string | null> = { open: 'Open', solved: 'Solved', past: 'Ended', info: null };

function Problem({ p }: { p: HealthProblem }) {
  return (
    <li>
      <strong>{p.title}</strong>
      {p.since && <span className="ag-muted"> since {formatDay(p.since)}</span>}
      {p.post && <p>“{p.post}”</p>}
      {p.meta_says && <p className="ag-quote">Facebook says: “{p.meta_says}”</p>}
      <p><b>What to do:</b> {p.next}</p>
      {(p.link || p.rule_link) && (
        <p className="ag-links">
          {p.link && <a href={p.link} target="_blank" rel="noopener noreferrer">Open the post</a>}
          {p.rule_link && <a href={p.rule_link} target="_blank" rel="noopener noreferrer">Read the rule</a>}
        </p>
      )}
    </li>
  );
}

function Flag({ flag }: { flag: HealthFlag }) {
  return (
    <section className={`ag-item is-${flag.status}`}>
      <div className="ag-item-head"><h3>{flag.label}</h3><FlagMark status={flag.status} /></div>
      {flag.problems.length ? <ul>{flag.problems.map((p, i) => <Problem key={i} p={p} />)}</ul> : <p>{flag.text}</p>}
    </section>
  );
}

function Numbers({ n }: { n: CheckNumbers }) {
  const quota = n.quota_total ? `${formatCount(n.quota_used)} of ${formatCount(n.quota_total)}` : '–';
  const recent = n.recent_posts === 1 ? 'last post' : `last ${n.recent_posts} posts`;
  // Facebook Pages don't have the Instagram numbers, so those stay out instead of showing dashes.
  const rows = [
    ['Followers', formatCount(n.followers)],
    n.posts !== undefined && ['Posts', formatCount(n.posts)],
    n.reach !== undefined && ['Reach, 2 days', formatCount(n.reach)],
    n.views !== undefined && ['Views, 2 days', formatCount(n.views)],
    n.engaged !== undefined && ['Accounts engaged, 2 days', formatCount(n.engaged)],
    n.reach_week !== undefined && ['Reach, last 7 days', formatCount(n.reach_week)],
    n.reach_week_before !== undefined && ['Reach, 7 days before', formatCount(n.reach_week_before)],
    n.new_people !== undefined && ['New people reached, 7 days', formatCount(n.new_people)],
    n.quota_total !== undefined && ['Posts used, 24 hours', quota],
    ['Last post', formatAgo(n.last_post_at)],
    n.recent_posts ? [`Likes, ${recent}`, formatCount(n.recent_likes)] : false,
    n.recent_posts ? [`Comments, ${recent}`, formatCount(n.recent_comments)] : false,
  ].filter((r): r is string[] => Boolean(r));
  return (
    <>
      <dl className="ag-panel ag-numbers">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      {n.last_post_link && <p className="ag-links ag-below"><a href={n.last_post_link} target="_blank" rel="noopener noreferrer">Open the last post</a></p>}
    </>
  );
}

const DAY_LABEL = { attention: 'Problem', clear: 'OK', unchecked: 'Not checked' };

function Days({ days }: { days: AgencyAccountDetail['days'] }) {
  const count = (status: string) => days.filter((d) => d.status === status).length;
  return (
    <div className="ag-panel ag-days">
      <div role="img" aria-label={`Last ${days.length} days: ${count('clear')} OK, ${count('attention')} with a problem, ${count('unchecked')} not checked`}>
        {days.map((d) => <i key={d.date} className={`is-${d.status}`} title={[`${formatDay(`${d.date}T00:00`)}: ${DAY_LABEL[d.status]}`, ...d.reasons].join('\n')} />)}
      </div>
      <p className="ag-muted">Green is OK, red is a problem, grey is a day without a check. Today is on the right.</p>
    </div>
  );
}

export function HealthDetail({ api, base, onSessionEnd }: { api: HealthApi; base: string; onSessionEnd: () => void }) {
  const { platform = '', id = '' } = useParams();
  const { loading, data, error, retry } = useAgencyData(`${platform}/${id}`, () => api.load(platform, id), onSessionEnd);
  const from = (useLocation().state as { from?: string } | null)?.from ?? ''; // the filter chosen in the list
  const back = <Link className="ag-back" to={`${base}${from}`}><ArrowLeft size={16} aria-hidden="true" />All accounts</Link>;
  if (loading) return <>{back}<TableSkeleton rows={6} /></>;
  if (error || !data) return <>{back}<LoadError message={error ?? 'Something went wrong.'} onRetry={retry} /></>;

  const { account, flags, numbers, notes, days, history, linked_page: linked, why_unchecked: why } = data;

  return (
    <>
      {back}
      <header className="ag-account-head">
        <AccountPicture name={account.name} picture={account.picture} platform={account.platform} />
        <div>
          <h1>{account.name}</h1>
          <p className="ag-muted">{PLATFORM_LABEL[account.platform]}{account.checked_at && `, last checked ${formatWhen(account.checked_at)}`}</p>
        </div>
      </header>
      {why && <div className="ws-notice" role="status">{why}</div>}

      <h2>Red flag check</h2>
      <div className="ag-flags">{flags.map((flag) => <Flag key={flag.id} flag={flag} />)}</div>
      {account.platform === 'instagram' && <p className="ag-muted ag-below">Instagram doesn’t confirm these results. If something looks wrong, check Account Status in the Instagram app.</p>}

      {numbers && (
        <>
          <h2>Numbers from the last check</h2>
          {notes.map((note) => <div key={note} className="ws-notice">{note}</div>)}
          <Numbers n={numbers} />
        </>
      )}

      <h2>Last 30 days</h2>
      <Days days={days} />

      {linked && (
        <>
          <h2>Linked Facebook Page</h2>
          <p className="ag-muted ag-sub">A problem here belongs to the Page, not to this Instagram account.</p>
          <ul className="ag-accounts">
            <li className={`is-${linked.status}`}>
              <Link to={`${base}/accounts/facebook/${linked.id}`}>
                <AccountPicture name={linked.name} picture={linked.picture} platform="facebook" />
                <span className="ag-account-main">
                  <strong>{linked.name}</strong>
                  {linked.status !== 'clear' && <span className="ag-account-why">{linked.summary}</span>}
                </span>
                <StatusMark status={linked.status} />
              </Link>
            </li>
          </ul>
        </>
      )}

      <h2>History</h2>
      {history.length === 0 ? <p className="ag-muted">No alerts so far. New ones will be listed here.</p> : (
        <ol className="ag-history">
          {history.map((h) => (
            <li key={h.id}>
              <time dateTime={h.at ?? undefined}>{formatDay(h.at)}</time>
              <div>
                <strong>{h.title}</strong>
                {h.note && <p className="ag-muted">“{h.note}”</p>}
                {h.link && <p className="ag-links"><a href={h.link} target="_blank" rel="noopener noreferrer">Open the post</a></p>}
              </div>
              {STATE_LABEL[h.state] && (
                <span className={`ag-state is-${h.state}`}>{STATE_LABEL[h.state]}{h.state === 'solved' && h.solved_at ? ` ${formatDay(h.solved_at)}` : ''}</span>
              )}
            </li>
          ))}
        </ol>
      )}
    </>
  );
}
