import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowsClockwise, CaretRight, CheckCircle, CircleNotch, Folder, Robot, SlidersHorizontal, Trash, WarningCircle } from '@phosphor-icons/react';
import { createScript, deleteScript, getScript, updateScript, type Script, type ScriptInput } from '../../services/scriptsApi';
import { errorMessage } from '../../utils/errors';
import { useLive } from '../workspace/useLive';
import AiAssistant from './AiAssistant';
import { ScriptFields, ScriptPaper, StatusSwitch } from './ScriptFormParts';
import { SkeletonRows } from './shared';
import { clearDraft, draftKey, draftToOpen, readDraft, writeDraft } from './draft';
import { EMPTY_FORM, KEY, confirmDialog, forgetScripts, refreshScripts, toast, useCategories, useFolders, useGoals, type ScriptForm as Form } from './util';

/** How long after the last key the text is kept in this browser. Nothing is sent to the server until Sync is pressed. */
const DRAFT_MS = 500;

const fromScript = (s: Script): Form => ({
  title: s.title, notes: s.notes, reference: s.reference, status: s.status, deadline: s.deadline ?? '', goal_id: s.goal_id ?? '', folder_id: s.folder_id ?? '', category_ids: s.category_ids,
});

/** Loads the script (or starts a blank one, with ?date= as the deadline) and hands it to the form. */
export default function ScriptEditor({ token, userId, id }: { token: string; userId: string | number | null; id: string }) {
  const isNew = id === 'new';
  const [params] = useSearchParams();
  // Always read again, never only from memory: the agency may have changed it, and saving an old copy would undo that.
  const existing = useLive(() => getScript(token, id), `${KEY}item:${id}`, !isNew);
  // Asked for here so they travel in the same request as the script; the form below reads them from memory.
  useCategories(token);
  useGoals(token);
  useFolders(token);

  if (isNew) return <EditorForm token={token} userId={userId} initialId={null} initial={{ ...EMPTY_FORM, deadline: params.get('date') ?? '', folder_id: params.get('folder') ?? '' }} />;
  if (existing.error) return <div className="sv-banner error">{existing.error} <Link className="sv-link" to="/scripts/library">Back to scripts</Link></div>;
  // Later background refreshes must not wipe typing, so the form only takes the first copy it is given.
  if (!existing.data) return <SkeletonRows rows={4} tall />;
  return <EditorForm token={token} userId={userId} initialId={id} initial={fromScript(existing.data)} />;
}

type SaveState = 'idle' | 'saving' | 'error';

function EditorForm({ token, userId, initialId, initial }: { token: string; userId: string | number | null; initialId: string | null; initial: Form }) {
  const navigate = useNavigate();
  const cats = useCategories(token);
  const goals = useGoals(token);
  const foldersState = useFolders(token);
  const folders = foldersState.data?.folders ?? [];

  const [scriptId, setScriptId] = useState<string | null>(initialId);
  // Text typed here earlier and never synced. It opens by itself unless the script changed in the CMS since then.
  const [opened] = useState(() => draftToOpen(readDraft(draftKey(userId, initialId)), initial));
  const [form, setForm] = useState<Form>(opened.form);
  const [older, setOlder] = useState(opened.older);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveError, setSaveError] = useState('');
  const [panel, setPanel] = useState<'details' | 'ai'>('details');
  /** What the server has. */
  const [synced, setSynced] = useState(() => JSON.stringify(initial));
  const busy = useRef(false);
  const dirty = JSON.stringify(form) !== synced;
  const key = draftKey(userId, scriptId);

  const save = async () => {
    if (busy.current || !dirty) return;
    if (!form.title.trim()) { setSaveState('error'); setSaveError('Add a title to sync'); return; }
    const snapshot = JSON.stringify(form);
    const input: ScriptInput = { ...form, title: form.title.trim(), deadline: form.deadline || null, goal_id: form.goal_id || null, folder_id: form.folder_id || null };
    busy.current = true;
    setSaveState('saving');
    setSaveError('');
    try {
      if (scriptId) {
        await updateScript(token, scriptId, input);
      } else {
        const s = await createScript(token, input);
        setScriptId(s.id);
        // Swap the address without remounting the editor, so typing is not interrupted.
        window.history.replaceState(window.history.state, '', `/scripts/library/${s.id}`);
      }
      clearDraft(key);
      setSynced(snapshot);
      setOlder(null);
      setSaveState('idle');
      forgetScripts();
    } catch (err) {
      setSaveState('error');
      setSaveError(errorMessage(err, 'Could not sync'));
    } finally {
      busy.current = false;
    }
  };

  const keepDraft = useEffectEvent(() => {
    if (dirty) writeDraft(key, { form, base: synced });
    else if (!older) clearDraft(key);
  });
  useEffect(() => {
    const t = setTimeout(keepDraft, DRAFT_MS);
    return () => clearTimeout(t);
  }, [form, synced]);

  // Ctrl/Cmd+S syncs. Closing the tab with text that isn't live asks first.
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); void save(); }
  });
  const onLeave = useEffectEvent((e: BeforeUnloadEvent) => { keepDraft(); if (dirty) e.preventDefault(); });
  // Going to another page of the CMS keeps the text here, and says that it isn't live.
  const deleted = useRef(false);
  const onClose = useEffectEvent(() => {
    if (!dirty || deleted.current) return;
    keepDraft();
    toast('Saved in this browser, not live. Open the script and press Sync.', 'info');
  });
  useEffect(() => {
    const k = (e: KeyboardEvent) => onKey(e);
    const l = (e: BeforeUnloadEvent) => onLeave(e);
    window.addEventListener('keydown', k);
    window.addEventListener('beforeunload', l);
    return () => { window.removeEventListener('keydown', k); window.removeEventListener('beforeunload', l); onClose(); };
  }, []);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    if (saveState === 'error') setSaveState('idle');
  };

  // Back goes to the folder the script is in now.
  const libraryHref = form.folder_id ? `/scripts/library?folder=${form.folder_id}` : '/scripts/library';
  const folder = folders.find((f) => f.id === form.folder_id) ?? null;
  const back = () => navigate(libraryHref);

  const remove = async () => {
    if (!scriptId) { deleted.current = true; clearDraft(key); navigate('/scripts/library'); return; }
    if (!(await confirmDialog({ title: 'Delete this script?', body: `“${form.title || 'Untitled'}” will be removed for good.`, confirmLabel: 'Delete', danger: true }))) return;
    try {
      await deleteScript(token, scriptId);
      deleted.current = true;
      clearDraft(key);
      refreshScripts();
      toast('Script deleted');
      navigate(libraryHref);
    } catch (err) {
      toast(errorMessage(err, 'Could not delete the script.'), 'error');
    }
  };

  const acceptAi = (text: string) => {
    const before = form.notes;
    set('notes', text);
    toast('Notes replaced with the AI version', 'ok', { label: 'Undo', run: () => set('notes', before) });
  };

  return (
    <div className="sv-editor">
      <div className="sv-editor-bar">
        <button type="button" className="sv-btn sv-btn-ghost sv-btn-sm" onClick={back} aria-label={`Back to ${folder?.name ?? 'library'}`}><ArrowLeft size={16} aria-hidden="true" /></button>
        <nav className="sv-crumbs caption-4" aria-label="Breadcrumb">
          <Link to="/scripts/library">Library</Link>
          {folder && <><CaretRight size={12} aria-hidden="true" /><Link to={libraryHref} style={{ ['--folder' as string]: folder.color }} className="sv-crumb-folder"><Folder size={14} weight="fill" aria-hidden="true" />{folder.name}</Link></>}
          <CaretRight size={12} aria-hidden="true" /><span aria-current="page" className="sv-ellipsis">{form.title.trim() || 'Untitled'}</span>
        </nav>
        <StatusSwitch value={form.status} onChange={(v) => set('status', v)} />
        <span className={`sv-save caption-4 ${saveState === 'error' ? 'error' : dirty ? 'unsynced' : 'saved'}`} role="status" aria-live="polite">
          {saveState === 'error' ? <><WarningCircle size={14} weight="fill" aria-hidden="true" /> {saveError || 'Not synced'}</>
            : dirty ? 'Saved in this browser, not live'
              : scriptId ? <><CheckCircle size={14} weight="fill" aria-hidden="true" /> Live</> : 'New script'}
        </span>
        <button type="button" className="sv-btn sv-btn-primary sv-btn-sm" onClick={() => void save()} disabled={!dirty || saveState === 'saving'} title="Sync (Ctrl/⌘ S)">
          {saveState === 'saving' ? <CircleNotch size={16} className="sv-spin" aria-hidden="true" /> : <ArrowsClockwise size={16} aria-hidden="true" />} {saveState === 'saving' ? 'Syncing…' : 'Sync'}
        </button>
        <button type="button" className="sv-icon-btn sv-danger-btn" onClick={remove} aria-label="Delete script" title="Delete script"><Trash size={18} /></button>
      </div>

      {older && (
        <div className="sv-banner warn" role="status">
          <span className="body-5">{initialId ? 'This browser has text that was never synced, and the script has changed since. Which one do you want?' : `You started “${older.title || 'Untitled'}” here and never synced it.`}</span>
          <button type="button" className="sv-link" onClick={() => { setForm(older); setOlder(null); }}>{initialId ? 'Use my text' : 'Continue it'}</button>
          <button type="button" className="sv-link" onClick={() => { clearDraft(key); setOlder(null); }}>{initialId ? 'Keep the live one' : 'Start a new one'}</button>
        </div>
      )}

      {/* Until one is chosen nothing can be typed, so neither text can overwrite the other. */}
      <div className="sv-editor-grid" inert={Boolean(older)}>
        <ScriptPaper form={form} set={set} autoFocus={!initialId} footnote="Live only after you press Sync · Ctrl/⌘ S" />

        <aside className="sv-side">
          <div className="sv-seg sv-side-tabs" role="tablist" aria-label="Side panel">
            <button type="button" role="tab" aria-selected={panel === 'details'} className={panel === 'details' ? 'active' : ''} onClick={() => setPanel('details')}><SlidersHorizontal size={16} aria-hidden="true" /> Details</button>
            <button type="button" role="tab" aria-selected={panel === 'ai'} className={panel === 'ai' ? 'active' : ''} onClick={() => setPanel('ai')}><Robot size={16} aria-hidden="true" /> AI assistant</button>
          </div>

          {panel === 'ai' ? <AiAssistant token={token} content={form.notes} onAccept={acceptAi} /> : (
            <div className="sv-fields">
              <ScriptFields form={form} set={set} folders={folders} categories={cats.data?.categories ?? []} goals={goals.data ?? []}
                manageCategories={<Link to="/scripts/settings?section=categories" className="sv-link caption-3">Manage</Link>} />

              <button type="button" className="sv-ai-promo" onClick={() => setPanel('ai')}>
                <Robot size={20} weight="duotone" aria-hidden="true" />
                <span><span className="title-4">Stuck on the hook?</span><span className="caption-5 sv-soft">Ask the AI assistant to enhance, add a hook, fix grammar or shorten.</span></span>
              </button>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
