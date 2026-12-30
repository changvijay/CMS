import type { ReactNode } from 'react';
import { ArrowSquareOut } from '@phosphor-icons/react';
import { localToday, type ScriptCategory, type ScriptFolder, type ScriptGoal, type ScriptStatus } from '../../services/scriptsApi';
import { StatusDot } from './shared';
import { STATUSES, STATUS_LABEL, deadlineLabel, wordCount, type ScriptForm, type SetScriptField } from './util';

/** The parts of the script editor, shared by the person's own Scripts page and the agency's. */

export function StatusSwitch({ value, onChange }: { value: ScriptStatus; onChange: (s: ScriptStatus) => void }) {
  return (
    <div className="sv-seg sv-status-seg" role="radiogroup" aria-label="Status">
      {STATUSES.map((s) => (
        <button key={s} type="button" role="radio" aria-checked={value === s} className={`${value === s ? 'active' : ''} sv-st-${s}`} onClick={() => onChange(s)}>
          <StatusDot status={s} />{STATUS_LABEL[s]}
        </button>
      ))}
    </div>
  );
}

/** The page to write on: title, notes, and how long it takes to say. */
export function ScriptPaper({ form, set, autoFocus, footnote }: { form: ScriptForm; set: SetScriptField; autoFocus: boolean; footnote: string }) {
  const words = wordCount(form.notes);
  const seconds = Math.round((words / 150) * 60);
  return (
    <section className="sv-paper" aria-label="Script">
      <textarea className="sv-title-input heading-4" rows={1} value={form.title} maxLength={200} placeholder="Untitled script"
        onChange={(e) => set('title', e.target.value.replace(/\n/g, ' '))} autoFocus={autoFocus} aria-label="Title" />
      <textarea className="sv-notes body-3" value={form.notes} onChange={(e) => set('notes', e.target.value)} aria-label="Script notes"
        placeholder={'Start with the hook. The first line decides if they keep watching.\n\nThen the body, then a clear call to action.'} />
      <div className="sv-paper-foot caption-5">
        <span>{words} words</span>
        <span>About {seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`} spoken</span>
        <span className="sv-soft">{footnote}</span>
      </div>
    </section>
  );
}

/** Folder, deadline, categories, goal and reference. */
export function ScriptFields({ form, set, folders, categories, goals, manageCategories }: {
  form: ScriptForm;
  set: SetScriptField;
  folders: Pick<ScriptFolder, 'id' | 'name'>[];
  categories: Pick<ScriptCategory, 'id' | 'name' | 'color'>[];
  goals: Pick<ScriptGoal, 'id' | 'title' | 'current_progress' | 'target_value' | 'completed'>[];
  manageCategories?: ReactNode;
}) {
  const today = localToday();
  const toggleCategory = (cid: string) => set('category_ids', form.category_ids.includes(cid) ? form.category_ids.filter((c) => c !== cid) : [...form.category_ids, cid]);
  const refOk = /^https?:\/\/\S+$/i.test(form.reference.trim());
  return (
    <>
      <label className="sv-field">
        <span className="caption-3">Folder</span>
        <select className="sv-input" value={form.folder_id} onChange={(e) => set('folder_id', e.target.value)}>
          <option value="">No folder</option>
          {folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </select>
      </label>

      <label className="sv-field">
        <span className="caption-3">Deadline</span>
        <span className="sv-row">
          <input type="date" className="sv-input" value={form.deadline} min={form.deadline && form.deadline < today ? undefined : today} onChange={(e) => set('deadline', e.target.value)} />
          {form.deadline && <button type="button" className="sv-link" onClick={() => set('deadline', '')}>Clear</button>}
        </span>
        {form.deadline && <span className={`caption-4 ${form.deadline < today && form.status !== 'completed' ? 'sv-bad' : 'sv-soft'}`}>{deadlineLabel(form.deadline, form.status === 'completed')}</span>}
      </label>

      <div className="sv-field">
        <span className="caption-3">Categories</span>
        <div className="sv-chiprow">
          {categories.map((c) => (
            <button key={c.id} type="button" className={`sv-chip sv-chip-cat ${form.category_ids.includes(c.id) ? 'active' : ''}`} style={{ ['--cat' as string]: c.color }}
              aria-pressed={form.category_ids.includes(c.id)} onClick={() => toggleCategory(c.id)}>{c.name}</button>
          ))}
          {categories.length === 0 && !manageCategories && <span className="caption-5 sv-soft">No categories</span>}
          {manageCategories}
        </div>
      </div>

      <label className="sv-field">
        <span className="caption-3">Counts toward goal</span>
        <select className="sv-input" value={form.goal_id} onChange={(e) => set('goal_id', e.target.value)}>
          <option value="">No goal</option>
          {goals.filter((g) => !g.completed || g.id === form.goal_id).map((g) => <option key={g.id} value={g.id}>{g.title} ({g.current_progress}/{g.target_value})</option>)}
        </select>
      </label>

      <label className="sv-field">
        <span className="caption-3">Reference link</span>
        <input type="url" className="sv-input" value={form.reference} maxLength={2000} onChange={(e) => set('reference', e.target.value)} placeholder="Inspiration reel, article, source…" />
        {refOk && <a className="sv-link caption-3" href={form.reference.trim()} target="_blank" rel="noopener noreferrer">Open link <ArrowSquareOut size={14} aria-hidden="true" /></a>}
      </label>
    </>
  );
}
