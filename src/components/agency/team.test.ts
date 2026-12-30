import { describe, expect, it } from 'vitest';
import type { AgencyClient, AgencyMember } from '../../services/agency';
import { clientFacts, memberFacts } from './team';
import { countScripts, readGroup } from './scriptGroups';

const person = (id: string, role: AgencyMember['role'], producer_id: string | null = null, is_active = true) => ({ id, role, producer_id, is_active, full_name: id, scripts: 5, pending: 2, shoots_done: 1, shoots_open: 3 }) as AgencyMember;
const client = (id: string, producer_id: string | null): AgencyClient => ({ id, username: id, gender: null, producer_id, producer: producer_id, onboarded: '2026-02-09', scripts: 14, pending: 5, completed: 9 });

describe('the team', () => {
  it('writes the lines of each card', () => {
    const team = { members: [person('p1', 'producer'), person('w1', 'writer', 'p1'), person('w2', 'writer', 'p1', false), person('c1', 'cameraman')], clients: [client('a', 'p1'), client('b', null)] };
    const lines = (id: string) => memberFacts(team.members.find((m) => m.id === id) as AgencyMember, team).map((f) => `${f.label} ${f.value}`);
    expect(lines('p1')).toEqual(['Clients 1', 'Script writers 1', 'Cameramen 0']);
    expect(lines('w1')).toEqual(['Scripts written 5', 'Pending 2', 'Producer p1']);
    expect(lines('c1')).toEqual(['Shoots done 1', 'To do 3', 'Producer None']);
    expect(clientFacts(team.clients[1], 'admin').map((f) => f.label)).toEqual(['Total scripts', 'Pending', 'Completed', 'Onboarded', 'Producer']);
    expect(clientFacts(team.clients[0], 'cameraman').map((f) => f.label)).toEqual(['My shoots done', 'To do', 'Onboarded']);
  });

  it('counts scripts by approval next to their date', () => {
    const user = { id: '1', username: 'a', scripts: 5, completed: 1, archived: 0, in_progress: 0, overdue_scripts: 2, week: 0, undated: 0, overdue_todos: 0, review: 2, changes: 1, draft: 1 };
    expect(countScripts([user, user])).toMatchObject({ total: 10, review: 4, changes: 2, draft: 2, later: 4 });
    expect([readGroup('review'), readGroup('nope')]).toEqual(['review', 'late']);
  });
});
