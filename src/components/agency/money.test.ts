import { describe, expect, it } from 'vitest';
import type { Expense, FinanceHome, MoneyCalendar, MoneyEntry } from '../../services/agency';
import { calendarAfterEntry, calendarAfterExpense, homeAfterEntry, homeAfterExpense, left, owedWords, paidState, readRupees, rupees, shortRupees, totalsOf } from './money';

const entry = (more: Partial<MoneyEntry>): MoneyEntry => ({ id: '1', kind: 'month', user_id: '1', month: '2026-11', script_id: null, title: null, deadline: null, amount: 20000, spent: 0, received: [], version: 'v', changed_by: 'x', ...more });
const script = (more: Partial<MoneyEntry>) => entry({ kind: 'script', month: null, script_id: '7', title: 'Gold', amount: null, ...more });
const expense = (more: Partial<Expense>): Expense => ({ id: '5', user_id: '1', script_id: '7', title: 'Gold', spent_on: '2026-12-08', amount: 1500, what: 'travel', note: '', version: 'v', changed_by: 'x', ...more });

describe('money', () => {
  it('reads and writes rupees', () => {
    expect(rupees(122500)).toBe('₹1,22,500');
    expect(['₹1,22,500', ' 4500 ', '4500.00', '', '0', '1.5', '-5', 'abc', '123456789'].map(readRupees)).toEqual([122500, 4500, 4500, null, 0, undefined, undefined, undefined, undefined]);
  });

  it('knows what is paid', () => {
    const states = [entry({ amount: null }), entry({}), entry({ received: [{ amount: 12000, date: '2026-12-03' }] }), entry({ received: [{ amount: 20000, date: '2026-12-03' }] })];
    expect(states.map(paidState)).toEqual(['none', 'unpaid', 'partial', 'paid']);
    expect(states.map(left)).toEqual([0, 20000, 8000, 0]);
    expect(owedWords([entry({}), entry({}), script({})])).toBe('2 months, 1 script');
  });

  it('writes short amounts for a phone', () => {
    expect([950, 1000, 1290, 18000, 150000, 25000000].map(shortRupees)).toEqual(['₹950', '₹1k', '₹1.2k', '₹18k', '₹1.5L', '₹2.5Cr']);
  });

  it('counts what is owed always, and the rest by month', () => {
    const c = { months: [{ month: '2026-12', spent: 0, came: 14500 }, { month: '2026-11', spent: 4500, came: 0 }], owed: [entry({ received: [{ amount: 12000, date: '2026-12-03' }] })] };
    expect(totalsOf([c], '2026-12')).toEqual({ spent: 0, came: 14500, due: 8000 });
    expect(totalsOf([c, c], 'all')).toEqual({ spent: 9000, came: 29000, due: 16000 });
  });

  describe('after a save, without loading again', () => {
    const home: FinanceHome = { clients: [{ id: '1', username: 'a', shared: true, months: [], owed: [entry({})] }, { id: '2', username: 'b', shared: true, months: [], owed: [] }], general: [] };
    const cal: MoneyCalendar = { from: '2026-11-29', to: '2027-01-02', scripts: [script({ deadline: '2026-12-08' })], expenses: [] };

    it('shows a new payment, a part of it, and all of it', () => {
      const none = script({ id: null }), asked = script({ amount: 6000 }), part = script({ amount: 6000, received: [{ amount: 2500, date: '2026-12-20' }] }), paid = script({ amount: 6000, received: [{ amount: 6000, date: '2026-12-20' }] });
      const one = homeAfterEntry(home, none, asked);
      expect(one.clients[0].owed).toEqual([entry({}), asked]);
      const two = homeAfterEntry(one, asked, part);
      expect([two.clients[0].months, totalsOf(two.clients, 'all').due]).toEqual([[{ month: '2026-12', spent: 0, came: 2500 }], 23500]);
      expect(homeAfterEntry(two, part, paid).clients[0].owed).toEqual([entry({})]);
      expect(homeAfterEntry(home, entry({}), null).clients[0].owed).toEqual([]);
      expect(calendarAfterEntry(cal, script({ deadline: '2026-12-08', amount: 6000 })).scripts[0].amount).toBe(6000);
    });

    it('moves an expense to another day, client or month', () => {
      const a = expense({}), general = expense({ user_id: null, script_id: null, title: null, spent_on: '2026-10-02', amount: 900 });
      const one = homeAfterExpense(home, null, a), day = calendarAfterExpense(cal, null, a);
      expect(one.clients[0].months).toEqual([{ month: '2026-12', spent: 1500, came: 0 }]);
      expect([day.expenses, day.scripts[0].spent]).toEqual([[a], 1500]);
      const two = homeAfterExpense(one, a, general), gone = calendarAfterExpense(day, a, general);
      expect([two.clients[0].months, two.general]).toEqual([[], [{ month: '2026-10', spent: 900, came: 0 }]]);
      expect([gone.expenses, gone.scripts[0].spent]).toEqual([[], 0]);
      expect(homeAfterExpense(two, general, null).general).toEqual([]);
    });
  });
});
