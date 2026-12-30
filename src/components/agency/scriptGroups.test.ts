import { describe, expect, it } from 'vitest';
import type { AgencyUser } from '../../services/agency';
import { countScripts, groupOf, PARTS, readGroup } from './scriptGroups';

const user = (u: Partial<AgencyUser>): AgencyUser => ({ id: '1', username: 'a', scripts: 0, completed: 0, archived: 0, in_progress: 0, overdue_scripts: 0, week: 0, undated: 0, overdue_todos: 0, review: 0, changes: 0, draft: 0, ...u });

describe('script counts of the agency page', () => {
  it('puts every script in exactly one part', () => {
    const c = countScripts([user({ scripts: 97, completed: 9, archived: 9, in_progress: 4, overdue_scripts: 58, week: 7, undated: 1 }), user({ scripts: 39, overdue_scripts: 8, week: 7, undated: 2 })]);
    expect(c).toMatchObject({ total: 136, pending: 127, late: 66, week: 14, later: 44, undated: 3, completed: 9 });
    expect(PARTS.reduce((n, p) => n + c[p.id], 0)).toBe(c.total);
  });

  it('counts today and the next 6 days as this week', () => {
    const of = (deadline: string | null, status = 'not_started') => groupOf({ deadline, status }, '2026-12-27');
    expect(['2026-12-26', '2026-12-27', '2027-01-02', '2027-01-03', null].map((d) => of(d))).toEqual(['late', 'week', 'week', 'later', 'undated']);
    expect(of('2026-12-01', 'completed')).toBe('completed');
  });

  it('shows overdue scripts when the address names no known group', () => {
    expect([null, 'x', 'week', 'archived'].map(readGroup)).toEqual(['late', 'late', 'week', 'archived']);
  });
});
