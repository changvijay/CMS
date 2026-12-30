import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowsClockwise, CaretRight } from '@phosphor-icons/react';
import type { AgencyFinanceApi, FinanceHome, MoneyEntry } from '../../services/agency';
import CalendarGrid from '../scripts/CalendarGrid';
import { SkeletonRows } from '../scripts/shared';
import { useCalendar } from '../scripts/useCalendar';
import { formatDay } from '../scripts/util';
import { TableSkeleton } from '../Skeleton';
import { count, entryKey, monthName, owedWords, rupees, shortRupees, totalsOf } from './money';
import { MoneyFlow, type MoneyAsk } from './MoneyFlow';
import { HOME_KEY, moneyCalendarKey } from './moneyMemory';
import { ExpenseRow, MoneyTotals, PaidTag } from './moneyParts';
import { LoadError } from './parts';
import { forgetAgencyData, rememberAgencyData, useAgencyData } from './useAgencyData';
import { useSaves } from './useSaves';

interface Props { api: AgencyFinanceApi; onSessionEnd: () => void }

/** The money of the agency: a calendar of what was spent each day, what came, and who still has to pay. */
export function FinancePage({ api, onSessionEnd }: Props) {
  const [params] = useSearchParams();
  const day = params.get('day') ?? '';
  const calendar = useCalendar('month', { follow: true, ...(/^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(day) && { start: day }) });
  // One request opens the page: the calendar comes along and is remembered for the part below.
  const load = async (): Promise<FinanceHome> => {
    const { calendar: month, ...home } = await api.load(calendar.from, calendar.to);
    rememberAgencyData(moneyCalendarKey(month.from, month.to), month);
    return home;
  };
  const { loading, data, error, retry } = useAgencyData(HOME_KEY, load, onSessionEnd, { remember: true });
  if (loading) return <TableSkeleton rows={6} />;
  if (error || !data) return <LoadError message={error ?? 'Something went wrong.'} onRetry={retry} />;
  return <Dashboard home={data} calendar={calendar} api={api} onSessionEnd={onSessionEnd} onChanged={retry} onRefresh={() => { forgetAgencyData('finance'); retry(); }} />;
}

/** Which client the calendar shows; expenses without one can be chosen too. */
const GENERAL = 'general';

function Dashboard({ home, calendar, api, onSessionEnd, onChanged, onRefresh }: Props & { home: FinanceHome; calendar: ReturnType<typeof useCalendar>; /** Shows what a save left in memory. */ onChanged: () => void; onRefresh: () => void }) {
  const { clients, general } = home;
  const { picked, today, from, to } = calendar;
  const [params, setParams] = useSearchParams();
  const all = params.get('month') === 'all';
  const [only, setOnly] = useState('');
  const [ask, setAsk] = useState<MoneyAsk | null>(null);
  const inOrder = useSaves(onSessionEnd);
  const month = useAgencyData(moneyCalendarKey(from, to), () => api.calendar(from, to), onSessionEnd, { remember: true });
  const dayBox = useRef<HTMLElement>(null);

  // The address keeps the day, so Back returns to it.
  useEffect(() => { setParams((p) => { if (picked === today) p.delete('day'); else p.set('day', picked); return p; }, { replace: true }); }, [picked, today, setParams]);

  const names = new Map(clients.map((c) => [c.id, c.username]));
  const mine = <T extends { user_id: string | null }>(list: T[] = []) => (only ? list.filter((x) => (x.user_id ?? GENERAL) === only) : list);
  const expenses = mine(month.data?.expenses);
  const scripts = mine(month.data?.scripts);
  const days = new Map<string, { spent: number; scripts: number }>();
  const add = (day: string, spent: number, n: number) => { const d = days.get(day) ?? { spent: 0, scripts: 0 }; days.set(day, { spent: d.spent + spent, scripts: d.scripts + n }); };
  expenses.forEach((x) => add(x.spent_on, x.amount, 0));
  scripts.forEach((s) => add(s.deadline ?? '', 0, 1));
  const cell = (day: string) => {
    const d = days.get(day);
    return {
      about: d ? `${d.spent ? `, ${rupees(d.spent)} spent` : ''}${d.scripts ? `, ${count(d.scripts, 'script')}` : ''}` : '',
      content: d && <span className="ag-day" aria-hidden="true">{d.spent > 0 && <><b>{rupees(d.spent)}</b><b className="is-short">{shortRupees(d.spent)}</b></>}{d.scripts > 0 && <small>{d.scripts}<span> {d.scripts === 1 ? 'script' : 'scripts'}</span></small>}</span>,
    };
  };
  const pick = (day: string) => {
    calendar.setPicked(day);
    // On a phone the day is below the calendar.
    requestAnimationFrame(() => { const box = dayBox.current; if (box && box.getBoundingClientRect().top > window.innerHeight * 0.75) box.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
  };

  const shown = all ? 'all' : calendar.month;
  const sums = clients.map((client) => ({ client, ...totalsOf([client], shown) }));
  const without = totalsOf([{ months: general, owed: [] }], shown).spent;
  const owing = sums.filter((s) => s.due > 0).sort((a, b) => b.due - a.due);
  const dayExpenses = expenses.filter((x) => x.spent_on === picked);
  const dayScripts = scripts.filter((s) => s.deadline === picked);
  const spent = dayExpenses.reduce((n, x) => n + x.amount, 0);
  const setAll = (on: boolean) => setParams((p) => { if (on) p.set('month', 'all'); else p.delete('month'); return p; }, { replace: true });
  const clientLink = (id: string) => ({ to: `/agency/finance/clients/${id}?month=${shown}`, state: { back: `/agency/finance?${params}` } });
  const open = (entry: MoneyEntry) => setAsk({ what: 'script', entry });
  const changed = () => { onChanged(); month.retry(); };

  return (
    <div className="sv ag-team ag-money">
      <header className="ag-team-top">
        <h1>Finance</h1>
        <p>Only Finance and the admin can open this page.</p>
        <div className="sv-seg" role="group" aria-label="Totals of">
          <button type="button" className={all ? '' : 'active'} aria-pressed={!all} onClick={() => setAll(false)}>{monthName(calendar.month)}</button>
          <button type="button" className={all ? 'active' : ''} aria-pressed={all} onClick={() => setAll(true)}>All months</button>
        </div>
        <button type="button" className="btn btn-secondary" onClick={onRefresh} title="Load the latest amounts"><ArrowsClockwise size={16} aria-hidden="true" /> Refresh</button>
      </header>
      <MoneyTotals totals={totalsOf([...clients, { months: general, owed: [] }], shown)} month={shown} />

      <div className="ag-money-cal">
        <CalendarGrid calendar={{ ...calendar, setPicked: pick }} byDay={new Map()} loading={month.loading} cell={cell} tools={(
          <select className="sv-select" aria-label="Show calendar of" value={only} onChange={(e) => setOnly(e.target.value)}>
            <option value="">All clients</option>
            {clients.map((c) => <option key={c.id} value={c.id}>{c.username}</option>)}
            <option value={GENERAL}>General (no client)</option>
          </select>
        )} />
        <section className="ag-plist" aria-label="Chosen day" ref={dayBox}>
          <header>
            <div><h2>{formatDay(picked, { weekday: 'long', day: 'numeric', month: 'long' })}</h2><p>{spent ? `${rupees(spent)} spent` : 'Nothing spent'}</p></div>
            <button type="button" className="btn btn-primary" onClick={() => setAsk({ what: 'expense', expense: null, start: { date: picked, user: clients.some((c) => c.id === only && c.shared) ? only : '' } })}>Add expense</button>
          </header>
          {month.loading ? <SkeletonRows rows={3} /> : month.error ? <p role="alert">{month.error} <button type="button" className="sv-link" onClick={month.retry}>Try again</button></p> : (
            <>
              <ul>{dayExpenses.map((x) => <ExpenseRow key={x.id} expense={x} about={[x.title, x.user_id ? names.get(x.user_id) : 'General'].filter(Boolean).join(' · ')} onEdit={() => setAsk({ what: 'expense', expense: x })} />)}</ul>
              <h3>Scripts of this day <small>{dayScripts.length}</small></h3>
              {dayScripts.length ? (
                <ul>{dayScripts.map((s) => (
                  <li key={entryKey(s)}><button type="button" className="ag-money-row is-script" onClick={() => open(s)}><span><strong>{s.title}</strong><small>{names.get(s.user_id)}{s.spent > 0 && ` · ${rupees(s.spent)} spent`}</small></span><PaidTag entry={s} /></button></li>
                ))}</ul>
              ) : <p>No scripts on this day.</p>}
            </>
          )}
        </section>
      </div>

      <div className="ag-money-grid">
        <section className="ag-plist" aria-label="Not paid yet">
          <h2>Not paid yet <small>{owing.length}</small></h2>
          {!owing.length && <p>Nothing to come. Click a script or a client to enter what they pay.</p>}
          {owing.map(({ client, due }) => (
            <Link key={client.id} className="ag-owes" {...clientLink(client.id)}><span><strong>{client.username}</strong><small>{owedWords(client.owed)}</small></span><b>{rupees(due)}</b><CaretRight size={16} aria-hidden="true" /></Link>
          ))}
        </section>
        <section className="ag-plist" aria-label="All clients">
          <h2>All clients <small>{clients.length}</small></h2>
          {!clients.length && <p>Clients appear here once they are shared with your agency.</p>}
          <table className="ag-money-table is-clients">
            <thead><tr><th scope="col">Client</th><th scope="col">Spent</th><th scope="col">Came</th><th scope="col">To come</th></tr></thead>
            <tbody>
              {sums.map(({ client, spent: cost, came, due }) => (
                <tr key={client.id}>
                  <th scope="row"><Link {...clientLink(client.id)}>{client.username}</Link>{!client.shared && <small>No longer shared</small>}</th>
                  <td>{rupees(cost)}</td><td className="is-came">{rupees(came)}</td><td className={due ? 'is-due' : ''}>{rupees(due)}</td>
                </tr>
              ))}
              <tr><th scope="row">General<small>Expenses without a client</small></th><td>{rupees(without)}</td><td /><td /></tr>
            </tbody>
          </table>
        </section>
      </div>
      <MoneyFlow ask={ask} setAsk={setAsk} api={api} clients={clients} inOrder={inOrder} onEntry={changed}
        onExpense={(_, after) => { changed(); if (after && ask?.what === 'expense' && !ask.back && after.spent_on !== picked) calendar.goTo(after.spent_on); }} />
    </div>
  );
}
