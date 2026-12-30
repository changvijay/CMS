import { Link } from 'react-router-dom';
import { Eye, LinkBreak, TrendDown, TrendUp } from '@phosphor-icons/react';
import type { AgencyAccount, ReachTrend } from '../../services/agency';
import { nearMilestone, nextMilestone } from './filters';
import { formatAgo, formatCount, formatShort, PLATFORM_LABEL } from './format';
import { AccountPicture, FlagMark } from './parts';

/** The way to the next round number. */
function Milestone({ followers }: { followers: number }) {
  const near = nearMilestone(followers);
  const next = nextMilestone(followers);
  const passed = near !== null && followers >= near;
  const text = passed ? `Just reached ${formatShort(near)}` : next ? `${formatCount(next.at - followers)} to ${formatShort(next.at)}` : 'Past 1M';
  return (
    <div className={`ag-goal${near !== null ? ' is-near' : ''}`}>
      <span className="ag-goal-bar" aria-hidden="true"><i style={{ width: `${passed || !next ? 100 : Math.max(2, next.done * 100)}%` }} /></span>
      <span>{text}</span>
    </div>
  );
}

function Reach({ reach, lastPost }: { reach: ReachTrend; lastPost: string | null }) {
  const Icon = reach.change < 0 ? TrendDown : TrendUp;
  return (
    <>
      <div className="ag-value">
        {formatCount(reach.week)}{' '}
        <span className={`ag-change is-${reach.state}`}><Icon size={14} weight="bold" aria-hidden="true" />{reach.change > 0 ? '+' : ''}{reach.change}%</span>
      </div>
      {reach.state === 'slow' && <p className="ag-fact-note is-slow">Dropped even though it posted ({formatAgo(lastPost).toLowerCase()})</p>}
      {reach.state === 'expected' && <p className="ag-fact-note">Expected without new posts</p>}
    </>
  );
}

/** One account: a full-width card that lines up with the headings of the table. */
export function AccountRow({ account: a, to, from, onUnmap }: { account: AgencyAccount; to: string; from: string; onUnmap?: () => void }) {
  return (
    <tr className={`is-${a.status}`}>
      <th scope="row">
        <div className="ag-who">
          <AccountPicture name={a.name} picture={a.picture} platform={a.platform} />
          <div><strong>{a.name}</strong><span className="ag-muted">{PLATFORM_LABEL[a.platform]}</span></div>
        </div>
      </th>
      <td className="ag-cell-followers" data-label="Followers">
        <strong>{formatCount(a.followers)}</strong>
        {a.followers !== null && <Milestone followers={a.followers} />}
      </td>
      <td data-label="Last post"><div className="ag-value">{formatAgo(a.last_post_at)}</div></td>
      <td data-label="Reach, 7 days">
        {a.reach ? <Reach reach={a.reach} lastPost={a.last_post_at} /> : <p className="ag-fact-note">{a.platform === 'facebook' ? 'Not for Pages' : 'Nothing to compare yet'}</p>}
      </td>
      {a.flags.map((f) => <td key={f.id} className="ag-cell-flag" data-label={f.label}><FlagMark status={f.status} /></td>)}
      <td className="ag-cell-actions">
        <div>
          <Link className="btn btn-primary" to={to} state={{ from }} aria-label={`View status of ${a.name}`} title="View account status"><Eye size={18} weight="bold" aria-hidden="true" />View</Link>
          {onUnmap && <button type="button" className="btn btn-secondary btn-danger" onClick={onUnmap} aria-label={`Unmap ${a.name}`}><LinkBreak size={18} weight="bold" aria-hidden="true" />Unmap</button>}
        </div>
      </td>
    </tr>
  );
}
