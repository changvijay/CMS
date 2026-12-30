import { useEffect, useRef, useState } from 'react';
import { AgencySessionError, type AgencyFinanceApi, type Expense, type MoneyEntry, type MoneyPatch } from '../../services/agency';
import { localToday } from '../../services/scriptsApi';
import { errorMessage } from '../../utils/errors';
import { formatDay } from '../scripts/util';
import { SkeletonRows } from '../scripts/shared';
import { Modal } from '../workspace/ui';
import { entryName, got, left, readRupees, rupees } from './money';
import { ExpenseRow, PaidTag, RupeesInput } from './moneyParts';
import type { useSaves } from './useSaves';

/** The money of one script: every expense of it, what the client pays, and what was received. */
export function ScriptMoneyDialog({ api, entry: first, username, shared, inOrder, onEntry, onExpense, onClose }: {
  api: AgencyFinanceApi; entry: MoneyEntry; username: string; shared: boolean; inOrder: ReturnType<typeof useSaves>;
  onEntry: (before: MoneyEntry, after: MoneyEntry) => void; /** Opens the expense form; null for a new one. */ onExpense: (e: Expense | null) => void; onClose: () => void;
}) {
  const id = shared ? first.script_id : null; // a script that is gone keeps only its payment
  const [entry, setEntry] = useState(first);
  const now = useRef(first); // what the last save left, for a save that waits behind it
  const [expenses, setExpenses] = useState<Expense[] | null>(id ? null : []);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(localToday());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const put = (e: MoneyEntry) => { now.current = e; setEntry(e); };

  useEffect(() => {
    if (!id) return;
    let stale = false;
    api.script(id).then((r) => { if (!stale) { put(r.entry); setExpenses(r.expenses); } }, (err: unknown) => { if (!stale) setError(errorMessage(err, 'Could not load the expenses.')); });
    return () => { stale = true; };
  }, [api, id]);

  const save = (patch: (e: MoneyEntry) => MoneyPatch) => inOrder(async () => {
    const before = now.current;
    const after = await api.save(before, patch(before));
    put(after);
    onEntry(before, after);
  });
  const run = async (patch: (e: MoneyEntry) => MoneyPatch) => {
    setBusy(true);
    setError('');
    try { await save(patch); setAmount(''); } catch (err) { if (!(err instanceof AgencySessionError)) setError(errorMessage(err, 'Could not save.')); }
    setBusy(false);
  };
  const due = left(entry);
  const receive = () => {
    const n = readRupees(amount);
    if (!n) return setError('Enter the amount received, in whole rupees.');
    if (n > due) return setError(`Only ${rupees(due)} is left to pay.`);
    if (!date || date > localToday()) return setError('Choose a date up to today.');
    void run((e) => ({ received: [...e.received, { amount: n, date }] }));
  };

  return (
    <Modal title={entryName(entry)} onClose={onClose}>
      <div className="sv ag-box">
        <p>{username}{entry.deadline && `, deadline ${formatDay(entry.deadline)}`}{!first.script_id && '. The script was deleted by the client.'}</p>
        <dl>
          <div><dt>Spent</dt><dd>{rupees(entry.spent)}</dd></div>
          <div className="is-came"><dt>Came</dt><dd>{rupees(got(entry))}</dd></div>
          <div className="is-due"><dt>To come</dt><dd>{rupees(due)}</dd></div>
        </dl>
        {id && (
          <section aria-label="Expenses">
            <header><h3>Expenses</h3><button type="button" className="btn btn-primary" onClick={() => onExpense(null)}>Add expense</button></header>
            {expenses ? (expenses.length ? <ul>{expenses.map((x) => <ExpenseRow key={x.id} expense={x} about={formatDay(x.spent_on)} onEdit={() => onExpense(x)} />)}</ul> : <p>No expenses for this script yet.</p>) : !error && <SkeletonRows rows={2} />}
          </section>
        )}
        <section aria-label="Client payment">
          <header><h3>Client payment</h3><PaidTag entry={entry} /></header>
          <div className="ag-box-pay">
            <label className="sv-field"><span className="caption-3">Client pays (₹)</span><RupeesInput label="Client pays for this script" value={entry.amount} onSave={(v) => save(() => ({ amount: v }))} /></label>
            {entry.received.map((r, i) => (
              <p key={`${r.date}-${i}`}><span><strong>{rupees(r.amount)}</strong> received on {formatDay(r.date)}</span><button type="button" className="btn btn-secondary" disabled={busy} aria-label={`Remove ${rupees(r.amount)} received on ${formatDay(r.date)}`} onClick={() => void run((e) => ({ received: e.received.filter((_, k) => k !== i) }))}>Remove</button></p>
            ))}
            {due > 0 && (
              <div>
                <label className="sv-field"><span className="caption-3">Amount received (₹)</span><input className="sv-input" inputMode="numeric" autoComplete="off" maxLength={14} value={amount} onChange={(e) => { setAmount(e.target.value); setError(''); }} /></label>
                <label className="sv-field"><span className="caption-3">Date received</span><input className="sv-input" type="date" max={localToday()} value={date} onChange={(e) => setDate(e.target.value)} /></label>
                <button type="button" className="btn btn-secondary" disabled={busy} onClick={receive}>Add</button>
                <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void run((e) => ({ received: [...e.received, { amount: left(e), date: localToday() }] }))}>Mark paid</button>
              </div>
            )}
          </div>
        </section>
        {error && <div className="sv-banner error" role="alert">{error}</div>}
      </div>
    </Modal>
  );
}
