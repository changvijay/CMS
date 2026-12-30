import { useEffect, useEffectEvent, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Camera, CaretRight, WarningCircle } from '@phosphor-icons/react';
import { AgencySessionError, type AgencyRole, type AgencyScript, type AgencyScriptsApi, type AgencyUserLists } from '../../services/agency';
import { localToday, type ScriptInput } from '../../services/scriptsApi';
import { errorMessage } from '../../utils/errors';
import { ScriptFields, ScriptPaper, StatusSwitch } from '../scripts/ScriptFormParts';
import { confirmDialog, EMPTY_FORM, formatDay, toast, type ScriptForm } from '../scripts/util';
import { TableSkeleton } from '../Skeleton';
import { ApprovalBar, ReviewHistory } from './Approval';
import { LoadError } from './parts';
import { SHOOT_STATUS } from './shoots';
import { forgetAgencyData, useAgencyData } from './useAgencyData';

const NO_LISTS: AgencyUserLists = { folders: [], categories: [], goals: [], writers: [] };
const HOME = '/agency/scripts';

interface Props { api: AgencyScriptsApi; role: AgencyRole; onSessionEnd: () => void }

/** A blank script. ?user= and ?date= fill in the user and the deadline. */
export function NewScript({ api, role, onSessionEnd }: Props) {
  const [params] = useSearchParams();
  const today = localToday();
  const people = useAgencyData(`script-users:${today}`, () => api.users(today), onSessionEnd, { remember: true });
  if (people.loading) return <TableSkeleton rows={6} />;
  if (people.error || !people.data) return <LoadError message={people.error ?? 'Something went wrong.'} onRetry={people.retry} />;
  return <Editor api={api} role={role} onSessionEnd={onSessionEnd} people={people.data} startUser={params.get('user') ?? ''} initial={{ ...EMPTY_FORM, deadline: params.get('date') ?? '' }} />;
}

/** A script that is already in a user's list. */
export function EditScript({ api, role, onSessionEnd }: Props) {
  const { id = '' } = useParams();
  const { loading, data, error, retry } = useAgencyData(`script:${id}`, () => api.script(id), onSessionEnd);
  if (loading) return <TableSkeleton rows={6} />;
  if (error || !data) return <LoadError message={error ?? 'Something went wrong.'} onRetry={retry} />;
  const s = data.script;
  return (
    <Editor key={id} api={api} role={role} onSessionEnd={onSessionEnd} people={[data.user]} startUser={data.user.id} existing={data}
      initial={{ title: s.title, notes: s.notes, reference: s.reference, status: s.status, deadline: s.deadline ?? '', goal_id: s.goal_id ?? '', folder_id: s.folder_id ?? '', category_ids: s.category_ids }} />
  );
}

/** Only what was changed, so the rest of the script stays as the user has it. */
function changes(from: ScriptForm, to: ScriptForm): ScriptInput {
  const keys = (Object.keys(to) as (keyof ScriptForm)[]).filter((k) => JSON.stringify(to[k]) !== JSON.stringify(from[k]));
  return Object.fromEntries(keys.map((k) => [k, to[k]]));
}

/**
 * The same page as the editor in Scripts, plus whose script it is. It saves with the button, not while typing: this is
 * someone else's list, so nothing half-written should show up there.
 */
function Editor({ api, role, onSessionEnd, people, startUser, initial, existing }: Props & {
  people: { id: string; username: string }[]; startUser: string; initial: ScriptForm; existing?: AgencyScript;
}) {
  const navigate = useNavigate();
  const came = useLocation().state as { from?: string; back?: string } | null;
  const home = came?.back ?? HOME + (came?.from ?? ''); // the page they came from, or the overview with the chosen user
  const [userId, setUserId] = useState(startUser);
  const [form, setForm] = useState<ScriptForm>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const startWriter = existing?.writer?.id ?? '';
  const [writerId, setWriterId] = useState(startWriter);
  const lists = useAgencyData(`script-lists:${userId}`, () => (userId ? api.lists(userId) : Promise.resolve(NO_LISTS)), onSessionEnd, { remember: true });

  const set = <K extends keyof ScriptForm>(k: K, v: ScriptForm[K]) => { setForm((f) => ({ ...f, [k]: v })); setError(''); };
  const changed = changes(initial, form);
  const edited = Object.keys(changed).length > 0;
  const written = existing ? edited || writerId !== startWriter : Boolean(form.title.trim() || form.notes.trim());
  const user = people.find((u) => u.id === userId);

  // Folders, categories and goals are the user's own, so a choice made for one doesn't fit another.
  const chooseUser = (id: string) => {
    setUserId(id);
    setWriterId('');
    setForm((f) => ({ ...f, folder_id: '', goal_id: '', category_ids: [] }));
    setError('');
  };

  /** Saves what changed. With `submit` the script then waits for approval; with `then` that step follows once it is saved. */
  async function save({ submit = false, then, done }: { submit?: boolean; then?: () => Promise<unknown>; done?: string } = {}) {
    if (busy) return;
    if (!user) return setError('Choose a client.');
    if (!form.title.trim()) return setError('Add a title.');
    if (existing && !written && !then) return navigate(home);
    setBusy(true);
    setError('');
    let saved = false;
    try {
      if (existing) {
        if (writerId !== startWriter) await api.assign(existing.script.id, writerId);
        if (edited) await api.edit(existing.script.id, { ...changed, modified_at: existing.script.modified_at });
      } else await api.add({ ...form, user_id: user.id, ...(writerId && { writer_id: writerId }), submit });
      saved = written;
      forgetAgencyData();
      await then?.();
      toast(done ?? (existing ? `Changes saved for ${user.username}` : submit ? 'Submitted for approval' : 'Draft saved'));
      navigate(home);
    } catch (err) {
      if (err instanceof AgencySessionError) return onSessionEnd();
      // The text is saved and only the step after it failed: this page holds an old version now, so leave it.
      if (saved) {
        toast(`Your changes are saved, but not more: ${errorMessage(err, 'the next step failed.')}`, 'error');
        return navigate(home);
      }
      setError(errorMessage(err, 'Could not save.'));
      setBusy(false);
    }
  }

  const leave = async (to = home, state?: unknown) => {
    if (written && !(await confirmDialog({ title: 'Leave without saving?', body: existing ? 'Your changes to this script will be lost.' : 'What you wrote here will be lost.', confirmLabel: 'Leave', danger: true }))) return;
    navigate(to, { state });
  };

  const saveNow = useEffectEvent(() => void save());
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveNow(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => {
    if (!written) return;
    const onLeave = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onLeave);
    return () => window.removeEventListener('beforeunload', onLeave);
  }, [written]);

  return (
    <div className="sv ag-new">
      <div className="sv-editor">
        <div className="sv-editor-bar">
          <button type="button" className="sv-btn sv-btn-ghost sv-btn-sm" onClick={() => void leave()} aria-label="Back to scripts"><ArrowLeft size={16} aria-hidden="true" /></button>
          <nav className="sv-crumbs caption-4" aria-label="Breadcrumb">
            <Link to={HOME} onClick={(e) => { e.preventDefault(); void leave(); }}>Scripts</Link>
            {user && <><CaretRight size={12} aria-hidden="true" /><span>{user.username}</span></>}
            <CaretRight size={12} aria-hidden="true" /><span aria-current="page" className="sv-ellipsis">{form.title.trim() || 'Untitled'}</span>
          </nav>
          <StatusSwitch value={form.status} onChange={(s) => set('status', s)} />
          {!existing && <button type="button" className="sv-btn sv-btn-ghost" disabled={busy} onClick={() => void save()}>Save draft</button>}
          <button type="button" className="sv-btn sv-btn-primary" disabled={busy} onClick={() => void save({ submit: !existing })}>{busy ? 'Saving…' : existing ? 'Save changes' : 'Submit for approval'}</button>
        </div>

        {error && <div className="sv-banner error" role="alert"><WarningCircle size={18} weight="fill" aria-hidden="true" />{error}</div>}

        {existing && (
          <ApprovalBar script={existing} role={role} busy={busy} edited={edited}
            onStep={(step, done) => void save({ then: () => api.review(existing.script.id, step), done })} />
        )}

        <div className="sv-editor-grid">
          <ScriptPaper form={form} set={set} autoFocus={!existing} footnote={`Saved when you press ${existing ? 'Save changes' : 'Save draft'} · Ctrl/⌘ S`} />
          <aside className="sv-side">
            <div className="sv-fields">
              <label className="sv-field">
                <span className="caption-3">Client</span>
                {existing ? <span className="body-5">{existing.user.username} (ID {existing.user.id})</span> : (
                  <select className="sv-input" required value={user ? userId : ''} onChange={(e) => chooseUser(e.target.value)}>
                    <option value="">Choose a client</option>
                    {[...people].sort((a, b) => a.username.localeCompare(b.username)).map((u) => <option key={u.id} value={u.id}>{u.username} (ID {u.id})</option>)}
                  </select>
                )}
                {lists.error && <span className="caption-4 sv-bad" role="alert">Folders, categories and goals didn’t load. <button type="button" className="sv-link caption-3" onClick={lists.retry}>Try again</button></span>}
              </label>
              {role !== 'writer' && user && (
                <label className="sv-field">
                  <span className="caption-3">Script writer</span>
                  <select className="sv-input" value={writerId} onChange={(e) => { setWriterId(e.target.value); setError(''); }}>
                    <option value="">Nobody yet</option>
                    {existing?.writer && !lists.data?.writers.some((w) => w.id === existing.writer?.id) && <option value={existing.writer.id}>{existing.writer.name} (not in this team now)</option>}
                    {lists.data?.writers.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                  </select>
                  {lists.data && !lists.data.writers.length && <span className="caption-4 sv-soft">No writers for this client yet. In Team, give the client a producer who has writers.</span>}
                </label>
              )}
              <ScriptFields form={form} set={set} folders={lists.data?.folders ?? []} categories={lists.data?.categories ?? []} goals={lists.data?.goals ?? []} />
            </div>
            {existing && role !== 'writer' && existing.approved_status === 'approved' && (
              <section className="sv-fields ag-reviews" aria-label="Shoots">
                <h2 className="caption-3">Shoots</h2>
                {existing.shoots.length > 0 && (
                  <ul className="ag-script-shoots">
                    {existing.shoots.map((s) => <li key={s.id}><button type="button" className="sv-link" onClick={() => void leave(`/agency/shoots/${s.id}`, { back: `/agency/scripts/${existing.script.id}` })}>{formatDay(s.shoot_date)}</button><small>{[s.cameraman ?? 'No cameraman yet', SHOOT_STATUS[s.status]].join(', ')}</small></li>)}
                  </ul>
                )}
                {form.status !== 'completed' && <button type="button" className="sv-btn sv-btn-ghost" onClick={() => void leave(`/agency/shoots?user=${existing.user.id}&script=${existing.script.id}`)}><Camera size={16} aria-hidden="true" /> Plan a shoot</button>}
              </section>
            )}
            {existing && existing.reviews.length > 0 && <ReviewHistory reviews={existing.reviews} />}
          </aside>
        </div>
      </div>
    </div>
  );
}
