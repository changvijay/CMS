import { useCallback, useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CaretRight, DownloadSimple, Folder, Kanban, UploadSimple, ListBullets, MagnifyingGlass, NotePencil, PencilSimple, Plus, Trash, X } from '@phosphor-icons/react';
import {
  bulkDeleteScripts, bulkMoveScripts, downloadExport, getBoard, listScripts, updateScript, type Script, type ScriptRow, type ScriptCategory, type ScriptFolder, type ScriptStatus,
} from '../../services/scriptsApi';
import { errorMessage } from '../../utils/errors';
import { Modal } from '../workspace/ui';
import ImportPanel from './ImportPanel';
import DailyIdeaCard from './DailyIdeaCard';
import { DeleteFolderModal, FolderChip, FolderModal, MoveModal, NewFolderChip } from './Folders';
import { DeadlineChip, EmptyState, SkeletonRows, StatusDot, StatusSelect } from './shared';
import {
  STATUSES, STATUS_LABEL, confirmDialog, readLibraryView, refreshScripts, saveLibraryView, toast, useCategories, useFolders, useScriptsData,
} from './util';

type FolderModalState = { kind: 'edit'; folder: ScriptFolder | null; then?: (f: ScriptFolder) => void } | { kind: 'delete'; folder: ScriptFolder } | null;

/**
 * /scripts/library            → folders in a row on top, then the scripts that are in no folder, as a board or list
 * /scripts/library?folder=12  → that folder's scripts, same board or list
 * Typing in search on the library home searches every script, in every folder.
 */
export default function ScriptLibrary({ token }: { token: string }) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const folderParam = params.get('folder');
  const [query, setQuery] = useState('');
  const [q, setQ] = useState('');
  const [modal, setModal] = useState<FolderModalState>(null);
  const cats = useCategories(token);
  const foldersState = useFolders(token);
  const categories = cats.data?.categories ?? [];
  const folders = foldersState.data?.folders ?? [];
  const colors = foldersState.data?.colors ?? cats.data?.colors ?? [];

  // Search waits for a pause in typing.
  useEffect(() => {
    const t = setTimeout(() => setQ(query.trim()), 300);
    return () => clearTimeout(t);
  }, [query]);

  const changeStatus = async (s: Pick<Script, 'id' | 'title'>, next: ScriptStatus) => {
    try {
      await updateScript(token, s.id, { status: next });
      refreshScripts();
      toast(`“${s.title}” moved to ${STATUS_LABEL[next]}`);
    } catch (err) {
      toast(errorMessage(err, 'Could not change the status.'), 'error');
    }
  };

  const folder = folderParam ? folders.find((f) => f.id === folderParam) ?? null : null;
  const missing = Boolean(folderParam && foldersState.data && !folder);
  const openNewFolder = (then?: (f: ScriptFolder) => void) => setModal({ kind: 'edit', folder: null, then });
  const shared = { token, categories, folders, onStatus: changeStatus, onNewFolder: openNewFolder };

  return (
    <div className="sv-stack">
      {!folderParam && <DailyIdeaCard token={token} />}

      {folder ? (
        <FolderHeader token={token} folder={folder} onEdit={() => setModal({ kind: 'edit', folder })} onDelete={() => setModal({ kind: 'delete', folder })} />
      ) : !folderParam && (
        <section className="sv-folder-section" aria-label="Folders">
          <h2 className="caption-3 sv-group-title">Folders {folders.length > 0 && <span className="sv-count">{folders.length}</span>}</h2>
          {foldersState.error ? <div className="sv-banner error">{foldersState.error}</div> : (
            <ul className="sv-folder-row">
              {folders.map((f) => <FolderChip key={f.id} folder={f} onEdit={() => setModal({ kind: 'edit', folder: f })} onDelete={() => setModal({ kind: 'delete', folder: f })} />)}
              <NewFolderChip onClick={() => openNewFolder((f) => navigate(`/scripts/library?folder=${f.id}`))} />
              {foldersState.data && !folders.length && <li className="caption-5 sv-soft sv-folder-hint">Group scripts by project, for example one folder per movie.</li>}
            </ul>
          )}
        </section>
      )}

      {missing ? (
        <EmptyState icon={<Folder size={28} weight="duotone" />} title="Folder not found" body="It may have been deleted.">
          <Link className="sv-btn sv-btn-primary" to="/scripts/library">Back to library</Link>
        </EmptyState>
      ) : (
        <ScriptsArea {...shared} folder={folder} folderId={folderParam} q={q} query={query} setQuery={setQuery} />
      )}

      {modal?.kind === 'edit' && <FolderModal token={token} folder={modal.folder} colors={colors} onClose={() => setModal(null)} onSaved={modal.then} />}
      {modal?.kind === 'delete' && (
        <DeleteFolderModal token={token} folder={modal.folder} onClose={() => setModal(null)}
          onDeleted={() => { if (folderParam === modal.folder.id) navigate('/scripts/library'); }} />
      )}
    </div>
  );
}

const pct = (done: number, total: number) => (total ? Math.round((done / total) * 100) : 0);

function FolderHeader({ token, folder, onEdit, onDelete }: { token: string; folder: ScriptFolder; onEdit: () => void; onDelete: () => void }) {
  const p = pct(folder.done_count, folder.script_count);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const exportFolder = async () => {
    setExporting(true);
    try {
      await downloadExport(token, folder.id);
      toast(`Exported ${folder.script_count} script${folder.script_count === 1 ? '' : 's'} from ${folder.name}`);
    } catch (err) {
      toast(errorMessage(err, 'Could not export the folder.'), 'error');
    } finally {
      setExporting(false);
    }
  };
  return (
    <header className="sv-folder-head" style={{ ['--folder' as string]: folder.color }}>
      <nav className="sv-crumbs caption-4" aria-label="Breadcrumb">
        <Link to="/scripts/library">Library</Link><CaretRight size={12} aria-hidden="true" /><span aria-current="page" className="sv-ellipsis">{folder.name}</span>
      </nav>
      <div className="sv-folder-head-main">
        <Folder size={28} weight="fill" className="sv-folder-tint" aria-hidden="true" />
        <div className="sv-grow">
          <h1 className="heading-6 sv-ellipsis">{folder.name}</h1>
          <p className="caption-2 sv-soft">
            {folder.script_count} script{folder.script_count === 1 ? '' : 's'}{folder.script_count ? ` · ${folder.done_count} completed (${p}%)` : ''}
            {folder.description ? ` · ${folder.description}` : ''}
          </p>
        </div>
        <div className="sv-folder-actions">
          <button type="button" className="sv-btn sv-btn-ghost sv-btn-sm" onClick={() => setImporting(true)}><UploadSimple size={16} aria-hidden="true" /> Import</button>
          <button type="button" className="sv-btn sv-btn-ghost sv-btn-sm" onClick={exportFolder} disabled={exporting || folder.script_count === 0}
            title={folder.script_count === 0 ? 'The folder is empty' : `Download ${folder.name} as Excel`}>
            <DownloadSimple size={16} aria-hidden="true" /> {exporting ? 'Exporting…' : 'Export'}
          </button>
          <button type="button" className="sv-icon-btn" onClick={onEdit} aria-label="Edit folder"><PencilSimple size={18} /></button>
          <button type="button" className="sv-icon-btn sv-danger-btn" onClick={onDelete} aria-label="Delete folder"><Trash size={18} /></button>
        </div>
      </div>
      {importing && (
        <Modal title={`Import into ${folder.name}`} onClose={() => setImporting(false)}>
          <ImportPanel token={token} folderId={folder.id} folderName={folder.name} onDone={() => setImporting(false)} />
        </Modal>
      )}
      {folder.script_count > 0 && <span className="sv-folder-bar" aria-hidden="true"><span style={{ transform: `scaleX(${p / 100})` }} /></span>}
    </header>
  );
}

/** Search, filters and the Board/List of scripts: the loose ones on the library home, or one folder's. */
function ScriptsArea({ token, categories, folders, folder, folderId, q, query, setQuery, onStatus, onNewFolder }: {
  token: string; categories: ScriptCategory[]; folders: ScriptFolder[]; folder: ScriptFolder | null; folderId: string | null; q: string; query: string; setQuery: (v: string) => void;
  onStatus: (s: ScriptRow, st: ScriptStatus) => void; onNewFolder: (then?: (f: ScriptFolder) => void) => void;
}) {
  const [view, setView] = useState<'board' | 'list'>(readLibraryView);
  const [category, setCategory] = useState('');
  const changeView = (v: 'board' | 'list') => { setView(v); setArchive(false); saveLibraryView(v); };
  // The board links to its archived scripts; they open in the list.
  const [archive, setArchive] = useState(false);
  const searchingAll = !folderId && Boolean(q);
  // Home shows only scripts outside folders; a search on the home page looks in every folder.
  const apiFolder = folderId ? folderId : searchingAll ? '' : 'none';
  const newHref = folder ? `/scripts/library/new?folder=${folder.id}` : '/scripts/library/new';

  return (
    <section className="sv-stack" aria-label="Scripts">
      {!folder && <h2 className="caption-3 sv-group-title">Scripts</h2>}
      <div className="sv-toolbar">
        <label className="sv-search">
          <MagnifyingGlass size={18} aria-hidden="true" />
          <input type="search" placeholder={folder ? `Search in ${folder.name}` : 'Search all scripts, including folders'} value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search scripts" />
          {query && <button type="button" className="sv-search-clear" onClick={() => setQuery('')} aria-label="Clear search"><X size={14} /></button>}
        </label>
        <select className="sv-select" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category">
          <option value="">All categories</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <div className="sv-seg" role="group" aria-label="View">
          <button type="button" className={view === 'board' ? 'active' : ''} aria-pressed={view === 'board'} onClick={() => changeView('board')}><Kanban size={16} aria-hidden="true" /> Board</button>
          <button type="button" className={view === 'list' ? 'active' : ''} aria-pressed={view === 'list'} onClick={() => changeView('list')}><ListBullets size={16} aria-hidden="true" /> List</button>
        </div>
        {folder && <Link className="sv-btn sv-btn-primary" to={newHref}><Plus size={16} weight="bold" aria-hidden="true" /> New script here</Link>}
      </div>

      {view === 'board'
        ? <Board token={token} q={q} category={category} folder={apiFolder} newHref={newHref} folders={folders} showFolder={searchingAll} onStatus={onStatus} inFolder={Boolean(folderId)} onArchive={() => { setView('list'); setArchive(true); }} />
        : <List key={`${apiFolder}:${q}:${category}:${archive}`} startStatus={archive ? 'archived' : ''} token={token} q={q} category={category} folder={apiFolder} folders={folders}
          onStatus={onStatus} onNewFolder={onNewFolder} currentFolder={searchingAll ? 'mixed' : folderId} newHref={newHref} showFolder={searchingAll} />}
    </section>
  );
}

const COLUMN_HINT: Record<ScriptStatus, string> = {
  not_started: 'Ideas and drafts waiting for you',
  in_progress: 'Being written or recorded',
  completed: 'Ready or published',
};

/** Three columns by status. Drag a card to another column to change its status. */
function Board({ token, q, category, folder, newHref, folders, showFolder, inFolder, onStatus, onArchive }: {
  token: string; q: string; category: string; folder: string; newHref: string; folders: ScriptFolder[];
  showFolder: boolean; inFolder: boolean; onStatus: (s: ScriptRow, st: ScriptStatus) => void; onArchive: () => void;
}) {
  const board = useScriptsData(() => getBoard(token, { q, category, folder }), `board:${folder}:${q}:${category}`);
  const [dragging, setDragging] = useState<ScriptRow | null>(null);
  const [over, setOver] = useState<ScriptStatus | null>(null);

  if (board.error && !board.data) return <div className="sv-banner error" role="alert">{board.error}</div>;
  if (board.data && !board.data.archived && STATUSES.every((s) => !board.data?.columns[s].total)) {
    return q || category ? (
      <EmptyState icon={<MagnifyingGlass size={28} weight="duotone" />} title="No scripts match" body="Try another word, or clear the category filter." />
    ) : (
      <EmptyState icon={<NotePencil size={28} weight="duotone" />} title={inFolder ? 'This folder is empty' : 'No scripts outside folders'}
        body={inFolder ? 'Write the first script for this project.' : 'Write a script here, or open a folder above to see its scripts.'}>
        <Link className="sv-btn sv-btn-primary" to={newHref}><Plus size={16} weight="bold" aria-hidden="true" /> New script</Link>
      </EmptyState>
    );
  }

  const drop = (status: ScriptStatus) => (e: DragEvent) => {
    e.preventDefault();
    setOver(null);
    if (dragging && dragging.status !== status) onStatus(dragging, status);
    setDragging(null);
  };

  const card = (s: ScriptRow) => (
    <li key={s.id} draggable onDragStart={(e) => { setDragging(s); e.dataTransfer.effectAllowed = 'move'; }} onDragEnd={() => { setDragging(null); setOver(null); }}
      className={`sv-tile ${dragging?.id === s.id ? 'dragging' : ''}`}>
      <Link to={`/scripts/library/${s.id}`} className="sv-tile-link">
        <span className="title-4 sv-clamp-2">{s.title}</span>
      </Link>
      {showFolder && <FolderTag id={s.folder_id} folders={folders} />}
      <span className="sv-tile-foot">
        {s.deadline ? <DeadlineChip date={s.deadline} done={s.status === 'completed'} /> : <span className="caption-5 sv-soft">No deadline</span>}
        <StatusSelect value={s.status} onChange={(next) => onStatus(s, next)} label={`Move ${s.title}`} />
      </span>
    </li>
  );

  return (
    <div className="sv-board">
      {STATUSES.map((status) => {
        const first = board.data?.columns[status];
        return (
          <section key={status} className={`sv-col ${over === status ? 'over' : ''}`} aria-label={STATUS_LABEL[status]}
            onDragOver={(e) => { if (dragging) { e.preventDefault(); setOver(status); } }} onDragLeave={() => setOver(null)} onDrop={drop(status)}>
            <header className="sv-col-head">
              <StatusDot status={status} />
              <h2 className="title-3">{STATUS_LABEL[status]}</h2>
              <span className="sv-count caption-3">{first?.total ?? 0}</span>
            </header>
            <p className="caption-5 sv-soft">{COLUMN_HINT[status]}</p>
            {!first ? <SkeletonRows rows={2} tall /> : (
              <ul className="sv-col-list">
                {first.scripts.map(card)}
                <MoreRows key={`${folder}:${q}:${category}`} token={token} filter={{ q, category, folder, status }} pages={first.pages} row={card} />
                {status === 'not_started' && (
                  <li><Link className="sv-col-add" to={newHref}><Plus size={16} aria-hidden="true" /> New script</Link></li>
                )}
                {status === 'completed' && board.data!.archived > 0 && (
                  <li><button type="button" className="sv-link" onClick={onArchive}>{board.data!.archived} archived</button><p className="caption-5 sv-soft">Completed and not changed for over a week.</p></li>
                )}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}

type RowFilter = { q: string; category: string; folder: string; status: string };
/** Told which scripts a page after the first holds, and null when it goes away. */
type OnRows = (page: number, ids: string[] | null) => void;

/** The scripts after the first 20: each press of "Show more" loads 20 more under the ones already there. */
function MoreRows({ token, filter, pages, row, onRows }: { token: string; filter: RowFilter; pages: number; row: (s: ScriptRow) => ReactNode; onRows?: OnRows }) {
  const [shown, setShown] = useState(1);
  return (
    <>
      {Array.from({ length: Math.min(shown, pages) - 1 }, (_, i) => <RowPage key={i} token={token} filter={filter} page={i + 2} row={row} onRows={onRows} />)}
      {shown < pages && <li><button type="button" className="sv-btn sv-btn-ghost sv-more" onClick={() => setShown((n) => n + 1)}>Show more</button></li>}
    </>
  );
}

function RowPage({ token, filter, page, row, onRows }: { token: string; filter: RowFilter; page: number; row: (s: ScriptRow) => ReactNode; onRows?: OnRows }) {
  const { q, category, folder, status } = filter;
  const { data, error } = useScriptsData(() => listScripts(token, { ...filter, page }), `items:${folder}:${q}:${status}:${category}:${page}`);
  useEffect(() => {
    if (!data || !onRows) return;
    onRows(page, data.scripts.map((s) => s.id));
    return () => onRows(page, null);
  }, [data, page, onRows]);
  if (!data) return <li>{error ? <p className="caption-5 sv-soft" role="alert">{error}</p> : <SkeletonRows rows={2} tall />}</li>;
  return <>{data.scripts.map(row)}</>;
}

/** Folder name tag, shown where scripts from several folders are mixed. */
function FolderTag({ id, folders }: { id: string | null; folders: ScriptFolder[] }) {
  const f = id ? folders.find((x) => x.id === id) : null;
  if (!f) return null;
  return <Link to={`/scripts/library?folder=${f.id}`} className="sv-folder-tag caption-4" style={{ ['--folder' as string]: f.color }}><Folder size={14} weight="fill" aria-hidden="true" /> {f.name}</Link>;
}

type ListStatus = ScriptStatus | 'archived' | '';

function List({ token, q, category = '', folder, folders, onStatus, onNewFolder, showFolder = false, currentFolder = null, newHref = '/scripts/library/new', startStatus = '' }: {
  token: string; q: string; category?: string; folder: string; folders: ScriptFolder[];
  onStatus: (s: ScriptRow, st: ScriptStatus) => void; onNewFolder: (then?: (f: ScriptFolder) => void) => void;
  showFolder?: boolean; currentFolder?: string | null; newHref?: string; startStatus?: ListStatus;
}) {
  const navigate = useNavigate();
  const [status, setStatus] = useState<ListStatus>(startStatus);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [moving, setMoving] = useState(false);
  const filter = { q, category, folder, status: status || 'open' };
  // "Open" (no status picked) leaves completed scripts out; the Completed chip shows this week's, Archive the older ones.
  const state = useScriptsData(() => listScripts(token, filter), `items:${folder}:${q}:${filter.status}:${category}:1`);

  // For "Select all shown": the scripts of the pages loaded with Show more.
  const more = useRef(new Map<number, string[]>());
  const onRows = useCallback<OnRows>((page, ids) => { if (ids) more.current.set(page, ids); else more.current.delete(page); }, []);

  const toggle = (id: string) => setSelected((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });

  const removeSelected = async () => {
    const n = selected.size;
    if (!(await confirmDialog({ title: `Delete ${n} script${n > 1 ? 's' : ''}?`, body: 'This cannot be undone. Linked goals lose the count.', confirmLabel: 'Delete', danger: true }))) return;
    try {
      await bulkDeleteScripts(token, [...selected]);
      setSelected(new Set());
      refreshScripts();
      toast(`Deleted ${n} script${n > 1 ? 's' : ''}`);
    } catch (err) {
      toast(errorMessage(err, 'Could not delete.'), 'error');
    }
  };

  const moveSelected = async (folderId: string | null) => {
    const n = selected.size;
    try {
      await bulkMoveScripts(token, [...selected], folderId);
      setSelected(new Set());
      setMoving(false);
      refreshScripts();
      const name = folderId ? folders.find((f) => f.id === folderId)?.name ?? 'the folder' : 'the library';
      toast(`Moved ${n} script${n > 1 ? 's' : ''} to ${name}`, 'ok', folderId ? { label: 'Open', run: () => navigate(`/scripts/library?folder=${folderId}`) } : undefined);
    } catch (err) {
      toast(errorMessage(err, 'Could not move the scripts.'), 'error');
    }
  };

  const data = state.data;
  const filtered = Boolean(q || category || status);
  const row = (s: ScriptRow) => (
    <li key={s.id} className={`sv-list-item ${selected.has(s.id) ? 'selected' : ''}`}>
      <input type="checkbox" className="sv-check" checked={selected.has(s.id)} onChange={() => toggle(s.id)} aria-label={`Select ${s.title}`} />
      <button type="button" className="sv-list-main" onClick={() => navigate(`/scripts/library/${s.id}`)}><span className="title-3 sv-ellipsis">{s.title}</span></button>
      <span className="sv-meta sv-list-meta">
        {showFolder && <FolderTag id={s.folder_id} folders={folders} />}
        {s.deadline ? <DeadlineChip date={s.deadline} done={s.status === 'completed'} /> : <span className="caption-5 sv-soft">No deadline</span>}
      </span>
      <StatusSelect value={s.status} onChange={(st) => onStatus(s, st)} label={`Status of ${s.title}`} />
    </li>
  );

  return (
    <>
      <div className="sv-chiprow" role="group" aria-label="Status">
        {(['', ...STATUSES, 'archived'] as const).map((s) => (
          <button key={s || 'all'} type="button" className={`sv-chip ${status === s ? 'active' : ''}`} aria-pressed={status === s}
            onClick={() => { setStatus(s); setSelected(new Set()); }}>
            {s && s !== 'archived' && <StatusDot status={s} />}{s === 'archived' ? 'Archive' : s ? STATUS_LABEL[s] : 'Open'}
          </button>
        ))}
        {showFolder && data && <span className="caption-4 sv-soft sv-push">{data.total} result{data.total === 1 ? '' : 's'} across all folders</span>}
      </div>
      {!data ? (state.error ? <div className="sv-banner error">{state.error}</div> : <SkeletonRows rows={5} tall />) : data.scripts.length === 0 ? (
        <EmptyState icon={<NotePencil size={28} weight="duotone" />} title={status === 'archived' && !q && !category ? 'Nothing archived yet' : filtered ? 'No scripts match' : currentFolder ? 'No open scripts in this folder' : 'No open scripts outside folders'}
          body={status === 'archived' && !q && !category ? 'Scripts move here a week after they were completed and last changed.' : filtered ? 'Try another search or filter.' : `Finished scripts are under Completed, older ones under Archive. ${currentFolder ? 'Write the next script for this project.' : 'Write a script here, or open a folder above.'}`}>
          {!filtered && <Link className="sv-btn sv-btn-primary" to={newHref}><Plus size={16} weight="bold" aria-hidden="true" /> New script</Link>}
        </EmptyState>
      ) : (
        <ul className="sv-list">
          {data.scripts.map(row)}
          <MoreRows key={filter.status} token={token} filter={filter} pages={data.pages} row={row} onRows={onRows} />
        </ul>
      )}

      {selected.size > 0 && (
        <div className="sv-selbar" role="region" aria-label="Selected scripts">
          <span className="body-4">{selected.size} selected</span>
          <button type="button" className="sv-link sv-link-light" onClick={() => setSelected(new Set([...(data?.scripts ?? []).map((s) => s.id), ...[...more.current.values()].flat()]))}>Select all shown</button>
          <button type="button" className="sv-link sv-link-light" onClick={() => setSelected(new Set())}>Clear</button>
          <button type="button" className="sv-btn sv-btn-ghost sv-btn-sm" onClick={() => setMoving(true)}><Folder size={16} aria-hidden="true" /> Move to folder</button>
          <button type="button" className="sv-btn sv-btn-danger sv-btn-sm" onClick={removeSelected}><Trash size={16} aria-hidden="true" /> Delete</button>
        </div>
      )}
      {moving && (
        <MoveModal count={selected.size} folders={folders} current={currentFolder} onMove={moveSelected} onClose={() => setMoving(false)}
          onNewFolder={() => { setMoving(false); onNewFolder((f) => moveSelected(f.id)); }} />
      )}
    </>
  );
}
