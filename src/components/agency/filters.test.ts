import { describe, expect, it } from 'vitest';
import type { AgencyAccount } from '../../services/agency';
import { applyFilter, MILESTONES, nearMilestone, nextMilestone } from './filters';

const account = (name: string, over: Partial<AgencyAccount>) => ({ name, followers: null, last_post_at: null, reach: null, ...over }) as AgencyAccount;
const ago = (days: number) => new Date(Date.now() - days * 86400000).toISOString();
const names = (list: AgencyAccount[]) => list.map((a) => a.name);

describe('milestones', () => {
  it('run from 1K to 1M in order', () => {
    expect(MILESTONES.slice(0, 6)).toEqual([1000, 10000, 15000, 20000, 30000, 40000]);
    expect(MILESTONES).toEqual([...new Set(MILESTONES)].sort((a, b) => a - b));
    expect(MILESTONES).toEqual(expect.arrayContaining([100000, 150000, 200000]));
    expect(MILESTONES.at(-1)).toBe(1000000);
  });
  it('are near just before and just after', () => {
    expect([949, 950, 1000, 1020, 1021, null].map(nearMilestone)).toEqual([null, 1000, 1000, 1000, null, null]);
    expect(nearMilestone(960000)).toBe(950000); // near two: the closer one
  });
  it('show the way to the next one', () => {
    expect(nextMilestone(500)).toEqual({ at: 1000, done: 0.5 });
    expect(nextMilestone(12500)).toEqual({ at: 15000, done: 0.5 });
    expect(nextMilestone(1000000)).toBeNull();
  });
});

describe('filters', () => {
  it('sort by what needs attention first', () => {
    const near = [account('a', { followers: 9600 }), account('b', { followers: 9990 }), account('c', { followers: 98000 }), account('d', { followers: 5000 })];
    expect(names(applyFilter(near, 'milestone', 0))).toEqual(['b', 'c', 'a']);
    expect(names(applyFilter(near, 'milestone', 10000))).toEqual(['b', 'a']);
    const quiet = [account('a', { last_post_at: ago(9) }), account('b', { last_post_at: ago(115) }), account('c', { last_post_at: ago(2) }), account('d', {})];
    expect(names(applyFilter(quiet, 'quiet', 7))).toEqual(['b', 'a']);
    const reach = (change: number, state: 'slow' | 'expected' | 'steady') => ({ reach: { week: 1, before: 1, change, state } });
    const slow = [account('a', reach(-40, 'slow')), account('b', reach(-70, 'slow')), account('c', reach(-90, 'expected')), account('d', reach(5, 'steady'))];
    expect(names(applyFilter(slow, 'slow', 0))).toEqual(['b', 'a']);
  });
});
