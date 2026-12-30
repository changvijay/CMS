import { useState, type FormEvent } from 'react';
import type { MoneyEntry, MoneyPatch } from '../../services/agency';
import { localToday } from '../../services/scriptsApi';
import { Modal } from '../workspace/ui';
import { formatWhen } from './format';
import { entryName, left, readRupees, rupees } from './money';
import { useSend } from './useSend';

const Actions = ({ busy, onClose, onDelete }: { busy: boolean; onClose: () => void; onDelete?: () => void }) => (
  <div className="ag-confirm-actions is-wide">
    {onDelete && <button type="button" className="btn btn-secondary ag-money-delete" onClick={onDelete} disabled={busy}>Delete entry</button>}
    <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
    <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
  </div>
);

/** One amount a client paid, all of it or a part. */
export function ReceiveDialog({ entry, client, onSave, onClose }: { entry: MoneyEntry; client: string; onSave: (patch: MoneyPatch) => Promise<unknown>; onClose: () => void }) {
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(localToday());
  const { busy, error, setError, send } = useSend(onClose);
  const due = left(entry);
  const save = (e: FormEvent) => {
    e.preventDefault();
    const n = readRupees(amount);
    if (!n) return setError('Enter the amount received, in whole rupees.');
    if (n > due) return setError(`Only ${rupees(due)} is left to pay.`);
    void send(() => onSave({ received: [...entry.received, { amount: n, date }] }));
  };
  return (
    <Modal title="Add amount received" onClose={onClose}>
      <form className="sv ag-member" onSubmit={save}>
        <p className="is-wide">{client}, {entryName(entry)}. <strong>{rupees(due)} left.</strong></p>
        <label className="sv-field"><span className="caption-3">Amount received (₹)</span><input className="sv-input" inputMode="numeric" autoFocus autoComplete="off" maxLength={14} value={amount} onChange={(e) => { setAmount(e.target.value); setError(''); }} /></label>
        <label className="sv-field"><span className="caption-3">Date received</span><input className="sv-input" type="date" required max={localToday()} value={date} onChange={(e) => setDate(e.target.value)} /></label>
        {error && <div className="sv-banner error is-wide" role="alert">{error}</div>}
        <Actions busy={busy} onClose={onClose} />
      </form>
    </Modal>
  );
}

/** Everything about one month. Without an entry: a new one. */
export function EntryDialog({ entry, client, onSave, onDelete, onClose }: { entry: MoneyEntry | null; client: string; onSave: (patch: MoneyPatch) => Promise<unknown>; onDelete?: () => Promise<unknown>; onClose: () => void }) {
  const today = localToday();
  const [month, setMonth] = useState(entry?.month ?? today.slice(0, 7));
  const [amount, setAmount] = useState(entry?.amount?.toString() ?? '');
  const [received, setReceived] = useState(() => (entry?.received ?? []).map((r, key) => ({ key, amount: String(r.amount), date: r.date })));
  const [sure, setSure] = useState(false);
  const { busy, error, setError, send } = useSend(onClose);
  const edit = (key: number, next: { amount?: string; date?: string }) => { setReceived((list) => list.map((r) => (r.key === key ? { ...r, ...next } : r))); setError(''); };
  const more = () => {
    const rest = (readRupees(amount) ?? 0) - received.reduce((n, r) => n + (readRupees(r.amount) ?? 0), 0);
    setReceived((list) => [...list, { key: Math.max(-1, ...list.map((r) => r.key)) + 1, amount: rest > 0 ? String(rest) : '', date: today }]);
  };
  const save = (e: FormEvent) => {
    e.preventDefault();
    const pays = readRupees(amount);
    if (pays === undefined) return setError('Enter whole rupees, like 4500.');
    if (!pays) return setError('Enter the amount.');
    const list = received.map((r) => ({ amount: readRupees(r.amount), date: r.date }));
    if (list.some((r) => !r.amount)) return setError('Enter each amount received, or remove it.');
    const paid = list.map((r) => ({ amount: r.amount as number, date: r.date }));
    if (paid.reduce((n, r) => n + r.amount, 0) > pays) return setError('More is received than the client pays. Check the amounts.');
    void send(() => onSave({ amount: pays, received: paid, month }));
  };
  if (sure && entry && onDelete) {
    return (
      <Modal title="Delete this entry?" onClose={onClose}>
        <div className="sv ag-member">
          <p className="is-wide">{entryName(entry)} of {client} and what was received for it are deleted. This can’t be undone.</p>
          {error && <div className="sv-banner error is-wide" role="alert">{error}</div>}
          <div className="ag-confirm-actions is-wide">
            <button type="button" className="btn btn-secondary" onClick={() => setSure(false)} disabled={busy}>Keep it</button>
            <button type="button" className="btn btn-secondary ag-money-delete" onClick={() => void send(onDelete)} disabled={busy}>{busy ? 'Deleting…' : 'Delete entry'}</button>
          </div>
        </div>
      </Modal>
    );
  }
  return (
    <Modal title={entry ? entryName(entry) : `Add a month for ${client}`} onClose={onClose}>
      <form className="sv ag-member" onSubmit={save}>
        <label className="sv-field"><span className="caption-3">Billing month</span><input className="sv-input" type="month" required min="2000-01" max="2099-12" value={month} onChange={(e) => { setMonth(e.target.value); setError(''); }} /></label>
        <label className="sv-field"><span className="caption-3">Client pays (₹)</span><input className="sv-input" inputMode="numeric" autoComplete="off" maxLength={14} value={amount} onChange={(e) => { setAmount(e.target.value); setError(''); }} /></label>
        <fieldset className="is-wide ag-received">
          <legend className="caption-3">Money received</legend>
          {!received.length && <p>Nothing received yet.</p>}
          {received.map((r) => (
            <div key={r.key}>
              <input className="sv-input" inputMode="numeric" autoComplete="off" maxLength={14} aria-label="Amount received" value={r.amount} onChange={(e) => edit(r.key, { amount: e.target.value })} />
              <input className="sv-input" type="date" required max={today} aria-label="Date received" value={r.date} onChange={(e) => edit(r.key, { date: e.target.value })} />
              <button type="button" className="btn btn-secondary" onClick={() => { setReceived((list) => list.filter((x) => x.key !== r.key)); setError(''); }}>Remove</button>
            </div>
          ))}
          <button type="button" className="btn btn-secondary" onClick={more}>Add amount received</button>
        </fieldset>
        {entry?.version && <p className="is-wide">Last changed by {entry.changed_by}, {formatWhen(entry.version)}.</p>}
        {error && <div className="sv-banner error is-wide" role="alert">{error}</div>}
        <Actions busy={busy} onClose={onClose} onDelete={entry?.id && onDelete ? () => setSure(true) : undefined} />
      </form>
    </Modal>
  );
}
