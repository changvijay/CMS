import { describe, expect, it } from 'vitest';
import { listBy, stubOf, weekOf } from './listView';

describe('the script list', () => {
  it('says how late or how soon a script is, deeper red the later', () => {
    const of = (deadline: string | null, status: 'not_started' | 'completed' = 'not_started') => { const s = stubOf({ deadline, status }, '2026-12-27'); return `${s.big} ${s.small} ${s.heat}`; };
    expect(['2026-12-26', '2026-12-20', '2026-12-19', '2026-12-06', '2026-12-05'].map((d) => of(d)))
      .toEqual(['1 day late heat-1', '7 days late heat-1', '8 days late heat-2', '21 days late heat-2', '22 days late heat-3']);
    expect(['2026-12-27', '2026-12-28', '2027-01-03', null].map((d) => of(d))).toEqual(['0 due today heat-week', '1 day left heat-week', '7 days left heat-plain', '– no date heat-plain']);
    expect(of('2026-12-01', 'completed')).toBe('✓ done heat-done');
  });

  it('puts scripts in weeks from Sunday, finished ones by their last change', () => {
    expect(weekOf({ deadline: '2026-12-26' })).toBe('2026-12-20');
    expect(weekOf({ deadline: '2026-12-27' })).toBe('2026-12-27');
    expect(weekOf({ deadline: '2026-11-01', updated: '2027-01-01' })).toBe('2026-12-27');
    expect(weekOf({ deadline: null })).toBeNull();
  });

  it('groups by week instead of by user when one user is chosen', () => {
    expect([listBy({ by: 'user', sort: 'latest' }, ''), listBy({ by: 'user', sort: 'latest' }, '3'), listBy({ by: 'none', sort: 'latest' }, '3')]).toEqual(['user', 'date', 'none']);
  });
});
