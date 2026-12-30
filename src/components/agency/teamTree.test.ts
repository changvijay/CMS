import { describe, expect, it } from 'vitest';
import type { AgencyClient, AgencyMember, AgencyTeam } from '../../services/agency';
import { buildTree, everyone, moveInTeam, peopleOf, searchTree, type Tree } from './teamTree';

const person = (id: string, role: AgencyMember['role'], full_name: string, producer_id: string | null = null) => ({ id, role, full_name, producer_id, is_active: true, pending: 2, shoots_open: 1 }) as AgencyMember;
const client = (id: string, username: string, producer_id: string | null) => ({ id, username, producer_id, producer: null, gender: null, onboarded: '2026-02-09', pending: 3 }) as AgencyClient;
const team: AgencyTeam = {
  members: [person('1', 'producer', 'Priya'), person('2', 'producer', 'Karthik'), person('3', 'writer', 'Meena', '1'), person('4', 'cameraman', 'Suresh', '1'), person('5', 'writer', 'Arun'), person('6', 'finance', 'Leela')],
  clients: [client('1', 'Anand', '1'), client('2', 'Farah', null)],
};
const shape = (t: Tree) => [t.branches.map((b) => [b.lead.name, ...peopleOf(b).map((p) => p.name)]), t.loose.map((p) => p.name), t.finance.map((p) => p.name)];

describe('the team tree', () => {
  it('puts everyone in exactly one place', () => {
    const tree = buildTree(team);
    expect(shape(tree)).toEqual([[['Priya', 'Meena', 'Suresh', 'Anand'], ['Karthik']], ['Arun', 'Farah'], ['Leela']]);
    expect(new Set(everyone(tree).map((p) => p.key)).size).toBe(8);
    expect(everyone(tree).slice(0, 4).map((p) => p.todo)).toEqual(['3 pending', '2 pending', '1 shoot', '3 pending']);
  });

  it('keeps someone whose producer is not in the list', () => {
    expect(buildTree({ members: [person('3', 'writer', 'Meena', '9')], clients: [] }).loose).toHaveLength(1);
  });

  it('finds people with their producer above them', () => {
    const tree = buildTree(team);
    expect(shape(searchTree(tree, ' SUR'))).toEqual([[['Priya', 'Suresh']], [], []]);
    expect(shape(searchTree(tree, 'priya'))).toEqual([[['Priya', 'Meena', 'Suresh', 'Anand']], [], []]);
    expect(everyone(searchTree(tree, 'zz'))).toEqual([]);
    expect(searchTree(tree, ' ')).toBe(tree);
  });

  it('moves an employee and a client with the same number apart', () => {
    expect(shape(buildTree(moveInTeam(team, { id: '5', role: 'writer' }, '2')))[0]).toEqual([['Priya', 'Meena', 'Suresh', 'Anand'], ['Karthik', 'Arun']]);
    const moved = moveInTeam(team, { id: '1', role: 'client' }, '2');
    expect([moved.clients[0].producer, moved.members[0].producer_id]).toEqual(['Karthik', null]);
    expect(moveInTeam(moved, { id: '1', role: 'client' }, null).clients[0]).toMatchObject({ producer_id: null, producer: null });
  });
});
