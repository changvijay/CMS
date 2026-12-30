import { useEffect, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import type { AgencyRole, AgencyTeamApi, MemberProfile } from '../../services/agency';
import { toast } from '../scripts/util';
import { TableSkeleton } from '../Skeleton';
import { formatWhen } from './format';
import { MemberDialog, WithTeam } from './MemberDialog';
import { LoadError } from './parts';
import { BackLink, LinkList, Notes, Numbers, ProfileHead } from './profileParts';
import { clientFacts, longDay, ROLE_LABEL, scriptRow, shootRow, type Fact } from './team';
import { forgetAgencyData, useAgencyData } from './useAgencyData';

interface Props { api: AgencyTeamApi; role: AgencyRole; onSessionEnd: () => void }

/** One employee, for the admin and their producer. */
export function MemberPage(props: Props) {
  const { id = '' } = useParams();
  return <Member key={id} id={id} {...props} />;
}

/** The signed-in employee's own page, with the remarks they were shown. */
export const MyPage = (props: Props) => <Member id="me" {...props} />;

function Member({ id, api, role, onSessionEnd }: Props & { id: string }) {
  const { loading, data, error, retry } = useAgencyData(`member:${id}`, () => api.member(id), onSessionEnd);
  useEffect(() => { window.scrollTo(0, 0); }, []);
  if (loading) return <TableSkeleton rows={6} />;
  if (error || !data) return <LoadError message={error ?? 'Something went wrong.'} onRetry={retry} />;
  return <Details profile={data} api={api} role={role} onSessionEnd={onSessionEnd} onChanged={() => { forgetAgencyData(); retry(); }} />;
}

const FINANCE_PAGES = [
  { id: 'finance', title: 'Finance', sub: 'Payments and costs of every client', to: '/agency/finance' },
  { id: 'scripts', title: 'Scripts', sub: 'Every client’s scripts, to read', to: '/agency/scripts' },
];

const sum = (list: MemberProfile['clients'], key: 'scripts' | 'pending' | 'completed' | 'overdue' | 'review') => list.reduce((n, c) => n + (c[key] ?? 0), 0);

function numbersOf({ member: m, clients, people }: MemberProfile): Fact[] {
  if (m.role === 'finance') return [];
  if (m.role === 'producer') {
    return [
      { label: 'Clients', value: clients.length },
      { label: 'Scripts pending', value: sum(clients, 'pending'), open: true },
      { label: 'Scripts completed', value: sum(clients, 'completed') },
      { label: 'Waiting for approval', value: sum(clients, 'review'), open: true },
      { label: 'Overdue', value: sum(clients, 'overdue'), open: true },
      { label: 'Shoots to do', value: people.reduce((n, p) => n + p.shoots_open, 0), open: true },
    ];
  }
  if (m.role === 'writer') {
    return [
      { label: 'Scripts written', value: m.scripts },
      { label: 'Pending', value: m.pending, open: true },
      { label: 'Completed', value: m.completed },
      { label: 'Waiting for approval', value: m.review, open: true },
      { label: 'Changes needed', value: m.changes, open: true },
      { label: 'Overdue', value: m.overdue, open: true },
    ];
  }
  return [
    { label: 'Shoots done', value: m.shoots_done },
    { label: 'To do', value: m.shoots_open, open: true },
    { label: 'Late', value: m.shoots_late, open: true },
    { label: 'Without footage link', value: m.no_footage, open: true },
  ];
}

function Details({ profile, api, role, onSessionEnd, onChanged }: Props & { profile: MemberProfile; onChanged: () => void }) {
  const { member: m, self, can_write: canWrite, clients, people, scripts, shoots, notes } = profile;
  const [editing, setEditing] = useState(false);
  const back = (useLocation().state as { back?: string } | null)?.back ?? '/agency/team'; // the same person in the tree
  const counts = (c: MemberProfile['clients'][number]) => clientFacts(c, role).slice(0, role === 'cameraman' ? 2 : 3).map((f) => `${f.label} ${f.value}`).join(' · ');
  return (
    <div className="sv ag-team">
      {!self && <BackLink to={back}>Team</BackLink>}
      <ProfileHead name={m.full_name} gender={m.gender} tags={[ROLE_LABEL[m.role], ...(m.employment_type === 'outsourced' ? ['Outsourced'] : []), ...(m.is_active ? [] : ['Inactive'])]}
        action={role === 'admin' && <button type="button" className="btn btn-secondary" onClick={() => setEditing(true)}>Edit details</button>}
        info={[
          { label: 'Employee ID', value: m.employee_id },
          { label: 'Joined', value: m.joining_date ? longDay(m.joining_date) : 'Not set' },
          ...(m.role === 'producer' || m.role === 'finance' ? [] : [{ label: 'Producer', value: m.producer ?? 'None yet' }]),
          { label: 'Mobile', value: m.phone ? <a href={`tel:${m.phone.replace(/[^+\d]/g, '')}`}>{m.phone}</a> : 'Not set' },
          { label: 'Email', value: m.email },
          { label: 'Skills', value: m.skills || 'Not set' },
          ...(m.last_login_at === undefined ? [] : [{ label: 'Last sign-in', value: m.last_login_at ? formatWhen(m.last_login_at) : 'Never' }]),
        ]} />
      {m.role !== 'finance' && <Numbers items={numbersOf(profile)} />}
      <div className="ag-profile-grid">
        <div>
          {m.role === 'writer' && <LinkList title="Scripts to finish" rows={scripts.map((s) => scriptRow(s, true))} empty="Nothing left to finish." />}
          {m.role === 'cameraman' && <LinkList title="Shoots to do" rows={shoots.map((s) => shootRow(s, true))} empty="No shoots planned." />}
          {m.role === 'finance' ? <LinkList title="What Finance works with" empty="" rows={FINANCE_PAGES} /> : <LinkList title="Clients" empty="No clients yet." rows={clients.map((c) => ({ id: c.id, title: c.username, sub: counts(c), to: `/agency/team/clients/${c.id}` }))} />}
          {m.role === 'producer' && (
            <LinkList title="Team" empty="No writers or cameramen yet."
              rows={people.map((p) => ({ id: p.id, title: p.full_name, sub: `${ROLE_LABEL[p.role]} · ${p.role === 'writer' ? `${p.pending} pending` : `${p.shoots_open} to do`}`, tag: p.is_active ? undefined : 'Inactive', to: `/agency/team/members/${p.id}` }))} />
          )}
        </div>
        {self
          ? <Notes title="Remarks" hint={m.role === 'finance' ? 'What your admin wants you to know.' : 'What your producer and admin want you to know.'} empty="Nothing here yet." notes={notes} onSessionEnd={onSessionEnd} />
          : (
            <Notes title="Remarks" hint={`${m.full_name} reads only the remarks you show with the eye button.`} empty="No remarks yet." notes={notes} subject={m.full_name} onSessionEnd={onSessionEnd}
              prompt="Write a remark" addLabel="Add remark" onAdd={canWrite ? (text) => api.remark(m.id, text) : undefined} onShow={api.showRemark} />
          )}
      </div>
      {editing && (
        <WithTeam api={api} onSessionEnd={onSessionEnd} onClose={() => setEditing(false)}>
          {(team) => <MemberDialog member={m} team={team} api={api} onSessionEnd={onSessionEnd} onClose={() => setEditing(false)} onSaved={(message) => { setEditing(false); toast(message); onChanged(); }} />}
        </WithTeam>
      )}
    </div>
  );
}
