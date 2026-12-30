import type { AgencyTeam, ShootRow, ShootStatus } from '../../services/agency';

export const SHOOT_STATUS: Record<ShootStatus, string> = { scheduled: 'Scheduled', in_progress: 'Shooting', completed: 'Completed', cancelled: 'Cancelled' };

/** "14:30" the way this device writes times. */
export const timeText = (time: string) => new Date(`2000-01-01T${time}:00`).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** Where a shoot is and who records it, in one line. */
export const shootWhere = (s: Pick<ShootRow, 'place' | 'cameraman'>) => [s.place, s.cameraman ?? 'No cameraman yet'].filter(Boolean).join(' · ');

/** The colour of a shoot's date: red once its day is over and it isn't done. */
export function shootHeat(s: Pick<ShootRow, 'status' | 'shoot_date'>, today: string): string {
  if (s.status === 'completed') return 'heat-done';
  if (s.status === 'cancelled' || s.shoot_date > today) return 'heat-plain';
  return s.shoot_date === today ? 'heat-week' : 'heat-2';
}

/** The links of a text box, one per line or separated by spaces. */
export const linksOf = (text: string) => [...new Set(text.split(/\s+/).filter(Boolean))];

/** Who can record for a client: the active cameramen of their producer, the agency's own people first. */
export function cameramenFor(team: AgencyTeam, clientId: string) {
  const producer = team.clients.find((c) => c.id === clientId)?.producer_id;
  if (!producer) return [];
  return team.members.filter((m) => m.role === 'cameraman' && m.is_active && m.producer_id === producer)
    .sort((a, b) => Number(a.employment_type === 'outsourced') - Number(b.employment_type === 'outsourced'));
}
