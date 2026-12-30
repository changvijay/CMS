import { useState } from 'react';
import { AgencySessionError, type Expense, type MoneyEntry } from '../../services/agency';
import { localToday } from '../../services/scriptsApi';
import { errorMessage } from '../../utils/errors';
import { formatDay, toast } from '../scripts/util';
import { monthName, PAID_LABEL, paidState, readRupees, rupees, WHAT_LABEL, type Totals } from './money';

/** The parts the two finance pages share. */

export const PaidTag = ({ entry }: { entry: Pick<MoneyEntry, 'amount' | 'received'> }) => { const s = paidState(entry); return <span className={`ag-paid is-${s}`}>{PAID_LABEL[s]}</span>; };

export const ReceivedList = ({ entry }: { entry: MoneyEntry }) => <>{entry.received.map((r, i) => <span key={i} className="ag-got">{rupees(r.amount)} <small>on {formatDay(r.date)}</small></span>)}</>;

/** One expense in a list; clicking it opens it. */
export const ExpenseRow = ({ expense: x, about, onEdit }: { expense: Expense; about: string; onEdit: () => void }) => (
  <li><button type="button" className="ag-money-row" aria-label={`Edit ${WHAT_LABEL[x.what]}, ${rupees(x.amount)}, ${about}`} onClick={onEdit}>
    <span><strong>{WHAT_LABEL[x.what]}</strong><small>{[about, x.note].filter(Boolean).join(' · ')}</small></span><b>{rupees(x.amount)}</b><i>Edit</i>
  </button></li>
);

export function MoneyTotals({ totals, month }: { totals: Totals; month: string }) {
  const when = month === 'all' ? 'All months' : `In ${monthName(month)}`;
  return (
    <dl className="ag-money-totals">
      <div className="is-spent"><dt>Spent</dt><dd>{rupees(totals.spent)}</dd><dd>{when}</dd></div>
      <div className="is-came"><dt>Came</dt><dd>{rupees(totals.came)}</dd><dd>{when}</dd></div>
      <div className="is-due"><dt>To come</dt><dd>{rupees(totals.due)}</dd><dd>Everything still owed, from any month</dd></div>
    </dl>
  );
}

/** The months that have money in them, and always this month. */
export function MonthPicker({ months, value, onChange }: { months: string[]; value: string; onChange: (month: string) => void }) {
  const list = [...new Set([localToday().slice(0, 7), ...(value === 'all' ? [] : [value]), ...months])].sort().reverse();
  return (
    <label className="ag-month">Month
      <select className="sv-select" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="all">All months</option>
        {list.map((m) => <option key={m} value={m}>{monthName(m)}</option>)}
      </select>
    </label>
  );
}

/** A box that saves by itself when you leave it. What you typed stays in it when it can't be saved. */
export function RupeesInput({ label, value, onSave }: { label: string; value: number | null; onSave: (v: number | null) => Promise<unknown> }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  const saved = value === null ? '' : rupees(value);

  async function leave() {
    if (draft === null) return;
    const next = readRupees(draft);
    if (next === undefined) { setBad(true); return toast('Enter whole rupees, like 4500.', 'error'); }
    if (next === value) return setDraft(null);
    try {
      await onSave(next);
      setDraft((d) => (d === draft ? null : d));
      setBad(false);
    } catch (err) {
      setBad(true);
      if (!(err instanceof AgencySessionError)) toast(errorMessage(err, 'Could not save.'), 'error');
    }
  }
  return (
    <input className="sv-input" type="text" inputMode="numeric" autoComplete="off" maxLength={14} aria-label={label} aria-invalid={bad || undefined}
      placeholder="Not entered" value={draft ?? saved}
      onChange={(e) => { setDraft(e.target.value); setBad(false); }} onBlur={() => void leave()} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
  );
}
