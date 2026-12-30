import type { ScriptForm } from './util';

/** Unsynced text of the script editor, kept in this browser so a refresh or a crash loses nothing. */
export interface Draft {
  form: ScriptForm;
  /** The script as the server had it (JSON) when the text was typed. */
  base: string;
}

const PREFIX = 'sv-draft:';

export const draftKey = (userId: string | number | null, scriptId: string | null) => `${PREFIX}${userId ?? ''}:${scriptId ?? 'new'}`;

export function readDraft(key: string): Draft | null {
  try {
    const d = JSON.parse(localStorage.getItem(key) ?? 'null') as Draft | null;
    return typeof d?.form?.title === 'string' && typeof d.form.notes === 'string' && typeof d.base === 'string' ? d : null;
  } catch {
    return null;
  }
}

export function writeDraft(key: string, draft: Draft) {
  try { localStorage.setItem(key, JSON.stringify(draft)); } catch { /* storage is full or blocked: the text is still on the page */ }
}

export function clearDraft(key: string) {
  try { localStorage.removeItem(key); } catch { /* nothing to clear */ }
}

/**
 * What the editor shows first. A draft of an unchanged script (or of a new one) simply continues; when the script changed
 * in the meantime the live text is shown and the draft is offered as `older`.
 */
export function draftToOpen(draft: Draft | null, server: ScriptForm): { form: ScriptForm; older: ScriptForm | null } {
  if (!draft) return { form: server, older: null };
  const live = JSON.stringify(server);
  const form = { ...server, ...draft.form };
  if (JSON.stringify(form) === live) return { form: server, older: null };
  return draft.base === live ? { form, older: null } : { form: server, older: form };
}
