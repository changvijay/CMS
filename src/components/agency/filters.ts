import type { AgencyAccount } from '../../services/agency';
import { daysAgo } from './format';

const range = (from: number, to: number, step: number) => Array.from({ length: (to - from) / step + 1 }, (_, i) => from + i * step);
/** 1K, then 10K, 15K, every 10K to 100K, and every 50K to 1M. */
export const MILESTONES = [1000, 10000, 15000, ...range(20000, 100000, 10000), ...range(150000, 1000000, 50000)];
export const QUIET_DAYS = [7, 14, 30, 60];

export type FilterId = 'all' | 'milestone' | 'quiet' | 'slow';

/** The milestone an account is about to reach (at most 5% to go) or has just passed (at most 2% ago), or null. */
export function nearMilestone(followers: number | null): number | null {
  if (followers === null) return null;
  const near = MILESTONES.filter((m) => followers >= m * 0.95 && followers <= m * 1.02);
  return near.length ? near.reduce((a, b) => (Math.abs(b - followers) < Math.abs(a - followers) ? b : a)) : null;
}

/** The next milestone and how far the account is from the last one to it, 0 to 1. Null past the last milestone. */
export function nextMilestone(followers: number): { at: number; done: number } | null {
  const at = MILESTONES.find((m) => m > followers);
  if (!at) return null;
  const from = MILESTONES[MILESTONES.indexOf(at) - 1] ?? 0;
  return { at, done: (followers - from) / (at - from) };
}

const quietFor = (a: AgencyAccount) => (a.last_post_at ? daysAgo(a.last_post_at) : 0);
const distance = (a: AgencyAccount) => {
  const at = nearMilestone(a.followers);
  return at === null ? Infinity : Math.abs(at - (a.followers ?? 0)) / at;
};

/** The accounts of one filter, the most urgent first. `value` is the milestone (0 = any) or the number of days. */
export function applyFilter(accounts: AgencyAccount[], filter: FilterId, value: number): AgencyAccount[] {
  if (filter === 'milestone') {
    return accounts.filter((a) => { const at = nearMilestone(a.followers); return at !== null && (!value || at === value); }).sort((a, b) => distance(a) - distance(b));
  }
  if (filter === 'quiet') return accounts.filter((a) => quietFor(a) >= value).sort((a, b) => quietFor(b) - quietFor(a));
  if (filter === 'slow') return accounts.filter((a) => a.reach?.state === 'slow').sort((a, b) => (a.reach?.change ?? 0) - (b.reach?.change ?? 0));
  return accounts;
}
