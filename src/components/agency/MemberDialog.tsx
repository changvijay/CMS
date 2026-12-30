import { useState, type FormEvent, type ReactNode } from 'react';
import { AgencySessionError, type AgencyMember, type AgencyTeam, type AgencyTeamApi, type MemberInput, type MemberRole } from '../../services/agency';
import { errorMessage } from '../../utils/errors';
import { Modal } from '../workspace/ui';
import { GenderField } from './Face';
import { LoadError } from './parts';
import { ROLE_LABEL } from './team';
import { useAgencyData } from './useAgencyData';

/** A dialog that needs the team, to choose a producer. Remembered from the Team page, so it usually opens at once. */
export function WithTeam({ api, onSessionEnd, onClose, children }: { api: AgencyTeamApi; onSessionEnd: () => void; onClose: () => void; children: (team: AgencyTeam) => ReactNode }) {
  const { data, error, retry } = useAgencyData('team', api.load, onSessionEnd, { remember: true });
  if (data) return children(data);
  return <Modal title="Edit" onClose={onClose}>{error ? <LoadError message={error} onRetry={retry} /> : <p role="status">Loading…</p>}</Modal>;
}

const BLANK: MemberInput = { full_name: '', email: '', password: '', phone: '', role: 'writer', employment_type: 'internal', joining_date: '', producer_id: '', skills: '', is_active: true };

/** Adds an employee (of `startRole` and under `startProducer` when given), or changes one. */
export function MemberDialog({ member, startRole, startProducer, team, api, onSaved, onClose, onSessionEnd }: {
  member: AgencyMember | null; startRole?: MemberRole; startProducer?: string; team: AgencyTeam; api: AgencyTeamApi; onSaved: (message: string) => void; onClose: () => void; onSessionEnd: () => void;
}) {
  const producers = team.members.filter((m) => m.role === 'producer' && m.id !== member?.id && (m.is_active || m.id === member?.producer_id));
  const [form, setForm] = useState<MemberInput>(() => {
    if (!member) return { ...BLANK, role: startRole ?? (producers.length ? 'writer' : 'producer'), producer_id: startProducer ?? '' };
    const { full_name, email, phone, role, employment_type, skills, is_active } = member;
    return { full_name, email, phone, role, employment_type, skills, is_active, gender: member.gender ?? undefined, password: '', joining_date: member.joining_date ?? '', producer_id: member.producer_id ?? '' };
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = <K extends keyof MemberInput>(k: K, v: MemberInput[K]) => { setForm((f) => ({ ...f, [k]: v })); setError(''); };

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const { password, ...rest } = form;
      if (member) await api.edit(member.id, password ? form : rest);
      else await api.add(form);
      onSaved(member ? `${form.full_name.trim()} saved` : `${form.full_name.trim()} added. Send them the login address, email and password.`);
    } catch (err) {
      if (err instanceof AgencySessionError) return onSessionEnd();
      setError(errorMessage(err, 'Could not save.'));
      setBusy(false);
    }
  }

  return (
    <Modal title={member ? `${member.full_name}, ${member.employee_id}` : startRole ? `Add ${startRole === 'finance' ? 'finance employee' : ROLE_LABEL[startRole].toLowerCase()}` : 'Add employee'} onClose={onClose}>
      <form className="sv ag-member" onSubmit={(e) => void save(e)}>
        <label className="sv-field"><span className="caption-3">Full name</span><input className="sv-input" required maxLength={100} autoComplete="off" value={form.full_name} onChange={(e) => set('full_name', e.target.value)} /></label>
        <label className="sv-field"><span className="caption-3">Role</span>
          <select className="sv-input" value={form.role} onChange={(e) => set('role', e.target.value as MemberRole)}>
            {(Object.keys(ROLE_LABEL) as MemberRole[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </select>
        </label>
        <label className="sv-field"><span className="caption-3">Email (their login)</span><input className="sv-input" type="email" required maxLength={255} autoComplete="off" value={form.email} onChange={(e) => set('email', e.target.value)} /></label>
        <label className="sv-field"><span className="caption-3">{member ? 'New password' : 'Password'}</span>
          <input className="sv-input" type="text" required={!member} minLength={8} autoComplete="off" value={form.password} onChange={(e) => set('password', e.target.value)} placeholder={member ? 'Empty keeps the current one' : 'At least 8 characters'} />
        </label>
        {form.role !== 'producer' && form.role !== 'finance' && (
          <label className="sv-field"><span className="caption-3">Producer</span>
            <select className="sv-input" value={form.producer_id ?? ''} onChange={(e) => set('producer_id', e.target.value)}>
              <option value="">No producer yet</option>
              {producers.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
            </select>
          </label>
        )}
        <label className="sv-field"><span className="caption-3">Employment</span>
          <select className="sv-input" value={form.employment_type} onChange={(e) => set('employment_type', e.target.value as MemberInput['employment_type'])}>
            <option value="internal">Internal</option><option value="outsourced">Outsourced</option>
          </select>
        </label>
        <label className="sv-field"><span className="caption-3">Mobile number</span><input className="sv-input" type="tel" maxLength={20} autoComplete="off" value={form.phone} onChange={(e) => set('phone', e.target.value)} /></label>
        <label className="sv-field"><span className="caption-3">Joining date</span><input className="sv-input" type="date" value={form.joining_date ?? ''} onChange={(e) => set('joining_date', e.target.value)} /></label>
        <label className="sv-field is-wide"><span className="caption-3">Skills</span><input className="sv-input" maxLength={500} value={form.skills} onChange={(e) => set('skills', e.target.value)} placeholder="Hooks, finance, Tamil…" /></label>
        {form.role === 'finance' && <p className="is-wide">Finance sees every client, their scripts and all amounts, and changes no scripts.</p>}
        <div className="is-wide"><GenderField value={form.gender} onChange={(g) => set('gender', g)} /></div>
        {member && <label className="ws-check is-wide"><input type="checkbox" checked={form.is_active} onChange={(e) => set('is_active', e.target.checked)} />Active. Turning this off ends their sign-in and keeps their work.</label>}
        {error && <div className="sv-banner error is-wide" role="alert">{error}</div>}
        <div className="ag-confirm-actions is-wide">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : member ? 'Save' : 'Add employee'}</button>
        </div>
      </form>
    </Modal>
  );
}
