import type { AutoDmAccount } from '../../services/api';

export const sumOf = (accounts: AutoDmAccount[], month: string, what: 'sent' | 'failed' = 'sent') =>
  accounts.reduce((n, a) => n + (a.months[month]?.[what] ?? 0), 0);

/** "2026-12" → "Dec 2026", or "Dec" with `short`. */
export function monthName(month: string, short = false): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-IN', short ? { month: 'short' } : { month: 'short', year: 'numeric' });
}
