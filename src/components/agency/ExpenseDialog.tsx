import { useState, type FormEvent } from 'react';
import type { AgencyFinanceApi, Expense, ExpenseInput, ExpenseKind } from '../../services/agency';
import { localToday } from '../../services/scriptsApi';
import { formatDay, toast } from '../scripts/util';
import { Modal } from '../workspace/ui';
import { formatWhen } from './format';
import { readRupees, WHAT_LABEL, WHATS } from './money';
import { ScriptPicker, type PickedScript } from './ScriptPicker';
import { useSend } from './useSend';

/** What a new expense starts with. */
export interface ExpenseStart { date?: string; user?: string; script?: PickedScript }

/** One expense: how much, when and what for. The client and the script are optional. */
export function ExpenseDialog({ api, expense, start = {}, clients, onSave, onDelete, onClose }: {
  api: AgencyFinanceApi; /** Null for a new one. */ expense: Expense | null; start?: ExpenseStart; clients: { id: string; username: string; shared: boolean }[];
  onSave: (input: ExpenseInput) => Promise<unknown>; onDelete: () => Promise<unknown>; onClose: () => void;
}) {
  const today = localToday();
  const [amount, setAmount] = useState(expense ? String(expense.amount) : '');
  const [date, setDate] = useState(expense?.spent_on ?? (start.date && start.date <= today ? start.date : today));
  const [what, setWhat] = useState<ExpenseKind>(expense?.what ?? 'travel');
  const [user, setUser] = useState(expense?.user_id ?? start.script?.user_id ?? start.user ?? '');
  const [script, setScript] = useState<PickedScript | null>(expense?.script_id ? { ...expense, user_id: expense.user_id ?? '', deadline: null } : start.script ?? null);
  const [note, setNote] = useState(expense?.note ?? '');
  const [sure, setSure] = useState(false);
  const { busy, error, setError, send } = useSend(onClose);
  const [saved, setSaved] = useState(0); // how many were added with Save and add another
  const names = new Map(clients.map((c) => [c.id, c.username]));

  const input = (): ExpenseInput | null => {
    const n = readRupees(amount);
    if (!n) { setError(n === undefined ? 'Enter whole rupees, like 4500.' : 'Enter the amount.'); return null; }
    const place = { user_id: user || null, script_id: script?.script_id ?? null };
    const moved = !expense || place.user_id !== expense.user_id || place.script_id !== expense.script_id;
    return { amount: n, spent_on: date, what, note: note.trim(), ...(moved && place) };
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const v = input();
    if (v) void send(() => onSave(v).then(() => toast('Expense saved')));
  };
  const another = (form: HTMLFormElement | null) => {
    const v = form?.reportValidity() ? input() : null;
    if (!v) return;
    void send(() => onSave(v), () => {
      setAmount(''); setNote(''); setScript(null); setSaved((n) => n + 1);
      form?.querySelector('input')?.focus();
    });
  };

  return (
    <Modal title={expense ? 'Edit expense' : 'Add expense'} onClose={onClose}>
      <form className="sv ag-member ag-expense" onSubmit={submit}>
        <label className="sv-field"><span className="caption-3">Amount (₹)</span><input className="sv-input" inputMode="numeric" autoFocus autoComplete="off" maxLength={14} value={amount} onChange={(e) => { setAmount(e.target.value); setError(''); }} /></label>
        <label className="sv-field"><span className="caption-3">Date</span><input className="sv-input" type="date" required max={today} value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <fieldset className="is-wide ag-what">
          <legend className="caption-3">What for</legend>
          {WHATS.map((w) => <label key={w}><input type="radio" name="what" checked={what === w} onChange={() => setWhat(w)} />{WHAT_LABEL[w]}</label>)}
        </fieldset>
        <label className="sv-field is-wide"><span className="caption-3">Client (optional)</span>
          <select className="sv-select" value={user} onChange={(e) => { setUser(e.target.value); if (script && script.user_id !== e.target.value) setScript(null); }}>
            <option value="">No client (General)</option>
            {clients.filter((c) => c.shared || c.id === expense?.user_id).map((c) => <option key={c.id} value={c.id}>{c.username}</option>)}
          </select>
        </label>
        <div className="sv-field is-wide"><span className="caption-3">Script (optional)</span>
          {script ? <div className="ag-found"><span><strong>{script.title}</strong><small>{[names.get(script.user_id), script.deadline && formatDay(script.deadline)].filter(Boolean).join(', ')}</small></span><button type="button" className="btn btn-secondary" onClick={() => setScript(null)}>Change</button></div>
            : <ScriptPicker api={api} names={names} user={user} date={date} onPick={(s) => { setScript(s); setUser(s.user_id); }} />}
          {expense?.title && !expense.script_id && !script && <small>This was for “{expense.title}”, which is no longer there.</small>}
        </div>
        <label className="sv-field is-wide"><span className="caption-3">Note (optional)</span><input className="sv-input" autoComplete="off" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></label>
        {expense && <p className="is-wide">Last changed by {expense.changed_by}, {formatWhen(expense.version)}.</p>}
        {saved > 0 && !error && <p className="is-wide" role="status">{saved === 1 ? 'Saved. Enter the next one.' : `${saved} saved. Enter the next one.`}</p>}
        {error && <div className="sv-banner error is-wide" role="alert">{error}</div>}
        <div className="ag-confirm-actions is-wide">
          {expense && <button type="button" className="btn btn-secondary ag-money-delete" disabled={busy} onClick={() => (sure ? void send(() => onDelete().then(() => toast('Expense deleted'))) : setSure(true))}>{sure ? 'Yes, delete it' : 'Delete'}</button>}
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>{saved ? 'Done' : 'Cancel'}</button>
          {!expense && <button type="button" className="btn btn-secondary" disabled={busy} onClick={(e) => another(e.currentTarget.form)}>Save and add another</button>}
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </Modal>
  );
}
