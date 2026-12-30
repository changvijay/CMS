import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus } from '@phosphor-icons/react';
import type { AgencyCalendar, AgencyScriptsApi, AgencyUser } from '../../services/agency';
import CalendarGrid, { type DayCounts } from '../scripts/CalendarGrid';
import DayGroups, { type DayItem } from '../scripts/DayGroups';
import { SkeletonRows } from '../scripts/shared';
import type { useCalendar } from '../scripts/useCalendar';
import { shootWhere, timeText } from './shoots';
import { calendarKey, useAgencyData } from './useAgencyData';

type Labels = 'username' | 'title';
const LABELS_KEY = 'agency_calendar_labels';
const savedLabels = (): Labels => { try { return localStorage.getItem(LABELS_KEY) === 'title' ? 'title' : 'username'; } catch { return 'username'; } };
const saveLabels = (v: Labels) => { try { localStorage.setItem(LABELS_KEY, v); } catch { /* private mode */ } };

const shootTitle = (f: { start_time: string | null }) => (f.start_time ? `Shoot at ${timeText(f.start_time)}` : 'Shoot');

/** The calendar of the Scripts page, for one user or all of them. Counts only open work, so red always means overdue. */
export function ScriptsCalendar({ api, calendar, users, user, from, onChoose, shoots, canAdd, onSessionEnd }: {
  api: AgencyScriptsApi; calendar: ReturnType<typeof useCalendar>; users: AgencyUser[]; user: AgencyUser | null;
  /** The address of this page, to come back to after a script. */ from: string; onChoose: (id: string) => void; /** This person works with shoots. */ shoots: boolean; canAdd: boolean; onSessionEnd: () => void;
}) {
  const [labels, setLabels] = useState<Labels>(savedLabels);
  const chooseLabels = (next: Labels) => { saveLabels(next); setLabels(next); };
  const { picked, today } = calendar;
  const { loading, data, error, retry } = useAgencyData(calendarKey(calendar.from, calendar.to), () => api.calendar(calendar.from, calendar.to), onSessionEnd, { remember: true });

  const shown = useMemo<AgencyCalendar>(() => {
    const mine = (x: { user_id: string }) => !user || x.user_id === user.id;
    return { scripts: (data?.scripts ?? []).filter(mine), todos: (data?.todos ?? []).filter(mine), shoots: (data?.shoots ?? []).filter(mine) };
  }, [data, user]);
  const byDay = useMemo(() => {
    const days: DayCounts = new Map();
    const add = (day: string, k: 'scripts' | 'todos' | 'shoots', username: string, title: string) => {
      const c = days.get(day) ?? { scripts: 0, todos: 0, labels: [] };
      const have = c.labels ?? [];
      // A username once a day, however many scripts it has; a title always.
      const next = labels === 'title' ? [...have, title] : have.includes(username) ? have : [...have, username];
      days.set(day, { ...c, [k]: (c[k] ?? 0) + 1, labels: next });
    };
    for (const s of shown.scripts) if (s.status !== 'completed') add(s.deadline, 'scripts', s.username, s.title);
    for (const t of shown.todos) if (!t.completed) add(t.due_date, 'todos', t.username, t.text);
    for (const f of shown.shoots) if (f.status !== 'completed') add(f.shoot_date, 'shoots', f.username, shootTitle(f));
    return days;
  }, [shown, labels]);

  const linkState = { from };
  const items: DayItem[] = [
    ...shown.scripts.filter((s) => s.deadline === picked).map((s): DayItem => ({ kind: 'script', id: s.id, title: s.title, status: s.status, href: `/agency/scripts/${s.id}`, linkState, owner: { id: s.user_id, name: s.username } })),
    ...shown.todos.filter((t) => t.due_date === picked).map((t): DayItem => ({ kind: 'todo', id: t.id, title: t.text, completed: t.completed, priority: t.priority, owner: { id: t.user_id, name: t.username } })),
    ...shown.shoots.filter((f) => f.shoot_date === picked).map((f): DayItem => ({ kind: 'shoot', id: f.id, title: shootTitle(f), completed: f.status === 'completed', about: shootWhere(f), href: `/agency/shoots/${f.id}`, linkState: { back: `/agency/scripts${from}` }, owner: { id: f.user_id, name: f.username } })),
  ];

  // The users are below the calendar, so the calendar has its own way to choose one.
  const tools = (
    <>
      <label className="ag-switch">
        Show titles
        <input type="checkbox" role="switch" checked={labels === 'title'} onChange={(e) => chooseLabels(e.target.checked ? 'title' : 'username')} />
      </label>
      <select className="sv-select ag-choose" aria-label="Show calendar of" value={user?.id ?? ''} onChange={(e) => onChoose(e.target.value)}>
        <option value="">All users</option>
        {users.map((u) => <option key={u.id} value={u.id}>{u.username}</option>)}
      </select>
    </>
  );

  return (
    <CalendarGrid calendar={calendar} byDay={byDay} loading={loading} who={user?.username} tools={tools} shoots={shoots}>
      {loading ? <SkeletonRows rows={2} />
        : error ? <p className="body-6 sv-soft" role="alert">{error} <button type="button" className="sv-link" onClick={retry}>Try again</button></p>
          : (
            <DayGroups items={items} late={picked < today} byOwner={!user} empty={picked < today ? 'Nothing was planned for this day.' : 'Nothing planned.'}
              actions={canAdd && picked >= today && <Link className="sv-btn sv-btn-primary" to={`/agency/scripts/new?date=${picked}${user ? `&user=${user.id}` : ''}`} state={linkState}><Plus size={16} weight="bold" aria-hidden="true" /> Add script</Link>} />
          )}
    </CalendarGrid>
  );
}
