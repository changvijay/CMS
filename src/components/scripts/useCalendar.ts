import { useMemo, useState } from 'react';
import { localToday } from '../../services/scriptsApi';

export type CalendarView = 'week' | 'month';
const DAY_MS = 86_400_000;

const toDate = (s: string) => new Date(`${s}T00:00:00`);
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const startOfWeek = (d: Date) => addDays(d, -d.getDay());

/** The whole weeks that show a month. A week of the calendar always lies inside the month it is counted to. */
function monthDays(anchor: Date): Date[] {
  const start = startOfWeek(new Date(anchor.getFullYear(), anchor.getMonth(), 1));
  const last = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0);
  const count = Math.round((last.getTime() - start.getTime()) / DAY_MS) + 1;
  return Array.from({ length: Math.ceil(count / 7) * 7 }, (_, i) => addDays(start, i));
}

/** The state of a CalendarGrid: which week or month is open, its days, and the picked day. `from` and `to` are the dates to load: always the month, so week and month share one request. With `follow` the picked day always lies in what is shown; `start` is the day to begin with. */
export function useCalendar(initialView: CalendarView, { start = localToday(), follow = false } = {}) {
  const today = localToday();
  const [view, setShown] = useState<CalendarView>(initialView);
  const [anchor, setAnchor] = useState(() => toDate(start));
  const [picked, setPicked] = useState(start);

  const { days, from, to, label } = useMemo(() => {
    const month = monthDays(anchor);
    const range = { from: localToday(month[0]), to: localToday(month[month.length - 1]) };
    if (view === 'week') {
      const start = startOfWeek(anchor);
      const list = Array.from({ length: 7 }, (_, i) => addDays(start, i));
      const fmt = (d: Date) => d.toLocaleDateString([], { day: 'numeric', month: 'short' });
      return { ...range, days: list, label: `${fmt(list[0])} to ${fmt(list[6])}` };
    }
    const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
    return { ...range, days: month, label: first.toLocaleDateString([], { month: 'long', year: 'numeric' }) };
  }, [view, anchor]);

  const month = localToday(anchor).slice(0, 7);

  const step = (dir: number) => {
    const next = view === 'week' ? addDays(anchor, dir * 7) : new Date(anchor.getFullYear(), anchor.getMonth() + dir, 1);
    setAnchor(next);
    if (follow) setPicked(view === 'month' && localToday(next).slice(0, 7) === today.slice(0, 7) ? today : localToday(next));
  };
  const setView = (next: CalendarView) => { setShown(next); if (follow) setAnchor(toDate(picked)); };
  const showsToday = days.some((d) => localToday(d) === today) && (view === 'week' || anchor.getMonth() === toDate(today).getMonth());

  const goTo = (day: string) => { setAnchor(toDate(day)); setPicked(day); };
  const goToday = () => goTo(today);
  const isOutside = (d: Date) => view === 'month' && d.getMonth() !== anchor.getMonth();

  return { today, view, setView, picked, setPicked, days, from, to, month, label, step, showsToday, goTo, goToday, isOutside };
}
