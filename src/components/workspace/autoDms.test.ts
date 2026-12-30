import { expect, it } from 'vitest';
import type { AutoDmAccount } from '../../services/api';
import { monthName, sumOf } from './autoDms';

it('adds up accounts for one month and treats a missing month as 0', () => {
  const accounts: AutoDmAccount[] = [{ id: '1', name: 'a', months: { '2026-12': { sent: 3, failed: 1 } } }, { id: '2', name: 'b', months: {} }, { id: '3', name: 'c', months: { '2026-12': { sent: 4, failed: 0 } } }];
  expect([sumOf(accounts, '2026-12'), sumOf(accounts, '2026-12', 'failed'), sumOf(accounts, '2026-11')]).toEqual([7, 1, 0]);
  expect(monthName('2026-12')).toBe('Dec 2026');
});
