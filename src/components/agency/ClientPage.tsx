import { useEffect, useState, type FormEvent } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { AgencySessionError, type AgencyClient, type AgencyRole, type AgencyTeam, type AgencyTeamApi, type ClientProfile, type Gender } from '../../services/agency';
import { localToday } from '../../services/scriptsApi';
import { errorMessage } from '../../utils/errors';
import { toast } from '../scripts/util';
import { TableSkeleton } from '../Skeleton';
import { Modal } from '../workspace/ui';
import { ClientSees } from './ClientSees';
import { GenderField } from './Face';
import { WithTeam } from './MemberDialog';
import { LoadError } from './parts';
import { BackLink, LinkList, Notes, Numbers, ProfileHead } from './profileParts';
import { clientFacts, longDay, ROLE_LABEL, scriptRow, shootRow } from './team';
import { forgetAgencyData, useAgencyData } from './useAgencyData';

interface Props { api: AgencyTeamApi; role: AgencyRole; onSessionEnd: () => void }

/** One client: the important numbers, what's next, who works on it, and the feedback of the whole team. */
export function ClientPage(props: Props) {
  const { id = '' } = useParams();
  return <Client key={id} id={id} {...props} />;
}

function Client({ id, api, role, onSessionEnd }: Props & { id: string }) {
  const { loading, data, error, retry } = useAgencyData(`client:${id}`, () => api.client(id), onSessionEnd);
  useEffect(() => { window.scrollTo(0, 0); }, []);
  if (loading) return <TableSkeleton rows={6} />;
  if (error || !data) return <LoadError message={error ?? 'Something went wrong.'} onRetry={retry} />;
  return <Details profile={data} api={api} role={role} onSessionEnd={onSessionEnd} onChanged={() => { forgetAgencyData(); retry(); }} />;
}

function Details({ profile: { client: c, people, scripts, shoots, notes, sees }, api, role, onSessionEnd, onChanged }: Props & { profile: ClientProfile; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const back = (useLocation().state as { back?: string } | null)?.back ?? '/agency/team'; // the same person in the tree
  const leads = role === 'admin' || role === 'producer';
  const camera = role === 'cameraman';
  const next = shoots.find((s) => s.shoot_date >= localToday());
  return (
    <div className="sv ag-team">
      <BackLink to={back}>{leads ? 'Team' : 'Clients'}</BackLink>
      <ProfileHead name={c.username} gender={c.gender} tags={['Client']}
        action={role === 'admin' && <button type="button" className="btn btn-secondary" onClick={() => setEditing(true)}>Change producer or picture</button>}
        info={[
          { label: 'Onboarded', value: longDay(c.onboarded) },
          { label: 'Producer', value: c.producer ?? 'None yet' },
          ...(role === 'writer' ? [] : [{ label: camera ? 'My next shoot' : 'Next shoot', value: next ? longDay(next.shoot_date) : 'Not planned' }]),
        ]} />
      <Numbers items={[
        ...clientFacts(c, role).slice(0, camera ? 2 : 3),
        ...(camera ? [] : [{ label: 'Waiting for approval', value: c.review ?? 0, open: true }, { label: 'Overdue', value: c.overdue ?? 0, open: true }]),
      ]} />
      <div className="ag-profile-grid">
        <div>
          {!camera && <LinkList title={role === 'writer' ? 'My scripts to finish' : 'Scripts to finish'} rows={scripts.map((s) => scriptRow(s, false))} empty="Nothing left to finish." />}
          {role !== 'writer' && <LinkList title={camera ? 'My shoots to do' : 'Shoots to do'} rows={shoots.map((s) => shootRow(s, false))} empty="No shoots planned." />}
          <LinkList title="Who works on it" empty="Nobody yet. The admin gives this client a producer first."
            rows={people.map((p) => ({ id: p.id, title: p.full_name, sub: ROLE_LABEL[p.role], to: leads ? `/agency/team/members/${p.id}` : undefined }))} />
        </div>
        <div>
          {sees && <ClientSees id={c.id} name={c.username} sees={sees} api={api} onSessionEnd={onSessionEnd} />}
          <Notes title="Feedback" hint="Everyone who works with this client can read and write here. The client can’t see it." prompt="Write feedback about this client" addLabel="Add feedback"
            empty="No feedback yet." notes={notes} onAdd={(text) => api.feedback(c.id, text)} onSessionEnd={onSessionEnd} />
        </div>
      </div>
      {editing && (
        <WithTeam api={api} onSessionEnd={onSessionEnd} onClose={() => setEditing(false)}>
          {(team) => <ClientDialog client={c} team={team} api={api} onSessionEnd={onSessionEnd} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); toast(`${c.username} saved`); onChanged(); }} />}
        </WithTeam>
      )}
    </div>
  );
}

function ClientDialog({ client, team, api, onSaved, onClose, onSessionEnd }: { client: AgencyClient; team: AgencyTeam; api: AgencyTeamApi; onSaved: () => void; onClose: () => void; onSessionEnd: () => void }) {
  const [producer, setProducer] = useState(client.producer_id ?? '');
  const [gender, setGender] = useState<Gender | undefined>(client.gender ?? undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const producers = team.members.filter((m) => m.role === 'producer' && (m.is_active || m.id === client.producer_id));

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api.editClient(client.id, { gender, ...(producer !== (client.producer_id ?? '') && { producer_id: producer || null }) });
      onSaved();
    } catch (err) {
      if (err instanceof AgencySessionError) return onSessionEnd();
      setError(errorMessage(err, 'Could not save.'));
      setBusy(false);
    }
  }
  return (
    <Modal title={client.username} onClose={onClose}>
      <form className="sv ag-member" onSubmit={(e) => void save(e)}>
        <label className="sv-field is-wide"><span className="caption-3">Producer</span>
          <select className="sv-input" value={producer} onChange={(e) => { setProducer(e.target.value); setError(''); }}>
            <option value="">No producer</option>
            {producers.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
          </select>
        </label>
        <div className="is-wide"><GenderField value={gender} onChange={setGender} /></div>
        {error && <div className="sv-banner error is-wide" role="alert">{error}</div>}
        <div className="ag-confirm-actions is-wide">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </Modal>
  );
}
