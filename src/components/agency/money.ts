import type { Expense, ExpenseKind, FinanceClient, FinanceHome, MoneyCalendar, MoneyEntry, MoneyMonths } from '../../services/agency';

/** Sums and words for money. Amounts are whole rupees. */

export type Paid = 'none' | 'unpaid' | 'partial' | 'paid';
export const PAID_LABEL: Record<Paid, string> = { none: 'Not entered', unpaid: 'Not paid', partial: 'Partially paid', paid: 'Paid' };

export const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`;

/** "₹4,500" -> 4500, empty -> null, and undefined for anything that isn't whole rupees. */
export function readRupees(text: string): number | null | undefined {
  const t = text.replace(/[₹,\s]/g, '').replace(/\.0*$/, '');
  if (!t) return null;
  return /^\d{1,8}$/.test(t) ? Number(t) : undefined;
}

export const got = (e: Pick<MoneyEntry, 'received'>) => e.received.reduce((n, r) => n + r.amount, 0);
/** Still to come. */
export const left = (e: Pick<MoneyEntry, 'received' | 'amount'>) => (e.amount === null ? 0 : Math.max(0, e.amount - got(e)));
export const paidState = (e: Pick<MoneyEntry, 'received' | 'amount'>): Paid => (e.amount === null ? 'none' : !left(e) ? 'paid' : got(e) ? 'partial' : 'unpaid');

export const monthName = (month: string) => new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
export const entryName = (e: Pick<MoneyEntry, 'month' | 'title'>) => (e.month ? monthName(e.month) : e.title ?? 'Script');
/** The same entry before and after a save: a script keeps its place also when it gets or loses its record. */
export const entryKey = (e: MoneyEntry) => (e.script_id ? `s${e.script_id}` : `${e.kind}${e.id}`);

export const WHAT_LABEL: Record<ExpenseKind, string> = { travel: 'Travel', studio: 'Studio', food: 'Food', equipment: 'Equipment', other: 'Other' };
export const WHATS = Object.keys(WHAT_LABEL) as ExpenseKind[];

/** Short enough for a day of the calendar on a phone: 950, 1.2k, 18k, 1.5L */
export function shortRupees(n: number) {
  const cut = (x: number) => String(Math.floor(x * 10) / 10);
  return `₹${n >= 1e7 ? `${cut(n / 1e7)}Cr` : n >= 1e5 ? `${cut(n / 1e5)}L` : n >= 1000 ? `${n >= 1e4 ? Math.floor(n / 1000) : cut(n / 1000)}k` : n}`;
}

const cameIn = (e: MoneyEntry | null) => (e?.received ?? []).map((r) => ({ month: r.date.slice(0, 7), spent: 0, came: r.amount }));
const spentIn = (e: Expense | null) => (e ? [{ month: e.spent_on.slice(0, 7), spent: e.amount, came: 0 }] : []);

/** The months with `before` taken out and `after` added, the latest first. */
function changeMonths(list: MoneyMonths, before: MoneyMonths, after: MoneyMonths): MoneyMonths {
  const months = new Map<string, { spent: number; came: number }>();
  const add = (all: MoneyMonths, sign: 1 | -1) => all.forEach(({ month, spent, came }) => {
    const m = months.get(month) ?? { spent: 0, came: 0 };
    months.set(month, { spent: m.spent + sign * spent, came: m.came + sign * came });
  });
  add(list, 1); add(before, -1); add(after, 1);
  return [...months].map(([month, m]) => ({ month, ...m })).filter((m) => m.spent || m.came).sort((a, b) => b.month.localeCompare(a.month));
}

export interface Totals { spent: number; came: number; due: number }
/** What was spent and received in `month` ('all' = ever), and everything still owed, whatever the month. */
export function totalsOf(clients: { months: MoneyMonths; owed: MoneyEntry[] }[], month: string): Totals {
  const t = { spent: 0, came: 0, due: 0 };
  for (const c of clients) {
    for (const m of c.months) if (month === 'all' || m.month === month) { t.spent += m.spent; t.came += m.came; }
    for (const e of c.owed) t.due += left(e);
  }
  return t;
}

// What is on the screen after a save, without asking the server again. `before` is null for something new, `after` for something deleted.

export const monthsAfterEntry = (list: MoneyMonths, before: MoneyEntry | null, after: MoneyEntry | null) => changeMonths(list, cameIn(before), cameIn(after));

/** A list of entries with `after` in it, in place of `before`. A new one goes first. */
export function putEntry(list: MoneyEntry[], before: MoneyEntry | null, after: MoneyEntry | null): MoneyEntry[] {
  const key = entryKey((after ?? before) as MoneyEntry);
  if (!after) return list.filter((e) => entryKey(e) !== key);
  return list.some((e) => entryKey(e) === key) ? list.map((e) => (entryKey(e) === key ? after : e)) : [after, ...list];
}

export function homeAfterEntry(home: FinanceHome, before: MoneyEntry | null, after: MoneyEntry | null): FinanceHome {
  const change = (c: FinanceClient): FinanceClient => {
    const owed = putEntry(c.owed, before, after).filter((e) => left(e) > 0);
    return { ...c, months: monthsAfterEntry(c.months, before, after), owed: [...owed.filter((e) => e.kind === 'month').sort((a, b) => (b.month ?? '').localeCompare(a.month ?? '')), ...owed.filter((e) => e.kind === 'script')] };
  };
  return { ...home, clients: home.clients.map((c) => (c.id === (after ?? before)?.user_id ? change(c) : c)) };
}

export const calendarAfterEntry = (cal: MoneyCalendar, after: MoneyEntry): MoneyCalendar => ({ ...cal, scripts: cal.scripts.map((e) => (entryKey(e) === entryKey(after) ? after : e)) });

const withSpent = (list: MoneyEntry[], before: Expense | null, after: Expense | null) => list.map((e) => {
  const more = (after && after.script_id === e.script_id ? after.amount : 0) - (before && before.script_id === e.script_id ? before.amount : 0);
  return e.script_id && more ? { ...e, spent: e.spent + more } : e;
});

export function homeAfterExpense(home: FinanceHome, before: Expense | null, after: Expense | null): FinanceHome {
  const months = (list: MoneyMonths, id: string | null) => changeMonths(list, spentIn(before?.user_id === id ? before : null), spentIn(after?.user_id === id ? after : null));
  return { general: months(home.general, null), clients: home.clients.map((c) => ({ ...c, months: months(c.months, c.id), owed: withSpent(c.owed, before, after) })) };
}

export function calendarAfterExpense(cal: MoneyCalendar, before: Expense | null, after: Expense | null): MoneyCalendar {
  const expenses = cal.expenses.filter((e) => e.id !== (after ?? before)?.id);
  if (after && after.spent_on >= cal.from && after.spent_on <= cal.to) expenses.push(after);
  return { ...cal, scripts: withSpent(cal.scripts, before, after), expenses: expenses.sort((a, b) => a.spent_on.localeCompare(b.spent_on) || Number(a.id) - Number(b.id)) };
}

export const count = (n: number, one: string) => (n ? `${n} ${one}${n === 1 ? '' : 's'}` : '');
/** "2 months, 1 script" */
export const owedWords = (owed: MoneyEntry[]) => {
  const months = owed.filter((e) => e.kind === 'month').length;
  return [count(months, 'month'), count(owed.length - months, 'script')].filter(Boolean).join(', ');
};
