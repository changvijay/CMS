import { useEffect, useState, type FormEvent } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft } from '@phosphor-icons/react';
import { AgencySessionError, type AgencyRole, type AgencyShootsApi, type AgencyTeamApi, type Shoot, type ShootReport, type ShootStatus } from '../../services/agency';
import { localToday } from '../../services/scriptsApi';
import { errorMessage } from '../../utils/errors';
import { confirmDialog, formatDay, toast } from '../scripts/util';
import { TableSkeleton } from '../Skeleton';
import { LoadError } from './parts';
import { ShootDialog } from './ShootDialog';
import { linksOf, SHOOT_STATUS, timeText } from './shoots';
import { forgetAgencyData, useAgencyData } from './useAgencyData';

interface Props { api: AgencyShootsApi; teamApi: AgencyTeamApi; role: AgencyRole; onSessionEnd: () => void }

/** One shoot: when, where, what to record, and the cameraman's report. */
export function ShootPage({ api, teamApi, role, onSessionEnd }: Props) {
  const { id = '' } = useParams();
  const { loading, data, error, retry } = useAgencyData(`shoot:${id}`, () => api.load(id), onSessionEnd);
  if (loading) return <TableSkeleton rows={6} />;
  if (error || !data) return <LoadError message={error ?? 'Something went wrong.'} onRetry={retry} />;
  return <Details shoot={data} api={api} teamApi={teamApi} role={role} onSessionEnd={onSessionEnd} onChanged={() => { forgetAgencyData(); retry(); }} />;
}

const isWeb = (v: string) => /^https?:\/\//i.test(v);

function Details({ shoot, api, teamApi, role, onSessionEnd, onChanged }: Props & { shoot: Shoot; onChanged: () => void }) {
  const navigate = useNavigate();
  const back = (useLocation().state as { back?: string } | null)?.back ?? '/agency/shoots';
  const plans = role !== 'cameraman';
  const [status, setStatus] = useState<ShootStatus>(shoot.status);
  const [links, setLinks] = useState(shoot.footage_links.join('\n'));
  const [remarks, setRemarks] = useState(shoot.remarks);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const cancelled = shoot.status === 'cancelled';

  // Only what this person changed, so it can't undo what someone else saved meanwhile.
  const changed: Partial<ShootReport> = {
    ...(status !== shoot.status && { status }),
    ...(linksOf(links).join('\n') !== shoot.footage_links.join('\n') && { footage_links: linksOf(links) }),
    ...(remarks.trim() !== shoot.remarks && { remarks }),
  };
  const written = Object.keys(changed).length > 0;
  useEffect(() => {
    if (!written) return;
    const onLeave = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onLeave);
    return () => window.removeEventListener('beforeunload', onLeave);
  }, [written]);

  const dropChanges = async () => !written || confirmDialog({ title: 'Leave without saving?', body: 'Your changes to the report will be lost.', confirmLabel: 'Leave', danger: true });

  async function send(input: Partial<ShootReport>, done: string) {
    setBusy(true);
    setError('');
    try {
      await api.edit(shoot.id, input);
      toast(done);
      onChanged();
    } catch (err) {
      if (err instanceof AgencySessionError) return onSessionEnd();
      setError(errorMessage(err, 'Could not save.'));
      setBusy(false);
    }
  }
  const save = (e: FormEvent) => { e.preventDefault(); if (written) void send(changed, 'Report saved'); };
  const cancel = async () => {
    if (await confirmDialog({ title: 'Call off this shoot?', body: 'It moves to Done as cancelled, and the cameraman sees that. You can plan it again later.', confirmLabel: 'Call off', danger: true })) void send({ status: 'cancelled' }, 'Shoot called off');
  };

  const late = shoot.shoot_date < localToday() && !cancelled && shoot.status !== 'completed';
  return (
    <div className="sv ag-look ag-shoot">
      <header>
        <button type="button" className="sv-btn sv-btn-ghost sv-btn-sm" onClick={() => void dropChanges().then((ok) => { if (ok) navigate(back); })} aria-label="Back"><ArrowLeft size={16} aria-hidden="true" /></button>
        <h1>{shoot.username}</h1>
        <span className={`ag-tag is-${shoot.status}`}>{SHOOT_STATUS[shoot.status]}</span>
        {plans && !cancelled && shoot.status !== 'completed' && <button type="button" className="sv-btn sv-btn-ghost" disabled={busy} onClick={() => void cancel()}>Call off</button>}
        {plans && cancelled && <button type="button" className="sv-btn sv-btn-ghost" disabled={busy} onClick={() => void send({ status: 'scheduled' }, 'Shoot planned again')}>Plan again</button>}
        {plans && !cancelled && <button type="button" className="sv-btn sv-btn-primary" disabled={busy} onClick={() => void dropChanges().then((ok) => { if (ok) setEditing(true); })}>Change plan</button>}
      </header>

      <div className="ag-shoot-grid">
        <div>
          <section className="ag-card" aria-label="Plan">
            <dl>
              <div><dt>When</dt><dd className={late ? 'sv-bad' : ''}>{formatDay(shoot.shoot_date, { weekday: 'long', day: 'numeric', month: 'long' })}{shoot.start_time && `, ${timeText(shoot.start_time)}`}{late && ' (late)'}</dd></div>
              <div><dt>Where</dt><dd>{shoot.place ? <>{isWeb(shoot.place) ? <a href={shoot.place} target="_blank" rel="noreferrer">{shoot.place}</a> : <>{shoot.place} <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(shoot.place)}`} target="_blank" rel="noreferrer">Open in Maps</a></>}</> : 'Not set yet'}</dd></div>
              {plans && <div><dt>Cameraman</dt><dd>{shoot.cameraman ?? 'Nobody yet'}{shoot.cameraman_phone && <> <a href={`tel:${shoot.cameraman_phone.replace(/[^+\d]/g, '')}`}>{shoot.cameraman_phone}</a></>}</dd></div>}
            </dl>
            {shoot.notes && <p className="ag-shoot-notes">{shoot.notes}</p>}
          </section>
          <h2>{shoot.scripts.length ? `Scripts to record (${shoot.scripts.length})` : 'No scripts chosen yet'}</h2>
          {shoot.scripts.map((s, i) => (
            <details key={s.id} className="ag-card ag-shoot-script" open={i === 0}>
              <summary>{s.title}</summary>
              <p>{s.notes || 'This script has no text.'}</p>
              {s.reference && <p>Reference: {isWeb(s.reference) ? <a href={s.reference} target="_blank" rel="noreferrer">{s.reference}</a> : s.reference}</p>}
            </details>
          ))}
        </div>

        <form className="ag-card" onSubmit={save} aria-label="Report">
          <h2>Report</h2>
          {cancelled ? <p>This shoot was cancelled.</p> : (
            <>
              <div className="sv-field">
                <span className="caption-3">Status</span>
                <div className="sv-seg" role="group" aria-label="Status">
                  {(['scheduled', 'in_progress', 'completed'] as const).map((s) => <button key={s} type="button" className={s === status ? 'active' : ''} aria-pressed={s === status} onClick={() => setStatus(s)}>{SHOOT_STATUS[s]}</button>)}
                </div>
              </div>
              <label className="sv-field"><span className="caption-3">Footage links, one per line</span>
                <textarea className="sv-input" rows={3} value={links} onChange={(e) => { setLinks(e.target.value); setError(''); }} placeholder="https://drive.google.com/…" />
              </label>
              {shoot.footage_links.length > 0 && <ul className="ag-footage">{shoot.footage_links.map((l) => <li key={l}><a href={l} target="_blank" rel="noreferrer">{l}</a></li>)}</ul>}
              <label className="sv-field"><span className="caption-3">Remarks</span>
                <textarea className="sv-input" rows={4} maxLength={5000} value={remarks} onChange={(e) => { setRemarks(e.target.value); setError(''); }} placeholder="What was recorded, what is missing…" />
              </label>
              {status === 'completed' && !linksOf(links).length && <p>No footage link yet. You can save now and add it later.</p>}
            </>
          )}
          {error && <div className="sv-banner error" role="alert">{error}</div>}
          {!cancelled && <button type="submit" className="btn btn-primary" disabled={busy || !written}>{busy ? 'Saving…' : 'Save report'}</button>}
        </form>
      </div>

      {editing && <ShootDialog api={api} teamApi={teamApi} shoot={shoot} onSessionEnd={onSessionEnd} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); toast('Plan saved'); onChanged(); }} />}
    </div>
  );
}
