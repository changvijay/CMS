import { describe, expect, it } from 'vitest';
import type { AgencyMember, AgencyTeam } from '../../services/agency';
import { cameramenFor, linksOf, shootHeat, shootWhere } from './shoots';

const person = (id: string, more: Partial<AgencyMember>) => ({ id, full_name: id, role: 'cameraman', employment_type: 'internal', producer_id: 'p1', is_active: true, ...more }) as AgencyMember;

describe('shoots', () => {
  it('offers the active cameramen of the client’s producer, internal ones first', () => {
    const team = {
      members: [person('out', { employment_type: 'outsourced' }), person('own', {}), person('left', { is_active: false }), person('other', { producer_id: 'p2' }), person('writer', { role: 'writer' })],
      clients: [{ id: '1', username: 'a', producer_id: 'p1' }, { id: '2', username: 'b', producer_id: null }],
    } as AgencyTeam;
    expect(cameramenFor(team, '1').map((m) => m.id)).toEqual(['own', 'out']);
    expect(cameramenFor(team, '2')).toEqual([]);
  });

  it('turns red only when the day is over and the work isn’t done', () => {
    const heat = (status: 'scheduled' | 'completed' | 'cancelled', shoot_date: string) => shootHeat({ status, shoot_date }, '2026-12-28');
    expect([heat('scheduled', '2026-12-27'), heat('scheduled', '2026-12-28'), heat('scheduled', '2026-12-29'), heat('completed', '2026-12-27'), heat('cancelled', '2026-12-27')])
      .toEqual(['heat-2', 'heat-week', 'heat-plain', 'heat-done', 'heat-plain']);
  });

  it('reads links and says who is missing', () => {
    expect(linksOf(' https://a.b/1\n\nhttps://a.b/2 https://a.b/1')).toEqual(['https://a.b/1', 'https://a.b/2']);
    expect(shootWhere({ place: '', cameraman: null })).toBe('No cameraman yet');
  });
});
