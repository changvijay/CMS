import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CaretRight, MagnifyingGlass } from '@phosphor-icons/react';
import { AgencySessionError, type AgencyLane, type AgencyListFilter, type AgencyScriptList, type AgencyScriptRow, type AgencyScriptsApi, type AgencyUser, type ScriptGroup } from '../../services/agency';
import { localToday } from '../../services/scriptsApi';
import { SkeletonRows } from '../scripts/shared';
import { confirmDialog, formatDay, STATUS_LABEL, toast } from '../scripts/util';
import { errorMessage } from '../../utils/errors';
import { BY, daysBetween, listBy, SORT, stubOf, weekOf, type ListView } from './listView';
import { addDays, APPROVAL_LABEL, APPROVALS, isApproval, PARTS, type Counts } from './scriptGroups';
import { listKey, useAgencyData } from './useAgencyData';

const EMPTY: Record<ScriptGroup, string> = {
  late: 'Nothing is overdue.',
  week: 'Nothing is due in the next 7 days.',
  later: 'Nothing is planned after this week.',
  undated: 'Every pending script has a date.',
  completed: 'Nothing was completed in the last week.',
  archived: 'Nothing is archived yet.',
  review: 'Nothing is waiting for approval.',
  changes: 'No script was sent back.',
  draft: 'There are no drafts.',
};

/** The scripts of the chosen part of the bar as full-width rows, or everything that matches a search; grouped and sorted as chosen. */
export function ListPanel({ api, user, group, counts, view, onView, from, onGroup, canApprove, onApproved, onSessionEnd }: {
  api: AgencyScriptsApi; user: AgencyUser | null; group: ScriptGroup; counts: Counts; view: ListView; onView: (v: ListView) => void;
  from: string; onGroup: (g: ScriptGroup) => void; canApprove: boolean; onApproved: () => void; onSessionEnd: () => void;
}) {
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  // Search a moment after typing stops.
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(t);
  }, [text]);

  const finished = group === 'completed' || group === 'archived';
  const by = listBy(view, user?.id ?? '');
  const filter: AgencyListFilter = { group, user: user?.id ?? '', q, page: 1, by, sort: view.sort };
  const list = useList(api, filter, onSessionEnd);
  const title = q ? 'Search results' : [...PARTS, ...APPROVALS].find((p) => p.id === (group === 'archived' ? 'completed' : group))?.name;
  // The user with the most is open at first, also after choosing another box or searching.
  const lanes = list.data?.lanes;
  const scope = `${group}:${q}`;
  const [opened, setOpened] = useState<{ scope: string; ids: string[] } | null>(null);
  const open = opened?.scope === scope ? opened.ids : lanes?.length ? [lanes[0].user_id] : [];
  const toggle = (id: string) => setOpened({ scope, ids: open.includes(id) ? open.filter((x) => x !== id) : [...open, id] });
  const page = { api, filter, onSessionEnd, from, showUser: !user };
  return (
    <section className="ag-card ag-list" aria-label="Scripts">
      <header>
        <h2>{user && `${user.username}: `}{title}</h2>
        {list.data && <span>{list.data.total} {list.data.total === 1 ? 'script' : 'scripts'}</span>}
        {canApprove && group === 'review' && !q && Boolean(list.data?.total) && <ApproveAll api={api} user={user} count={list.data?.total ?? 0} onDone={onApproved} onSessionEnd={onSessionEnd} />}
      </header>
      <div className="ag-list-tools">
        <label className="sv-search">
          <MagnifyingGlass size={16} aria-hidden="true" />
          <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder={user ? `Search scripts of ${user.username}` : 'Search all scripts'} aria-label="Search scripts" />
        </label>
        <Choice label="Group" options={user ? BY.filter((o) => o.id !== 'user') : BY} value={by} onChange={(id) => onView({ ...view, by: id })} />
        <Choice label="Sort" options={SORT} value={view.sort} onChange={(id) => onView({ ...view, sort: id })} />
      </div>
      {finished && !q && (
        <div className="sv-seg" role="group" aria-label="Completed scripts">
          <button type="button" className={group === 'completed' ? 'active' : ''} aria-pressed={group === 'completed'} onClick={() => onGroup('completed')}>Last 7 days ({counts.completed - counts.archived})</button>
          <button type="button" className={group === 'archived' ? 'active' : ''} aria-pressed={group === 'archived'} onClick={() => onGroup('archived')}>Archive ({counts.archived})</button>
        </div>
      )}
      {((lanes && lanes.length > 1) || (group === 'late' && !q)) && (
        <div className="ag-list-key">
          {group === 'late' && !q && <p><span><i className="heat-3" />More than 21 days late</span><span><i className="heat-2" />8 to 21</span><span><i className="heat-1" />Up to 7</span></p>}
          {lanes && lanes.length > 1 && <button type="button" className="sv-btn sv-btn-ghost sv-btn-sm" onClick={() => setOpened({ scope, ids: open.length ? [] : lanes.map((l) => l.user_id) })}>{open.length ? 'Close all' : 'Open all'}</button>}
        </div>
      )}
      <div className="ag-scroll">
        {list.loading ? <SkeletonRows rows={5} />
          : !list.data ? <Problem {...list} />
            : !list.data.total ? <p>{q ? 'No script matches this search.' : EMPTY[group]}</p>
              : lanes
                ? <div className="ag-lanes">{lanes.map((l) => <Lane key={l.user_id} lane={l} most={lanes[0].total} open={open.includes(l.user_id)} onToggle={() => toggle(l.user_id)} {...page} />)}</div>
                : <ul className="ag-rows" key={listKey(filter)}><Rows {...page} data={list.data} /></ul>}
      </div>
    </section>
  );
}

function ApproveAll({ api, user, count, onDone, onSessionEnd }: { api: AgencyScriptsApi; user: AgencyUser | null; count: number; onDone: () => void; onSessionEnd: () => void }) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    const what = count === 1 ? 'this script' : `all ${count} scripts`;
    if (!(await confirmDialog({ title: `Approve ${what}?`, body: `${user ? user.username : 'The clients'} will see ${count === 1 ? 'it' : 'them'} right away. This can’t be undone.`, confirmLabel: count === 1 ? 'Approve' : `Approve ${count}` }))) return;
    setBusy(true);
    try {
      const { approved } = await api.approveAll(user?.id ?? '', count);
      toast(`${approved} ${approved === 1 ? 'script' : 'scripts'} approved`);
      onDone();
    } catch (err) {
      if (err instanceof AgencySessionError) return onSessionEnd();
      toast(errorMessage(err, 'Could not approve.'), 'error');
      setBusy(false);
    }
  };
  return <button type="button" className="sv-btn sv-btn-primary sv-btn-sm" disabled={busy} onClick={() => void run()}>{busy ? 'Approving…' : 'Approve all'}</button>;
}

function Choice<T extends string>({ label, options, value, onChange }: { label: string; options: { id: T; label: string }[]; value: T; onChange: (id: T) => void }) {
  return (
    <div>
      {label}
      <div className="sv-seg" role="group" aria-label={label}>
        {options.map((o) => <button key={o.id} type="button" className={o.id === value ? 'active' : ''} aria-pressed={o.id === value} onClick={() => onChange(o.id)}>{o.label}</button>)}
      </div>
    </div>
  );
}

const useList = (api: AgencyScriptsApi, filter: AgencyListFilter, onSessionEnd: () => void) =>
  useAgencyData(listKey(filter), () => api.list(localToday(), filter), onSessionEnd, { remember: true });

const Problem = ({ error, retry }: { error: string | null; retry: () => void }) => <p role="alert">{error} <button type="button" className="sv-link" onClick={retry}>Try again</button></p>;

interface PageProps { api: AgencyScriptsApi; filter: AgencyListFilter; onSessionEnd: () => void; from: string; showUser: boolean }

/** One user as a full-width row: how much, how late, and under it their scripts when open. Its later pages are asked for that user alone. */
function Lane({ lane, most, open, onToggle, filter, ...page }: PageProps & { lane: AgencyLane; /** The total of the longest bar. */ most: number; open: boolean; onToggle: () => void }) {
  const own = { ...filter, user: lane.user_id };
  const { total, late7, late21, first } = lane;
  const late = late7 !== undefined && late21 !== undefined;
  const parts: (readonly [string, number])[] = late ? [['heat-3', late21], ['heat-2', late7 - late21], ['heat-1', total - late7]] : [[filter.q || isApproval(filter.group) ? 'is-later' : `is-${filter.group === 'archived' ? 'completed' : filter.group}`, total]];
  let note: ReactNode = null;
  if (first && late) {
    const days = daysBetween(first, localToday());
    note = `oldest ${days} ${days === 1 ? 'day' : 'days'}`;
  } else if (first && !filter.q && (filter.group === 'week' || filter.group === 'later')) note = `next ${formatDay(first)}`;
  return (
    <section className="ag-lane" aria-label={lane.username}>
      <h3>
        <button type="button" aria-expanded={open} onClick={onToggle}>
          <CaretRight size={16} weight="bold" aria-hidden="true" />
          <i aria-hidden="true">{lane.username.charAt(0).toUpperCase()}</i>
          <strong>{lane.username}</strong>
          <span className="ag-lane-bar" aria-hidden="true"><span style={{ width: `${(total / most) * 100}%` }}>{parts.map(([tone, n]) => n > 0 && <i key={tone} className={tone} style={{ flexGrow: n }} />)}</span></span>
          {note && <small>{note}</small>}
          <b>{total}</b>
        </button>
      </h3>
      {open && <ul className="ag-rows" key={listKey(own)}><Rows {...page} filter={own} showUser={false} data={lane} left={total - lane.scripts.length} /></ul>}
    </section>
  );
}

/** The scripts of one page, then the next page once "Show more" is pressed. `week` is the last week named above them, `left` how many are still to come. */
function Rows({ data, week = '', left, ...page }: PageProps & { data: Pick<AgencyScriptList, 'scripts' | 'pages'>; week?: string | null; left?: number }) {
  const [more, setMore] = useState(false);
  const { filter, from, showUser } = page;
  const last = data.scripts.at(-1);
  const weeks = filter.by === 'date' && (filter.group !== 'undated' || Boolean(filter.q));
  return (
    <>
      {data.scripts.map((s, i) => {
        const own = weekOf(s);
        const before = i ? weekOf(data.scripts[i - 1]) : week;
        return [
          weeks && own !== before && <li key={`w${own}`} className="ag-week">{own ? `${formatDay(own)} to ${formatDay(addDays(own, 6))}` : 'No date'}</li>,
          <li key={s.id}><Row s={s} from={from} showUser={showUser} /></li>,
        ];
      })}
      {filter.page < data.pages && last && (more
        ? <NextPage {...page} filter={{ ...filter, page: filter.page + 1 }} week={weekOf(last)} left={left} />
        : <li><button type="button" className="ag-more" onClick={() => setMore(true)}>Show more{left ? ` (${left} left)` : ''}</button></li>)}
    </>
  );
}

function NextPage({ week, left, ...page }: PageProps & { week: string | null; left?: number }) {
  const list = useList(page.api, page.filter, page.onSessionEnd);
  if (list.data) return <Rows {...page} data={list.data} week={week} left={left && left - list.data.scripts.length} />;
  return <li>{list.loading ? <SkeletonRows rows={2} /> : <Problem {...list} />}</li>;
}

function Row({ s, from, showUser }: { s: AgencyScriptRow; from: string; showUser: boolean }) {
  const stub = stubOf(s, localToday());
  const day = s.updated ?? s.deadline;
  return (
    <Link className="ag-row" to={`/agency/scripts/${s.id}`} state={{ from }}>
      <span className={`ag-stub ${stub.heat}`}><b>{stub.big}</b> {stub.small}</span>
      <strong>{s.title}</strong>
      <span className="ag-row-end">
        {showUser && <small className="ag-row-user">{s.username}</small>}
        {s.writer && <small>by {s.writer}</small>}
        {day && <small>{s.updated && 'Updated '}{formatDay(day)}</small>}
        {s.approved_status === 'approved'
          ? <span className={`ag-tag is-${s.status}`}>{STATUS_LABEL[s.status]}</span>
          : <span className={`ag-tag ag-approval is-${s.approved_status}`}>{APPROVAL_LABEL[s.approved_status]}</span>}
      </span>
    </Link>
  );
}
