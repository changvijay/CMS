import { useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Eye, EyeSlash } from '@phosphor-icons/react';
import { AgencySessionError, type AgencyNote, type Gender } from '../../services/agency';
import { errorMessage } from '../../utils/errors';
import { toast } from '../scripts/util';
import { Face } from './Face';
import { formatWhen } from './format';
import type { Fact, LinkRow } from './team';

/** The parts of an employee's and a client's page. */

export const BackLink = ({ to, children }: { to: string; children: ReactNode }) => <Link to={to} className="ag-up"><ArrowLeft size={16} aria-hidden="true" />{children}</Link>;

export function ProfileHead({ name, gender, tags, info, action }: { name: string; gender: Gender | null; tags: string[]; info: { label: string; value: ReactNode }[]; action?: ReactNode }) {
  return (
    <section className="ag-profile" aria-label="Profile">
      <Face gender={gender} />
      <div>
        <header><h1>{name}</h1>{tags.map((t) => <span key={t}>{t}</span>)}{action}</header>
        <dl>{info.map((i) => <div key={i.label}><dt>{i.label}</dt><dd>{i.value}</dd></div>)}</dl>
      </div>
    </section>
  );
}

export const Numbers = ({ items }: { items: Fact[] }) => (
  <dl className="ag-totals">{items.map((n) => <div key={n.label}><dt>{n.label}</dt><dd className={n.open && n.value ? 'is-open-work' : ''}>{n.value}</dd></div>)}</dl>
);

export function LinkList({ title, rows, empty }: { title: string; rows: LinkRow[]; empty: string }) {
  return (
    <section className="ag-plist" aria-label={title}>
      <h2>{title}</h2>
      {rows.length ? (
        <ul>
          {rows.map((r) => {
            const inside = <><span><strong>{r.title}</strong><small>{r.sub}</small></span>{r.tag && <em className={r.tone ? `is-${r.tone}` : ''}>{r.tag}</em>}</>;
            return <li key={r.id}>{r.to ? <Link to={r.to}>{inside}</Link> : <div>{inside}</div>}</li>;
          })}
        </ul>
      ) : <p>{empty}</p>}
    </section>
  );
}

/** Remarks about an employee, or feedback about a client. With `onShow`, each remark says whether the employee can read it. */
export function Notes({ title, hint, prompt, addLabel, empty, notes: loaded, onAdd, onShow, subject, onSessionEnd }: {
  title: string; hint: string; prompt?: string; addLabel?: string; empty: string; notes: AgencyNote[]; subject?: string;
  onAdd?: (text: string) => Promise<AgencyNote>; onShow?: (id: string, shown: boolean) => Promise<{ shown: boolean }>; onSessionEnd: () => void;
}) {
  const [notes, setNotes] = useState(loaded);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!onAdd || !text.trim()) return;
    setBusy('add');
    setError('');
    try {
      const note = await onAdd(text);
      setNotes((list) => [note, ...list]);
      setText('');
    } catch (err) {
      if (err instanceof AgencySessionError) return onSessionEnd();
      setError(errorMessage(err, 'Could not save.'));
    }
    setBusy('');
  }
  async function show(note: AgencyNote) {
    if (!onShow) return;
    setBusy(note.id);
    try {
      const { shown } = await onShow(note.id, !note.shown);
      setNotes((list) => list.map((n) => (n.id === note.id ? { ...n, shown } : n)));
      toast(shown ? `${subject} can read this remark now` : `Hidden from ${subject} again`);
    } catch (err) {
      if (err instanceof AgencySessionError) return onSessionEnd();
      toast(errorMessage(err, 'Could not change it.'), 'error');
    }
    setBusy('');
  }

  return (
    <section className="ag-notes" aria-label={title}>
      <div><h2>{title}</h2><p>{hint}</p></div>
      {onAdd && (
        <form onSubmit={(e) => void add(e)}>
          <textarea className="sv-input" rows={3} maxLength={2000} aria-label={prompt} placeholder={prompt} value={text} onChange={(e) => { setText(e.target.value); setError(''); }} />
          {error && <div className="sv-banner error" role="alert">{error}</div>}
          <button type="submit" className="btn btn-primary" disabled={busy === 'add' || !text.trim()}>{busy === 'add' ? 'Saving…' : addLabel}</button>
        </form>
      )}
      {notes.length ? (
        <ol>
          {notes.map((n) => {
            const Icon = n.shown ? Eye : EyeSlash;
            const state = <><Icon size={16} weight="bold" aria-hidden="true" />{n.shown ? `Shown to ${subject}` : 'Hidden'}</>;
            return (
              <li key={n.id}>
                <div><strong>{n.person}</strong><time dateTime={n.created_at}>{formatWhen(n.created_at)}</time></div>
                <p>{n.text}</p>
                {onShow && (n.can_change
                  ? <button type="button" role="switch" aria-checked={Boolean(n.shown)} aria-label={`Show this remark to ${subject}`} title={n.shown ? `Hide from ${subject}` : `Show to ${subject}`} className={`ag-eye ${n.shown ? 'is-on' : ''}`} disabled={busy === n.id} onClick={() => void show(n)}>{state}</button>
                  : <span className={`ag-eye ${n.shown ? 'is-on' : ''}`}>{state}</span>)}
              </li>
            );
          })}
        </ol>
      ) : <p>{empty}</p>}
    </section>
  );
}
