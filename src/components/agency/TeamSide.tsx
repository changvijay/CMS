import { useState, type ReactNode } from 'react';
import { CaretDown } from '@phosphor-icons/react';
import { Face } from './Face';
import { AgencyMark } from './TeamParts';
import { everyone, peopleOf, searchTree, type Person, type Tree } from './teamTree';

/** Above this many producers, only the chosen one's team starts open. */
const OPEN_ALL = 4;

/** The tree beside the cards. `at` is the chosen person's key, 'all' for the agency or 'loose' for who has no producer. */
export function TeamSide({ tree, at, admin, onPick }: { tree: Tree; at: string; admin: boolean; onPick: (key: string) => void }) {
  const [text, setText] = useState('');
  const [folds, setFolds] = useState<Record<string, boolean>>({});
  const shown = searchTree(tree, text);
  const searching = Boolean(text.trim());
  const isOpen = (key: string, people: Person[]) => searching || (folds[key] ?? (tree.branches.length <= OPEN_ALL || at === key || people.some((p) => p.key === at)));

  const row = (key: string, name: string, sub: string, picture: ReactNode, todo = '', off = false) => (
    <button type="button" className={`ag-node ${off ? 'is-off' : ''}`} aria-pressed={at === key} onClick={() => onPick(key)}>
      {picture}<span><strong>{name}</strong><small>{sub}</small></span>{todo && <em>{todo}</em>}
    </button>
  );
  const leaf = (p: Person) => <li key={p.key}><div>{row(p.key, p.name, p.tag ? `${p.label}, ${p.tag.toLowerCase()}` : p.label, <Face gender={p.gender} />, p.todo, p.off)}</div></li>;
  const branch = (key: string, name: string, head: ReactNode, people: Person[]) => {
    const open = isOpen(key, people);
    return (
      <li key={key}>
        <div>
          {head}
          {people.length > 0 && !searching && <button type="button" className="ag-fold" aria-expanded={open} aria-label={`Team of ${name}`} onClick={() => setFolds({ ...folds, [key]: !open })}><CaretDown size={16} weight="bold" aria-hidden="true" /></button>}
        </div>
        {open && people.length > 0 && <ul>{people.map(leaf)}</ul>}
      </li>
    );
  };

  const list = (
    <ul className={admin ? '' : 'is-top'}>
      {shown.branches.map((b) => branch(b.lead.key, b.lead.name, row(b.lead.key, b.lead.name, b.lead.tag ? `${b.lead.label}, ${b.lead.tag.toLowerCase()}` : b.lead.label, <Face gender={b.lead.gender} />, b.lead.todo, b.lead.off), peopleOf(b)))}
      {shown.loose.length > 0 && branch('loose', 'no producer', row('loose', 'No producer yet', 'Give them a producer', <span className="ag-gap" aria-hidden="true" />), shown.loose)}
      {shown.finance.map(leaf)}
    </ul>
  );
  return (
    <nav className="ag-tree" aria-label="Team tree">
      <input type="search" className="sv-input" aria-label="Find a person or client" placeholder="Find a person or client" value={text} onChange={(e) => setText(e.target.value)} />
      {searching && !everyone(shown).length ? <p role="status">Nobody with that name.</p> : admin ? <><div>{row('all', 'Your agency', 'Admin', <AgencyMark />)}</div>{list}</> : list}
    </nav>
  );
}
