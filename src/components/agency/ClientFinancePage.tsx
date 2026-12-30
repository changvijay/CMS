import { useEffect, useRef, useState } from 'react';
import { useLocation, useParams, useSearchParams } from 'react-router-dom';
import { AgencySessionError, type AgencyFinanceApi, type ClientFinance, type MoneyEntry, type MoneyPatch } from '../../services/agency';
import { localToday } from '../../services/scriptsApi';
import { errorMessage } from '../../utils/errors';
import { toast } from '../scripts/util';
import { TableSkeleton } from '../Skeleton';
import { entryKey, entryName, left, monthsAfterEntry, putEntry, rupees, totalsOf } from './money';
import { EntryDialog, ReceiveDialog } from './MoneyDialogs';
import { MoneyFlow, type MoneyAsk } from './MoneyFlow';
import { noteEntry } from './moneyMemory';
import { MoneyTotals, MonthPicker, PaidTag, ReceivedList } from './moneyParts';
import { LoadError } from './parts';
import { BackLink } from './profileParts';
import { longDay } from './team';
import { useAgencyData } from './useAgencyData';
import { useSaves } from './useSaves';

interface Props { api: AgencyFinanceApi; onSessionEnd: () => void }

/** What one client pays, by month and by script, and what their scripts cost. */
export function ClientFinancePage(props: Props) {
  const { id = '' } = useParams();
  return <Load key={id} id={id} {...props} />;
}

function Load({ id, api, onSessionEnd }: Props & { id: string }) {
  const { loading, data, error, retry } = useAgencyData(`finance-client:${id}`, () => api.client(id), onSessionEnd);
  useEffect(() => { window.scrollTo(0, 0); }, []);
  if (loading) return <TableSkeleton rows={6} />;
  if (error || !data) return <LoadError message={error ?? 'Something went wrong.'} onRetry={retry} />;
  return <Money start={data} api={api} onSessionEnd={onSessionEnd} />;
}

const hasMoney = (e: MoneyEntry | null) => Boolean(e && (e.amount !== null || e.spent > 0));

function Money({ start, api, onSessionEnd }: Props & { start: ClientFinance }) {
  const { client } = start;
  const [data, setData] = useState(start);
  const now = useRef(start); // what the last save left, for a save that waits behind it
  const [params, setParams] = useSearchParams();
  const back = (useLocation().state as { back?: string } | null)?.back ?? '/agency/finance';
  const month = params.get('month') ?? localToday().slice(0, 7);
  const [dialog, setDialog] = useState<{ what: 'receive' | 'edit' | 'add'; entry: MoneyEntry | null } | null>(null);
  const [ask, setAsk] = useState<MoneyAsk | null>(null);
  const [busy, setBusy] = useState('');
  const inOrder = useSaves(onSessionEnd);
  const put = (next: ClientFinance) => { now.current = next; setData(next); };

  /** Shows a saved entry here, without loading again. */
  const show = (before: MoneyEntry | null, after: MoneyEntry | null) => {
    const d = now.current;
    const next = { ...d, months: monthsAfterEntry(d.months, before, after) };
    if ((after ?? before)?.kind === 'month') next.monthly = putEntry(d.monthly, before, after).sort((a, b) => (b.month ?? '').localeCompare(a.month ?? ''));
    else {
      next.scripts = putEntry(d.scripts, before, after).filter(hasMoney);
      next.script_due = d.script_due + (after ? left(after) : 0) - (before ? left(before) : 0);
      next.total = d.total + Number(hasMoney(after)) - Number(hasMoney(before));
    }
    put(next);
  };
  const done = (before: MoneyEntry | null, after: MoneyEntry | null) => { noteEntry(before, after); show(before, after); };
  const current = (e: MoneyEntry) => now.current.monthly.find((x) => entryKey(x) === entryKey(e)) ?? e;
  const save = (entry: MoneyEntry, patch: (e: MoneyEntry) => MoneyPatch) => inOrder(async () => { const e = current(entry); done(e, await api.save(e, patch(e))); });
  const add = (patch: MoneyPatch) => inOrder(async () => { done(null, await api.addMonth(client.id, patch)); toast('Month added'); });
  const remove = (entry: MoneyEntry) => inOrder(async () => { const e = current(entry); await api.remove(e); done(e, null); toast('Entry deleted'); });
  const attempt = async (key: string, job: () => Promise<unknown>) => {
    setBusy(key);
    try { await job(); } catch (err) { if (!(err instanceof AgencySessionError)) toast(errorMessage(err, 'Could not save.'), 'error'); }
    setBusy('');
  };
  const markPaid = (entry: MoneyEntry) => attempt(entryKey(entry), async () => {
    await save(entry, (e) => ({ received: [...e.received, { amount: left(e), date: localToday() }] }));
    toast(`${entryName(entry)} is paid`);
  });
  const more = () => attempt('more', () => inOrder(async () => {
    const d = now.current;
    const page = await api.clientScripts(client.id, Math.floor(d.scripts.length / 20) + 1);
    const have = new Set(d.scripts.map(entryKey));
    put({ ...d, total: page.total, scripts: [...d.scripts, ...page.scripts.filter((s) => !have.has(entryKey(s)))] });
  }));

  const { monthly, scripts, months, total, script_due: scriptDue, other_spent: other } = data;
  const totals = totalsOf([{ months, owed: monthly }], month);
  const first = dialog?.entry;
  return (
    <div className="sv ag-team ag-money">
      <header className="ag-team-top">
        <BackLink to={back}>Finance</BackLink>
        <h1>{client.username}</h1>
        <p>{client.shared ? '' : 'No longer shared with your agency. What was entered stays here.'}</p>
        <MonthPicker months={months.map((m) => m.month)} value={month} onChange={(m) => setParams({ month: m }, { replace: true, state: { back } })} />
        {client.shared && <button type="button" className="btn btn-primary" onClick={() => setAsk({ what: 'expense', expense: null, start: { user: client.id } })}>Add expense</button>}
      </header>
      <MoneyTotals totals={{ ...totals, due: totals.due + scriptDue }} month={month} />

      <section className="ag-plist" aria-label="Monthly payments">
        <header><h2>Monthly payments</h2>{client.shared && <button type="button" className="btn btn-primary" onClick={() => setDialog({ what: 'add', entry: null })}>Add a month</button>}</header>
        {monthly.length ? (
          <table className="ag-money-table is-months">
            <thead><tr><th scope="col">Month</th><th scope="col">Client pays</th><th scope="col">Received</th><th scope="col">To come</th><th scope="col">Status</th><td /></tr></thead>
            <tbody>
              {monthly.map((e) => (
                <tr key={entryKey(e)}>
                  <th scope="row">{entryName(e)}</th>
                  <td data-label="Client pays">{rupees(e.amount ?? 0)}</td>
                  <td data-label="Received">{e.received.length ? <ReceivedList entry={e} /> : <small>Nothing yet</small>}</td>
                  <td data-label="To come" className={left(e) ? 'is-due' : ''}>{rupees(left(e))}</td>
                  <td data-label="Status"><PaidTag entry={e} /></td>
                  <td><span className="ag-money-do">
                    {left(e) > 0 && <button type="button" className="btn btn-secondary" disabled={Boolean(busy)} onClick={() => setDialog({ what: 'receive', entry: e })}>Add amount received</button>}
                    {left(e) > 0 && <button type="button" className="btn btn-primary" disabled={Boolean(busy)} onClick={() => void markPaid(e)}>{busy === entryKey(e) ? 'Saving…' : 'Mark paid'}</button>}
                    <button type="button" className="btn btn-secondary" aria-label={`Edit ${entryName(e)}`} disabled={Boolean(busy)} onClick={() => setDialog({ what: 'edit', entry: e })}>Edit</button>
                  </span></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p>No monthly payments. Add a month if this client pays by the month.</p>}
      </section>

      <section className="ag-plist" aria-label="Script payments">
        <header>
          <div><h2>Scripts with money entered <small>{total}</small></h2><p>Click a script to see its expenses and payment.{other > 0 && ` ${rupees(other)} more was spent for this client without a script.`}</p></div>
          {client.shared && <button type="button" className="btn btn-primary" onClick={() => setAsk({ what: 'find', user: client.id })}>Add script payment</button>}
        </header>
        {scripts.length ? (
          <table className="ag-money-table is-scripts">
            <thead><tr><th scope="col">Script</th><th scope="col">Spent</th><th scope="col">Client pays</th><th scope="col">To come</th><th scope="col">Status</th></tr></thead>
            <tbody>
              {scripts.map((e) => (
                <tr key={entryKey(e)}>
                  <th scope="row"><button type="button" onClick={() => setAsk({ what: 'script', entry: e })}>{entryName(e)}</button><small>{e.deadline ? `Due ${longDay(e.deadline)}` : e.script_id ? 'No date' : client.shared ? 'Script deleted by the client' : ''}</small></th>
                  <td data-label="Spent">{rupees(e.spent)}</td>
                  <td data-label="Client pays">{e.amount === null ? <small>Not entered</small> : rupees(e.amount)}</td>
                  <td data-label="To come" className={left(e) ? 'is-due' : ''}>{rupees(left(e))}</td>
                  <td data-label="Status"><PaidTag entry={e} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p>Nothing entered for a script yet.</p>}
        {scripts.length < total && <p><button type="button" className="btn btn-secondary" disabled={Boolean(busy)} onClick={() => void more()}>{busy === 'more' ? 'Loading…' : 'Show more'}</button></p>}
      </section>

      {dialog?.what === 'receive' && first && <ReceiveDialog entry={first} client={client.username} onClose={() => setDialog(null)} onSave={(patch) => save(first, () => patch).then(() => toast('Amount received saved'))} />}
      {dialog?.what === 'edit' && first && <EntryDialog entry={first} client={client.username} onClose={() => setDialog(null)} onDelete={() => remove(first)} onSave={(patch) => save(first, () => patch).then(() => toast('Saved'))} />}
      {dialog?.what === 'add' && <EntryDialog entry={null} client={client.username} onClose={() => setDialog(null)} onSave={add} />}
      {/* An expense can bring a script into the list, so the client is loaded again after one. */}
      <MoneyFlow ask={ask} setAsk={setAsk} api={api} clients={[client]} inOrder={inOrder} onEntry={show} onExpense={() => void inOrder(async () => put(await api.client(client.id))).catch(() => {})} />
    </div>
  );
}
