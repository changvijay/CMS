import type { AgencyScriptRow, ListBy, ListSort } from '../../services/agency';
import { addDays, groupOf } from './scriptGroups';

/** How the list is grouped and sorted, remembered in this browser. */
export interface ListView { by: ListBy; sort: ListSort }

export const BY: { id: ListBy; label: string }[] = [{ id: 'user', label: 'User' }, { id: 'date', label: 'Week' }, { id: 'none', label: 'None' }];
export const SORT: { id: ListSort; label: string }[] = [
  { id: 'earliest', label: 'Earliest' }, { id: 'latest', label: 'Latest' }, { id: 'progress', label: 'In progress' }, { id: 'title', label: 'A to Z' },
];

const KEY = 'agency_list_view';

export function savedView(): ListView {
  let saved: Partial<ListView> = {};
  try { saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}; } catch { /* private mode, or not ours */ }
  return { by: BY.find((o) => o.id === saved.by)?.id ?? 'user', sort: SORT.find((o) => o.id === saved.sort)?.id ?? 'earliest' };
}
export const saveView = (v: ListView) => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* private mode */ } };

/** With one user chosen there is nothing to group by user, so their scripts go by week. */
export const listBy = (view: ListView, user: string): ListBy => (user && view.by === 'user' ? 'date' : view.by);

/** The first day of the week (from Sunday, like the calendar) a script is listed in, or null without a date. */
export function weekOf(s: Pick<AgencyScriptRow, 'deadline' | 'updated'>): string | null {
  const day = s.updated ?? s.deadline;
  return day && addDays(day, -new Date(`${day}T00:00:00Z`).getUTCDay());
}

export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/** What the stub of a ticket says: a number with words under it, and its colour. */
export function stubOf(s: Pick<AgencyScriptRow, 'status' | 'deadline'>, today: string): { big: string; small: string; heat: string } {
  const part = groupOf(s, today);
  if (part === 'completed') return { big: '✓', small: 'done', heat: 'heat-done' };
  if (!s.deadline) return { big: '–', small: 'no date', heat: 'heat-plain' };
  const n = daysBetween(today, s.deadline);
  if (n === 0) return { big: '0', small: 'due today', heat: 'heat-week' };
  if (n > 0) return { big: String(n), small: n === 1 ? 'day left' : 'days left', heat: part === 'week' ? 'heat-week' : 'heat-plain' };
  return { big: String(-n), small: n === -1 ? 'day late' : 'days late', heat: n >= -7 ? 'heat-1' : n >= -21 ? 'heat-2' : 'heat-3' };
}
