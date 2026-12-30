import type { ReactNode } from 'react';
import type { MemberRole } from '../../services/agency';
import { Face } from './Face';
import { AddButton, AgencyMark, type TeamActions } from './TeamParts';
import { groupsOf, type Person, type Tree } from './teamTree';

interface Group { title: string; role?: MemberRole; people: Person[] }

/** The whole agency from the top: one column per producer, one for who has none, one for Finance. */
export function TeamChart({ tree, admin, pick, add }: TeamActions & { tree: Tree }) {
  const person = (p: Person) => (
    <li key={p.key}><button type="button" className={`ag-node ${p.off ? 'is-off' : ''}`} onClick={() => pick(p.key)}><Face gender={p.gender} /><span><strong>{p.name}</strong>{p.tag && <small>{p.tag}</small>}{p.todo && <em>{p.todo}</em>}</span></button></li>
  );
  const column = (key: string, head: ReactNode, groups: Group[], producerId?: string) => (
    <li key={key}>
      {head}
      <div>
        {groups.map(({ title, role, people }) => (
          <section key={title} aria-label={title}>
            <h3>{title} {people.length}{admin && role && <AddButton role={role} onClick={() => add(role, producerId)} />}</h3>
            {people.length > 0 && <ul>{people.map(person)}</ul>}
          </section>
        ))}
      </div>
    </li>
  );
  return (
    <div className="ag-chart" role="region" aria-label="Team chart" tabIndex={0}>
      <div>
        {admin && <p><span><AgencyMark /><span><strong>Your agency</strong><small>Admin</small></span></span></p>}
        <ol className={admin ? '' : 'is-top'}>
          {tree.branches.map((b) => column(b.lead.key, (
            <button type="button" className={`ag-lead ${b.lead.off ? 'is-off' : ''}`} onClick={() => pick(b.lead.key)}><Face gender={b.lead.gender} /><span><strong>{b.lead.name}</strong><small>{b.lead.tag ? `Producer, ${b.lead.tag.toLowerCase()}` : 'Producer'}</small><em>{b.lead.todo}</em></span></button>
          ), groupsOf(b), b.lead.id))}
          {tree.loose.length > 0 && column('loose', <div className="ag-lead is-gap"><span><strong>No producer yet</strong><small>{admin ? 'Click a name to give them one' : ''}</small></span></div>, [{ title: 'Waiting', people: tree.loose }])}
          {admin && column('finance', <div className="ag-lead"><span><strong>Finance</strong><small>Works with the admin</small></span></div>, [{ title: 'Employees', role: 'finance', people: tree.finance }])}
        </ol>
      </div>
    </div>
  );
}
