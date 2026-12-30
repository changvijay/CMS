import type { Expense, FinanceHome, MoneyCalendar, MoneyEntry } from '../../services/agency';
import { calendarAfterEntry, calendarAfterExpense, homeAfterEntry, homeAfterExpense } from './money';
import { changeAgencyData, knownAgencyData } from './useAgencyData';

/** What the Finance page loaded on this visit, kept right after every save, whichever page it was made on. */

export const HOME_KEY = 'finance-home';
const CALENDARS = 'finance-calendar:';
export const moneyCalendarKey = (from: string, to: string) => `${CALENDARS}${from}:${to}`;

export function noteExpense(before: Expense | null, after: Expense | null) {
  changeAgencyData<FinanceHome>(HOME_KEY, (h) => homeAfterExpense(h, before, after));
  changeAgencyData<MoneyCalendar>(CALENDARS, (c) => calendarAfterExpense(c, before, after));
}

export function noteEntry(before: MoneyEntry | null, after: MoneyEntry | null) {
  changeAgencyData<FinanceHome>(HOME_KEY, (h) => homeAfterEntry(h, before, after));
  if (after) changeAgencyData<MoneyCalendar>(CALENDARS, (c) => calendarAfterEntry(c, after));
}

/** The scripts of a day when a loaded month has it, otherwise null. */
export const knownScripts = (day: string) => knownAgencyData<MoneyCalendar>(CALENDARS).find((c) => c.from <= day && day <= c.to)?.scripts.filter((s) => s.deadline === day) ?? null;
