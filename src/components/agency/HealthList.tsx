import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AgencySessionError, type AgencyAccount, type HealthApi } from '../../services/agency';
import { TableSkeleton } from '../Skeleton';
import { AccountRow } from './AccountRow';
import { applyFilter, MILESTONES, QUIET_DAYS, type FilterId } from './filters';
import { formatShort, formatWhen } from './format';
import { LoadError } from './parts';
import { UnmapDialog } from './UnmapDialog';
import { useAgencyData } from './useAgencyData';

const ORDER = { attention: 0, unchecked: 1, clear: 2 };
const defaultValue = (id: FilterId) => (id === 'quiet' ? QUIET_DAYS[0] : 0);
const keyOf = (a: AgencyAccount) => `${a.platform}/${a.id}`;

const COLUMNS = ['Account', 'Followers', 'Last post', 'Reach, 7 days', 'Features', 'Removed content', 'Recommendations', 'Actions'];
const FILTERS: { id: FilterId; label: string; about: string; none: string }[] = [
  { id: 'all', label: 'All accounts', about: '', none: '' },
  { id: 'milestone', label: 'Near a milestone', about: 'Accounts about to reach a round number of followers, or just past it. Closest first.', none: 'No account is near this milestone right now.' },
  { id: 'quiet', label: 'Not posted lately', about: 'The longest silence first.', none: 'Every account has posted in this time.' },
  { id: 'slow', label: 'Reach slowdown', about: 'Reach fell 30% or more against the week before, although the account posted in the last 7 days. A drop without new posts is expected, so it isn’t listed. Instagram only.', none: 'No account posted and still lost reach.' },
];

/** The morning check: one button, a table with a card per account. `base` is the page's own address, for the links. */
export function HealthList({ api, base, empty, onSessionEnd }: { api: HealthApi; base: string; empty: string; onSessionEnd: () => void }) {
  const { loading, data, error, retry } = useAgencyData('accounts', api.list, onSessionEnd);
  const [checked, setChecked] = useState<Record<string, AgencyAccount>>({});
  const [progress, setProgress] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [unmapping, setUnmapping] = useState<AgencyAccount | null>(null);
  const [gone, setGone] = useState<string[]>([]);
  // The filter lives in the address, so it is still there after opening an account.
  const [params, setParams] = useSearchParams();
  const left = useRef(false);
  useEffect(() => {
    left.current = false;
    return () => { left.current = true; };
  }, []);

  if (loading) return <TableSkeleton rows={6} thumb />;
  if (error || !data) return <LoadError message={error ?? 'Something went wrong.'} onRetry={retry} />;
  const mapped = data.filter((a) => !gone.includes(keyOf(a)));
  if (!mapped.length) return <div className="ag-empty"><h1>No accounts yet</h1><p>{empty}</p></div>;

  async function checkAll(all: AgencyAccount[]) {
    setNotice(null);
    let failed = 0;
    let fresh = 0;
    // One at a time: the person sees it move, and Instagram isn't asked for everything at once.
    for (const [i, a] of all.entries()) {
      setProgress(i + 1);
      try {
        const r = await api.check(a.platform, a.id);
        if (left.current) return;
        if (r.fresh) fresh += 1;
        setChecked((now) => ({ ...now, [keyOf(a)]: r.account }));
      } catch (err) {
        if (left.current) return;
        if (err instanceof AgencySessionError) return onSessionEnd();
        failed += 1;
      }
    }
    setProgress(null);
    if (failed) setNotice(`${failed} of ${all.length} accounts couldn’t be checked. Check your internet and try again.`);
    else if (!fresh) setNotice('These results are less than 10 minutes old, so nothing was read again.');
  }

  const busy = progress !== null;
  const accounts = mapped.map((a) => checked[keyOf(a)] ?? a);
  // Rows stay where they are while the check runs; problems move to the top when it is done.
  if (!busy) accounts.sort((a, b) => ORDER[a.status] - ORDER[b.status] || a.name.localeCompare(b.name));
  const problems = accounts.filter((a) => a.status === 'attention').length;
  const last = accounts.reduce<string | null>((max, a) => (a.checked_at && (!max || a.checked_at > max) ? a.checked_at : max), null);
  const headline = problems ? `${problems} of ${accounts.length} ${accounts.length === 1 ? 'account has' : 'accounts have'} a problem`
    : !last ? 'Ready for the first check' : accounts.some((a) => a.status === 'clear') ? 'No problems found' : 'Accounts couldn’t be checked';

  const filter = FILTERS.find((f) => f.id === params.get('show')) ?? FILTERS[0];
  const given = Number(params.get('value'));
  const value = (filter.id === 'milestone' ? MILESTONES : QUIET_DAYS).includes(given) ? given : defaultValue(filter.id);
  const shown = applyFilter(accounts, filter.id, value);
  const search = params.size ? `?${params}` : '';
  const choose = (id: FilterId, next = defaultValue(id)) => setParams(id === 'all' ? {} : { show: id, ...(next ? { value: String(next) } : {}) }, { replace: true });

  return (
    <>
      <div className="ag-top">
        <div>
          <h1 className="ag-headline">{headline}</h1>
          <p className="ag-muted" role="status">{busy ? `Checking ${progress} of ${accounts.length}…` : last ? `Last check: ${formatWhen(last)}` : 'No check has been run yet.'}</p>
        </div>
        <div className="ag-top-actions">
          {/* Instagram opens this for whichever account is signed in there; it can't be linked per account. */}
          <a className="btn btn-secondary ag-run" href="https://www.instagram.com/settings/help/account_status/" target="_blank" rel="noopener noreferrer">Instagram Account Status</a>
          <button type="button" className="btn btn-primary ag-run" disabled={busy} onClick={() => checkAll(accounts)}>
            {busy ? `Checking ${progress} of ${accounts.length}…` : 'Check all accounts'}
          </button>
        </div>
      </div>
      {notice && <div className="ws-notice" role="status">{notice}</div>}
      <div className="ag-filters" role="group" aria-label="Show">
        {FILTERS.map((f) => (
          <button key={f.id} type="button" aria-pressed={f.id === filter.id} onClick={() => choose(f.id)}>
            {f.label}<span>{applyFilter(accounts, f.id, f.id === filter.id ? value : defaultValue(f.id)).length}</span>
          </button>
        ))}
      </div>
      {filter.id !== 'all' && (
        <div className="ag-filter-about">
          {filter.id === 'milestone' && (
            <label>Milestone
              <select value={value} onChange={(e) => choose('milestone', Number(e.target.value))}>
                <option value={0}>Any</option>
                {MILESTONES.map((m) => <option key={m} value={m}>{formatShort(m)}</option>)}
              </select>
            </label>
          )}
          {filter.id === 'quiet' && (
            <label>No post for
              <select value={value} onChange={(e) => choose('quiet', Number(e.target.value))}>
                {QUIET_DAYS.map((d) => <option key={d} value={d}>{d} days or more</option>)}
              </select>
            </label>
          )}
          <p className="ag-muted">{filter.about}</p>
        </div>
      )}
      {shown.length ? (
        <table className="ag-table">
          <thead><tr>{COLUMNS.map((name) => <th key={name} scope="col">{name}</th>)}</tr></thead>
          <tbody>
            {shown.map((a) => (
              <AccountRow key={keyOf(a)} account={a} to={`${base}/accounts/${keyOf(a)}`} from={search}
                onUnmap={api.unmap && !busy ? () => setUnmapping(a) : undefined} />
            ))}
          </tbody>
        </table>
      ) : (
        <div className="ag-none">
          <p>{last ? filter.none : 'Run the first check to use this filter.'}</p>
          <button type="button" className="btn btn-secondary" onClick={() => choose('all')}>Show all accounts</button>
        </div>
      )}
      {unmapping && api.unmap && (
        <UnmapDialog account={unmapping} unmap={api.unmap} onClose={() => setUnmapping(null)} onSessionEnd={onSessionEnd}
          onDone={() => {
            setGone((list) => [...list, keyOf(unmapping)]);
            setNotice(`${unmapping.name} was unmapped.`);
            setUnmapping(null);
          }} />
      )}
    </>
  );
}
