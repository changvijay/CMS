import { useState, type FormEvent } from 'react';
import { AgencySessionError, type AgencyShootsApi, type AgencyTeamApi, type Shoot, type ShootPlan } from '../../services/agency';
import { errorMessage } from '../../utils/errors';
import { SkeletonRows } from '../scripts/shared';
import { formatDay } from '../scripts/util';
import { Modal } from '../workspace/ui';
import { cameramenFor } from './shoots';
import { forgetAgencyData, useAgencyData } from './useAgencyData';

interface Props {
  api: AgencyShootsApi; teamApi: AgencyTeamApi;
  /** The shoot to change; without it a new one is planned, for this client and script when given. */
  shoot?: Shoot; startUser?: string; startScript?: string;
  onSaved: (id: string) => void; onClose: () => void; onSessionEnd: () => void;
}

/** Plans a shoot or changes its plan. */
export function ShootDialog(props: Props) {
  const { teamApi, shoot, onClose, onSessionEnd } = props;
  const team = useAgencyData('team', teamApi.load, onSessionEnd, { remember: true });
  return (
    <Modal title={shoot ? `Change shoot for ${shoot.username}` : 'Plan a shoot'} onClose={onClose}>
      {team.data ? <Form {...props} team={team.data} />
        : team.error ? <p role="alert">{team.error} <button type="button" className="sv-link" onClick={team.retry}>Try again</button></p> : <SkeletonRows rows={4} />}
    </Modal>
  );
}

function Form({ api, team, shoot, startUser = '', startScript, onSaved, onClose, onSessionEnd }: Props & { team: Awaited<ReturnType<AgencyTeamApi['load']>> }) {
  const [userId, setUserId] = useState(shoot?.user_id ?? (team.clients.some((c) => c.id === startUser) ? startUser : ''));
  const [form, setForm] = useState<ShootPlan>({
    cameraman_id: shoot?.cameraman_id ?? '', shoot_date: shoot?.shoot_date ?? '', start_time: shoot?.start_time ?? '', place: shoot?.place ?? '', notes: shoot?.notes ?? '',
    script_ids: shoot?.scripts.map((s) => s.id) ?? (userId && startScript ? [startScript] : []),
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ready = useAgencyData(`shoot-scripts:${userId}`, () => (userId ? api.scripts(userId) : Promise.resolve([])), onSessionEnd, { remember: true });
  const set = <K extends keyof ShootPlan>(k: K, v: ShootPlan[K]) => { setForm((f) => ({ ...f, [k]: v })); setError(''); };

  const cameramen = cameramenFor(team, userId);
  const gone = shoot?.cameraman_id && !cameramen.some((m) => m.id === shoot.cameraman_id) ? shoot : null;
  // Scripts already in this shoot stay in the list, also when they are completed by now.
  const scripts = [...(shoot?.scripts ?? []).filter((s) => !ready.data?.some((r) => r.id === s.id)).map((s) => ({ id: s.id, title: s.title, deadline: null })), ...(ready.data ?? [])];

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!userId) return setError('Choose a client.');
    setBusy(true);
    try {
      const id = shoot ? shoot.id : (await api.add({ ...form, user_id: userId })).id;
      if (shoot) await api.edit(id, form);
      forgetAgencyData();
      onSaved(id);
    } catch (err) {
      if (err instanceof AgencySessionError) return onSessionEnd();
      setError(errorMessage(err, 'Could not save.'));
      setBusy(false);
    }
  }

  return (
    <form className="sv ag-member" onSubmit={(e) => void save(e)}>
      {!shoot && (
        <label className="sv-field"><span className="caption-3">Client</span>
          <select className="sv-input" required value={userId} onChange={(e) => { setUserId(e.target.value); setForm((f) => ({ ...f, cameraman_id: '', script_ids: [] })); setError(''); }}>
            <option value="">Choose a client</option>
            {team.clients.map((c) => <option key={c.id} value={c.id}>{c.username}</option>)}
          </select>
        </label>
      )}
      <label className={`sv-field ${shoot ? 'is-wide' : ''}`}><span className="caption-3">Cameraman</span>
        <select className="sv-input" value={form.cameraman_id} disabled={!userId} onChange={(e) => set('cameraman_id', e.target.value)}>
          <option value="">Nobody yet</option>
          {gone?.cameraman_id && <option value={gone.cameraman_id}>{gone.cameraman} (not in this team now)</option>}
          {cameramen.map((m) => <option key={m.id} value={m.id}>{m.full_name}{m.employment_type === 'outsourced' ? ' (outsourced)' : ''}</option>)}
        </select>
        {userId && !cameramen.length && <span className="caption-4 sv-soft">No cameramen for this client yet. In Team, the client needs a producer who has cameramen.</span>}
      </label>
      <label className="sv-field"><span className="caption-3">Date</span><input className="sv-input" type="date" required value={form.shoot_date} onChange={(e) => set('shoot_date', e.target.value)} /></label>
      <label className="sv-field"><span className="caption-3">Start time</span><input className="sv-input" type="time" value={form.start_time} onChange={(e) => set('start_time', e.target.value)} /></label>
      <label className="sv-field is-wide"><span className="caption-3">Place</span><input className="sv-input" maxLength={300} value={form.place} onChange={(e) => set('place', e.target.value)} placeholder="Address or studio" /></label>
      <fieldset className="sv-fieldset is-wide">
        <legend className="caption-3">Scripts to record{form.script_ids.length > 0 && ` (${form.script_ids.length})`}</legend>
        {!userId ? <p className="caption-4 sv-soft">Choose a client first.</p>
          : ready.loading ? <SkeletonRows rows={2} />
            : ready.error ? <p role="alert" className="caption-4 sv-bad">{ready.error} <button type="button" className="sv-link caption-3" onClick={ready.retry}>Try again</button></p>
              : !scripts.length ? <p className="caption-4 sv-soft">No approved scripts to record. You can plan the shoot now and add them later.</p>
                : (
                  <ul className="ag-pick">
                    {scripts.map((s) => (
                      <li key={s.id}>
                        <label>
                          <input type="checkbox" checked={form.script_ids.includes(s.id)} onChange={(e) => set('script_ids', e.target.checked ? [...form.script_ids, s.id] : form.script_ids.filter((x) => x !== s.id))} />
                          <span>{s.title}</span>{s.deadline && <small>{formatDay(s.deadline)}</small>}
                        </label>
                      </li>
                    ))}
                  </ul>
                )}
      </fieldset>
      <label className="sv-field is-wide"><span className="caption-3">Notes for the cameraman</span><textarea className="sv-input" rows={3} maxLength={5000} value={form.notes} onChange={(e) => set('notes', e.target.value)} placeholder="Outfit, lighting, who to call…" /></label>
      {error && <div className="sv-banner error is-wide" role="alert">{error}</div>}
      <div className="ag-confirm-actions is-wide">
        <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : shoot ? 'Save' : 'Plan shoot'}</button>
      </div>
    </form>
  );
}
