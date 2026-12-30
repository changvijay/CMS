import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Buildings, Plus } from '@phosphor-icons/react';
import type { MemberRole } from '../../services/agency';
import { Face } from './Face';
import { ROLE_LABEL } from './team';
import type { Person } from './teamTree';

/** What both views of the Team page show and can do. */
export interface TeamActions {
  /** The admin: may add people and change producers. */
  admin: boolean;
  pick: (key: string) => void;
  add: (role: MemberRole, producerId?: string) => void;
}

const addLabel = (role: MemberRole) => (role === 'finance' ? 'Add a finance employee' : `Add a ${ROLE_LABEL[role].toLowerCase()}`);
export const AddButton = ({ role, onClick }: { role: MemberRole; onClick: () => void }) => (
  <button type="button" className="ag-plus" onClick={onClick} aria-label={addLabel(role)} title={addLabel(role)}><Plus size={20} weight="bold" aria-hidden="true" /></button>
);

export const AgencyMark = () => <span className="ag-mark" aria-hidden="true"><Buildings size={18} /></span>;

function CardInside({ person: p }: { person: Person }) {
  return (
    <>
      <Face gender={p.gender} />
      <span>
        <strong>{p.name}</strong>
        {p.tag && <em>{p.tag}</em>}
        {p.facts.map((f) => <span key={f.label} className="ag-fact"><span>{f.label}</span> <b className={f.open && f.value ? 'is-open-work' : ''}>{f.value}</b></span>)}
      </span>
    </>
  );
}

const waits = (p: Person) => !p.up && (p.role === 'writer' || p.role === 'cameraman' || p.role === 'client');

/** The photo card: chooses the person in the tree, or without `onPick` opens their page. */
export function PersonCard({ person: p, onPick }: { person: Person; onPick?: (key: string) => void }) {
  const look = `ag-pcard ${p.off ? 'is-off' : ''} ${onPick && waits(p) ? 'is-missing' : ''}`;
  return <li>{onPick ? <button type="button" className={look} onClick={() => onPick(p.key)}><CardInside person={p} /></button> : <Link to={p.to} className={look}><CardInside person={p} /></Link>}</li>;
}

/** Who this is, their counts, and for the admin the producer they work under. */
export function PersonHead({ person: p, producers, busy, onMove, back, children }: {
  person: Person; producers: Person[]; busy: boolean; onMove?: (producerId: string | null) => void; back: string; children?: ReactNode;
}) {
  const movable = onMove && p.role !== 'producer' && p.role !== 'finance';
  return (
    <section className="ag-chosen" aria-label={p.name}>
      <Face gender={p.gender} />
      <div>
        <header><h2>{p.name}</h2><span>{p.label}</span>{p.tag && <span className="is-tag">{p.tag}</span>}<Link to={p.to} state={{ back }} className="btn btn-secondary">Open page</Link></header>
        <dl>
          {p.facts.map((f) => <div key={f.label}><dt>{f.label}</dt><dd className={f.open && f.value ? 'is-open-work' : ''}>{f.value}</dd></div>)}
          {p.role === 'producer' && <div><dt>Work left</dt><dd className={p.todo ? 'is-open-work' : ''}>{p.todo || 'None'}</dd></div>}
        </dl>
        {movable && (
          <fieldset disabled={busy}>
            <legend>Works under</legend>
            {producers.filter((x) => !x.off || x.id === p.up).map((x) => <button key={x.id} type="button" aria-pressed={p.up === x.id} onClick={() => p.up !== x.id && onMove(x.id)}>{x.name}</button>)}
            <button type="button" aria-pressed={!p.up} onClick={() => p.up && onMove(null)}>No producer</button>
          </fieldset>
        )}
        {children}
      </div>
    </section>
  );
}
