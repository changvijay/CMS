import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Plus } from '@phosphor-icons/react';
import type { CalendarData } from '../../services/scriptsApi';
import type { LiveState } from '../workspace/useLive';
import CalendarGrid from './CalendarGrid';
import DayGroups, { type DayItem } from './DayGroups';
import { SkeletonRows } from './shared';
import type { useCalendar } from './useCalendar';

/** The person's own week or month. Clicking a day shows its scripts and to-dos in a popup. */
export default function MonthCalendar({ calendar, state }: { calendar: ReturnType<typeof useCalendar>; state: LiveState<CalendarData> }) {
  const { picked, today } = calendar;

  const byDay = useMemo(() => {
    const m = new Map<string, { scripts: number; todos: number }>();
    const bump = (day: string, k: 'scripts' | 'todos') => {
      const c = m.get(day) ?? { scripts: 0, todos: 0 };
      c[k] += 1;
      m.set(day, c);
    };
    for (const s of state.data?.scripts ?? []) if (s.deadline) bump(s.deadline, 'scripts');
    for (const t of state.data?.todos ?? []) if (t.due_date && !t.completed) bump(t.due_date, 'todos');
    return m;
  }, [state.data]);

  return (
    <CalendarGrid calendar={calendar} byDay={byDay} loading={state.loading}>
      <Agenda day={picked} today={today} data={state.data} error={state.error} />
    </CalendarGrid>
  );
}

function Agenda({ day, today, data, error }: { day: string; today: string; data: CalendarData | null; error: string | null }) {
  const scripts = (data?.scripts ?? []).filter((s) => s.deadline === day);
  const todos = (data?.todos ?? []).filter((t) => t.due_date === day);
  if (!data) return error ? <div className="sv-banner error">{error}</div> : <SkeletonRows rows={2} />;
  const canAdd = day >= today;
  const items: DayItem[] = [
    ...scripts.map((s): DayItem => ({ kind: 'script', id: s.id, title: s.title, status: s.status, href: `/scripts/library/${s.id}` })),
    ...todos.map((t): DayItem => ({ kind: 'todo', id: t.id, title: t.text, completed: t.completed, priority: t.priority, href: '/scripts/todos' })),
  ];
  return (
    <DayGroups items={items} late={!canAdd} empty={canAdd ? 'Nothing planned. A free day to write.' : 'Nothing was planned for this day.'}
      actions={canAdd && (
        <>
          <Link className="sv-btn sv-btn-primary" to={`/scripts/library/new?date=${day}`}><Plus size={16} weight="bold" aria-hidden="true" /> Add script</Link>
          <Link className="sv-btn sv-btn-ghost" to={`/scripts/todos?new=${day}`}><Plus size={16} weight="bold" aria-hidden="true" /> Add to-do</Link>
        </>
      )} />
  );
}
