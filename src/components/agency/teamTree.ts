import type { AgencyClient, AgencyMember, AgencyTeam, Gender, MemberRole } from '../../services/agency';
import { clientFacts, memberFacts, ROLE_LABEL, type Fact } from './team';

type Role = MemberRole | 'client';
/** An employee or a client, as one place in the tree. `key` is m<id> or c<id>: the two are numbered apart. */
export interface Person {
  key: string; id: string; name: string; gender: Gender | null; role: Role; label: string;
  /** The producer's id. */
  up: string | null;
  facts: Fact[]; todo: string; tag?: string; off: boolean; to: string;
}
export interface Branch { lead: Person; writers: Person[]; cameramen: Person[]; clients: Person[] }
export interface Tree { branches: Branch[]; loose: Person[]; finance: Person[] }

const things = (n: number, one: string, many = `${one}s`) => (n ? `${n} ${n === 1 ? one : many}` : '');
const ownFacts = (facts: Fact[]) => facts.filter((f) => f.label !== 'Producer'); // the tree says it already

function employee(m: AgencyMember, team: AgencyTeam): Person {
  const pending = team.clients.filter((c) => c.producer_id === m.id).reduce((n, c) => n + (c.pending ?? 0), 0);
  return {
    key: `m${m.id}`, id: m.id, name: m.full_name, gender: m.gender, role: m.role, label: ROLE_LABEL[m.role], up: m.producer_id, facts: ownFacts(memberFacts(m, team)),
    todo: m.role === 'producer' ? things(pending, 'pending', 'pending') : m.role === 'writer' ? things(m.pending, 'pending', 'pending') : m.role === 'cameraman' ? things(m.shoots_open, 'shoot') : '',
    tag: !m.is_active ? 'Inactive' : m.employment_type === 'outsourced' ? 'Outsourced' : undefined, off: !m.is_active, to: `/agency/team/members/${m.id}`,
  };
}
const customer = (c: AgencyClient): Person => ({
  key: `c${c.id}`, id: c.id, name: c.username, gender: c.gender, role: 'client', label: 'Client', up: c.producer_id, facts: ownFacts(clientFacts(c, 'admin')),
  todo: things(c.pending ?? 0, 'pending', 'pending'), off: false, to: `/agency/team/clients/${c.id}`,
});

/** Producers with the people and clients under them, then everyone still without a producer, then Finance. */
export function buildTree(team: AgencyTeam): Tree {
  const staff = team.members.map((m) => employee(m, team)), clients = team.clients.map(customer);
  const leads = staff.filter((p) => p.role === 'producer');
  const under = (list: Person[], role: Role, id: string) => list.filter((p) => p.role === role && p.up === id);
  const known = new Set(leads.map((p) => p.id));
  return {
    branches: leads.map((lead) => ({ lead, writers: under(staff, 'writer', lead.id), cameramen: under(staff, 'cameraman', lead.id), clients: under(clients, 'client', lead.id) })),
    loose: [...staff.filter((p) => p.role === 'writer' || p.role === 'cameraman'), ...clients].filter((p) => !p.up || !known.has(p.up)),
    finance: staff.filter((p) => p.role === 'finance'),
  };
}

export const peopleOf = (b: Branch) => [...b.writers, ...b.cameramen, ...b.clients];
/** The shelves and lists under a producer. Clients are given a producer, not added here. */
export const groupsOf = (b: Branch): { title: string; role?: MemberRole; people: Person[]; empty: string }[] => [
  { title: 'Script writers', role: 'writer', people: b.writers, empty: 'No script writers yet.' },
  { title: 'Cameramen', role: 'cameraman', people: b.cameramen, empty: 'No cameramen yet.' },
  { title: 'Clients', people: b.clients, empty: 'No clients yet. Pick a client and choose this producer.' },
];
export const everyone = (t: Tree) => [...t.branches.flatMap((b) => [b.lead, ...peopleOf(b)]), ...t.loose, ...t.finance];

/** Only who is found by name, with their producer above them. A producer who is found keeps the whole team. */
export function searchTree(tree: Tree, text: string): Tree {
  const q = text.trim().toLowerCase();
  if (!q) return tree;
  const found = (list: Person[]) => list.filter((p) => p.name.toLowerCase().includes(q));
  return {
    branches: tree.branches.flatMap((b) => {
      if (found([b.lead]).length) return [b];
      const some = { lead: b.lead, writers: found(b.writers), cameramen: found(b.cameramen), clients: found(b.clients) };
      return peopleOf(some).length ? [some] : [];
    }),
    loose: found(tree.loose), finance: found(tree.finance),
  };
}

/** The team after a move, so the page needs no new request. */
export function moveInTeam(team: AgencyTeam, person: Pick<Person, 'id' | 'role'>, producerId: string | null): AgencyTeam {
  if (person.role !== 'client') return { ...team, members: team.members.map((m) => (m.id === person.id ? { ...m, producer_id: producerId } : m)) };
  const producer = team.members.find((m) => m.id === producerId)?.full_name ?? null;
  return { ...team, clients: team.clients.map((c) => (c.id === person.id ? { ...c, producer_id: producerId, producer } : c)) };
}
