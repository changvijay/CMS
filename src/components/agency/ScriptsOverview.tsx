import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowsClockwise } from '@phosphor-icons/react';
import type { Agency, AgencyRole, AgencyScriptsApi, AgencyUser, ScriptGroup } from '../../services/agency';
import { localToday } from '../../services/scriptsApi';
import { useCalendar } from '../scripts/useCalendar';
import { toast } from '../scripts/util';
import { TableSkeleton } from '../Skeleton';
import { LoadError } from './parts';
import { ImportScriptsDialog } from './ImportScriptsDialog';
import { APPROVALS, countScripts, PARTS, readGroup, type Counts, type Part } from './scriptGroups';
import { ScriptsCalendar } from './ScriptsCalendar';
import { ListPanel } from './ScriptsPanel';
import { listBy, savedView, saveView } from './listView';
import { calendarKey, forgetAgencyData, listKey, rememberAgencyData, useAgencyData } from './useAgencyData';

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** The list is under the calendar, so bring it into view after choosing what it shows. */
const showList = () => {
  requestAnimationFrame(() => document.querySelector('.ag-list')?.scrollIntoView({ block: 'nearest' }));
};

/** The scripts of every user at a glance: the total in one colour bar, then the users beside the calendar, and the scripts of the chosen part under them. Choosing a user narrows everything to them. */
export function ScriptsOverview({ api, role, onAgency, onSessionEnd }: { api: AgencyScriptsApi; role: AgencyRole; onAgency: (a: Agency) => void; onSessionEnd: () => void }) {
  const today = localToday();
  const reads = role === 'finance'; // looks at scripts, changes none
  // The chosen user and group live in the address, so they are still there after editing a script.
  const [params, setParams] = useSearchParams();
  const chosen = params.get('user') ?? '';
  const group = readGroup(params.get('show'));
  const [view, setView] = useState(savedView);
  const [importing, setImporting] = useState(false);
  const navigate = useNavigate();
  const calendar = useCalendar('month');
  const { from, to } = calendar;

  // One request opens the page: the calendar and the first list come along and are remembered for the parts below.
  const openPage = async () => {
    const list = { group, user: chosen, by: listBy(view, chosen), sort: view.sort };
    const page = await api.open({ today, from, to, ...list });
    rememberAgencyData(calendarKey(from, to), page.calendar);
    rememberAgencyData(listKey({ ...list, q: '', page: 1 }), page.list);
    onAgency(page.agency);
    return page.users;
  };
  const { loading, data: users, error, retry } = useAgencyData(`script-users:${today}`, openPage, onSessionEnd, { remember: true });
  const refresh = () => { forgetAgencyData(); retry(); };

  if (loading) return <TableSkeleton rows={6} />;
  if (error || !users) return <LoadError message={error ?? 'Something went wrong.'} onRetry={retry} />;
  if (!users.length) {
    return <div className="ag-empty"><h1>No clients yet</h1><p>{role === 'admin' || reads ? 'Users and their scripts appear here once they are shared with your agency. Ask the person who gave you this login to add them.'
      : role === 'producer' ? 'Your clients appear here once your admin gives them to you.' : 'Your producer’s clients appear here. Ask your admin to check who your producer is, and which clients they have.'}</p></div>;
  }

  const user = users.find((u) => u.id === chosen) ?? null;
  const counts = countScripts(user ? [user] : users);
  const choose = (next: { user?: string; show?: ScriptGroup }) => {
    const p = { user: chosen, show: group, ...next };
    setParams({ ...(p.user && { user: p.user }), ...(p.show !== 'late' && { show: p.show }) }, { replace: true });
  };
  // Completed opens on what was finished this week, or on the archive when that is all there is.
  const choosePart = (id: Part) => { choose({ show: id === 'completed' && counts.archived === counts.completed && counts.archived ? 'archived' : id }); showList(); };
  const search = params.size ? `?${params}` : '';
  const newScript = () => navigate(`/agency/scripts/new${user ? `?user=${user.id}` : ''}`, { state: { from: search } });

  return (
    <div className="sv ag-look">
      <section className="ag-card ag-hero" aria-label="All scripts">
        <div className="ag-hero-count">
          <h1><strong>{counts.pending}</strong> {counts.pending === 1 ? 'script' : 'scripts'} pending{user && <span> for {user.username}</span>}</h1>
          <p>{counts.total} in all: {counts.in_progress} in progress, {counts.pending - counts.in_progress} not started, {counts.completed} completed.</p>
          {counts.overdue_todos > 0 && <p>{plural(counts.overdue_todos, 'to-do')} overdue.</p>}
        </div>
        <div className="ag-hero-parts">
          <PartBar counts={counts} label />
          <div className="ag-tiles">
            {PARTS.map((p) => {
              const on = group === p.id || (p.id === 'completed' && group === 'archived');
              return <button key={p.id} type="button" aria-pressed={on} onClick={() => choosePart(p.id)}><strong>{counts[p.id]}</strong><span><i className={`ag-dot is-${p.id}`} />{p.name}</span></button>;
            })}
          </div>
          <div className="ag-approvals" role="group" aria-label="Not visible to the client yet">
            <span>Client can’t see yet</span>
            {APPROVALS.map((a) => <button key={a.id} type="button" aria-pressed={group === a.id} className={a.id === 'review' && counts.review ? 'is-waiting' : ''} onClick={() => { choose({ show: a.id }); showList(); }}>{a.name} <b>{counts[a.id]}</b></button>)}
          </div>
        </div>
        <div className="ag-hero-actions">
          {!reads && <button type="button" className="btn btn-primary" onClick={newScript}>Add script</button>}
          {!reads && role !== 'writer' && <button type="button" className="btn btn-secondary" onClick={() => setImporting(true)}>Import Excel file</button>}
          <button type="button" className="btn btn-secondary" onClick={refresh} title="Load the latest scripts"><ArrowsClockwise size={16} aria-hidden="true" /> Refresh</button>
        </div>
      </section>

      <div className="ag-work">
        <Users users={users} chosen={user?.id ?? ''} onChoose={(id) => choose({ user: id })} />
        <ScriptsCalendar api={api} calendar={calendar} users={users} user={user} from={search} onChoose={(id) => choose({ user: id })} shoots={!reads && role !== 'writer'} canAdd={!reads} onSessionEnd={onSessionEnd} />
        <ListPanel key={user?.id ?? ''} api={api} user={user} group={group} counts={counts} view={view} onView={(v) => { saveView(v); setView(v); }} from={search} onGroup={(show) => choose({ show })} canApprove={!reads && role !== 'writer'} onApproved={refresh} onSessionEnd={onSessionEnd} />
      </div>

      {importing && (
        <ImportScriptsDialog api={api} onSessionEnd={onSessionEnd} onClose={() => setImporting(false)}
          onImported={(n) => { setImporting(false); toast(`${plural(n, 'script')} imported, waiting for approval`); refresh(); }} />
      )}
    </div>
  );
}

/** The parts of a total side by side, each as wide as its share. */
function PartBar({ counts, label = false, pendingOnly = false }: { counts: Counts; label?: boolean; pendingOnly?: boolean }) {
  const parts = PARTS.filter((p) => counts[p.id] > 0 && !(pendingOnly && p.id === 'completed'));
  const text = parts.map((p) => `${p.name} ${counts[p.id]}`).join(', ');
  return (
    <span className="ag-parts" {...(label ? { role: 'img', 'aria-label': text || 'No scripts' } : { 'aria-hidden': true })}>
      {parts.map((p) => <i key={p.id} className={`is-${p.id}`} style={{ flexGrow: counts[p.id] }} title={`${p.name}: ${counts[p.id]}`} />)}
    </span>
  );
}

/** Pending work per user. Bars share one scale, so the longest bar is the user with the most left to do. */
function Users({ users, chosen, onChoose }: { users: AgencyUser[]; chosen: string; onChoose: (id: string) => void }) {
  const rows = users.map((u) => ({ id: u.id, name: u.username, counts: countScripts([u]) }));
  const most = Math.max(1, ...rows.map((r) => r.counts.pending));
  const all = { id: '', name: 'All users', counts: countScripts(users) };
  return (
    <section className="ag-card ag-users" aria-label="Users">
      <h2>Pending by user</h2>
      <ul>
        {[all, ...rows].map(({ id, name, counts }) => (
          <li key={id}>
            <button type="button" aria-pressed={id === chosen} onClick={() => onChoose(id)}>
              <span className="ag-user-top"><strong>{name}</strong>{id && <small>ID {id}</small>}<b>{counts.pending}</b></span>
              <span className="ag-user-bar" style={{ width: id ? `${(counts.pending / most) * 100}%` : '100%' }}><PartBar counts={counts} pendingOnly /></span>
              <span className="ag-user-note">{counts.pending ? `${counts.late} overdue, ${counts.week} due this week` : 'Nothing pending'}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
