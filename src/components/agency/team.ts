import type { AgencyClient, AgencyMember, AgencyRole, AgencyTeam, MemberRole, OpenScript, OpenShoot } from '../../services/agency';
import { formatDay, isOverdue, STATUS_LABEL } from '../scripts/util';
import { APPROVAL_LABEL } from './scriptGroups';
import { SHOOT_STATUS, shootWhere, timeText } from './shoots';

export const ROLE_LABEL: Record<MemberRole, string> = { producer: 'Producer', writer: 'Script writer', cameraman: 'Cameraman', finance: 'Finance' };

/** `open`: a number of things still to do, coloured when it isn't 0. */
export interface Fact { label: string; value: string | number; open?: boolean }

export const longDay = (date: string) => formatDay(date, { day: 'numeric', month: 'short', year: 'numeric' });

/** The lines on an employee's card. */
export function memberFacts(m: AgencyMember, { members, clients }: AgencyTeam): Fact[] {
  if (m.role === 'producer') {
    const team = (role: MemberRole) => members.filter((x) => x.role === role && x.producer_id === m.id && x.is_active).length;
    return [{ label: 'Clients', value: clients.filter((c) => c.producer_id === m.id).length }, { label: 'Script writers', value: team('writer') }, { label: 'Cameramen', value: team('cameraman') }];
  }
  if (m.role === 'finance') return [{ label: 'Employee ID', value: m.employee_id }, { label: 'Joined', value: m.joining_date ? longDay(m.joining_date) : 'Not set' }];
  const producer = members.find((x) => x.id === m.producer_id);
  return [
    ...(m.role === 'writer' ? [{ label: 'Scripts written', value: m.scripts }, { label: 'Pending', value: m.pending, open: true }] : [{ label: 'Shoots done', value: m.shoots_done }, { label: 'To do', value: m.shoots_open, open: true }]),
    { label: 'Producer', value: producer?.full_name ?? 'None', open: !producer },
  ];
}

/** The lines on a client's card. A cameraman sees their own shoots there, a writer only counts of their own scripts. */
export function clientFacts(c: AgencyClient, role: AgencyRole): Fact[] {
  const work = role === 'cameraman'
    ? [{ label: 'My shoots done', value: c.shoots_done ?? 0 }, { label: 'To do', value: c.shoots_open ?? 0, open: true }]
    : [{ label: role === 'writer' ? 'My scripts' : 'Total scripts', value: c.scripts ?? 0 }, { label: 'Pending', value: c.pending ?? 0, open: true }, { label: 'Completed', value: c.completed ?? 0 }];
  return [...work, { label: 'Onboarded', value: longDay(c.onboarded) }, ...(role === 'admin' ? [{ label: 'Producer', value: c.producer ?? 'None', open: !c.producer }] : [])];
}

/** `to` is left out when this person can't open the row. */
export interface LinkRow { id: string; title: string; sub: string; tag?: string; tone?: string; to?: string }

const join = (...parts: (string | false | null)[]) => parts.filter(Boolean).join(' · ');

export const scriptRow = (s: OpenScript, withClient: boolean): LinkRow => ({
  id: s.id, title: s.title, to: `/agency/scripts/${s.id}`,
  sub: join(withClient && s.username, s.deadline ? `${isOverdue(s.deadline, false) ? 'Was due' : 'Due'} ${longDay(s.deadline)}` : 'No date'),
  ...(s.approved_status === 'approved' ? { tag: STATUS_LABEL[s.status], tone: s.status } : { tag: APPROVAL_LABEL[s.approved_status], tone: s.approved_status }),
});

export const shootRow = (s: OpenShoot, withClient: boolean): LinkRow => ({
  id: s.id, title: `${longDay(s.shoot_date)}${s.start_time ? `, ${timeText(s.start_time)}` : ''}`, to: `/agency/shoots/${s.id}`,
  sub: join(withClient && s.username, withClient ? s.place : shootWhere(s)) || 'No place yet', tag: SHOOT_STATUS[s.status], tone: s.status,
});
