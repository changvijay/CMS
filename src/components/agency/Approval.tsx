import { useState } from 'react';
import { CheckCircle, Clock, NotePencil, PencilSimple } from '@phosphor-icons/react';
import type { AgencyRole, AgencyScript, ScriptReview } from '../../services/agency';
import { confirmDialog } from '../scripts/util';

type Step = { action: 'submit' | 'approve' | 'changes'; comment?: string; modified_at?: string };

const STATE = {
  draft: { Icon: PencilSimple, title: 'Draft', text: 'Only your team sees this. Submit it when it’s ready.' },
  in_review: { Icon: Clock, title: 'Waiting for approval', text: 'The client sees it once a producer or the admin approves it.' },
  changes: { Icon: NotePencil, title: 'Changes needed', text: '' },
  approved: { Icon: CheckCircle, title: 'Approved', text: 'The client sees this script. Changes you save show there too.' },
} as const;

/** Where a script stands and the next step for this person. Unsaved changes are saved along with a submit; approving needs the text as it was read. */
export function ApprovalBar({ script, role, busy, edited, onStep }: { script: AgencyScript; role: AgencyRole; busy: boolean; edited: boolean; onStep: (step: Step, done: string) => void }) {
  const [comment, setComment] = useState<string | null>(null);
  const { approved_status: status, reviews } = script;
  const { Icon, title, text } = STATE[status];
  const feedback = status === 'changes' ? reviews.find((r) => r.action === 'changes') : undefined;
  const decides = status === 'in_review' && role !== 'writer';
  const version = script.script.modified_at;

  const approve = async () => {
    if (await confirmDialog({ title: 'Approve this script?', body: `${script.user.username} will see it right away. This can’t be undone.`, confirmLabel: 'Approve' })) onStep({ action: 'approve', modified_at: version }, 'Script approved');
  };

  return (
    <section className={`ag-approval-bar is-${status}`} aria-label="Approval">
      <Icon size={22} weight="fill" aria-hidden="true" />
      <div>
        <strong>{title}</strong>
        <p>{feedback ? <>{feedback.person}: <q>{feedback.comment}</q></> : text}</p>
        {decides && edited && <p>Save your changes first, then approve or send back.</p>}
      </div>
      {(status === 'draft' || status === 'changes') && <button type="button" className="sv-btn sv-btn-primary" disabled={busy} onClick={() => onStep({ action: 'submit' }, 'Submitted for approval')}>{edited ? 'Save and submit' : 'Submit for approval'}</button>}
      {decides && comment === null && (
        <div className="ag-approval-acts">
          <button type="button" className="sv-btn sv-btn-ghost" disabled={busy || edited} onClick={() => setComment('')}>Send back</button>
          <button type="button" className="sv-btn sv-btn-primary" disabled={busy || edited} onClick={() => void approve()}>Approve</button>
        </div>
      )}
      {decides && comment !== null && (
        <form onSubmit={(e) => { e.preventDefault(); onStep({ action: 'changes', comment: comment.trim(), modified_at: version }, 'Sent back with your feedback'); }}>
          <label className="sv-field">
            <span className="caption-3">What needs to change?</span>
            <textarea className="sv-input" rows={3} required maxLength={2000} autoFocus value={comment} onChange={(e) => setComment(e.target.value)} />
          </label>
          <div className="ag-approval-acts">
            <button type="button" className="sv-btn sv-btn-ghost" onClick={() => setComment(null)}>Cancel</button>
            <button type="submit" className="sv-btn sv-btn-primary" disabled={busy || edited || !comment.trim()}>Send back</button>
          </div>
        </form>
      )}
    </section>
  );
}

const DID = { submitted: 'submitted it', approved: 'approved it', changes: 'sent it back' } as const;

export function ReviewHistory({ reviews }: { reviews: ScriptReview[] }) {
  return (
    <section className="sv-fields ag-reviews" aria-label="Approval history">
      <h2 className="caption-3">Approval history</h2>
      <ol>
        {reviews.map((r) => (
          <li key={r.id}>
            <strong>{r.person}</strong> {DID[r.action]}
            <small>{new Date(r.created_at).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</small>
            {r.comment && <p>{r.comment}</p>}
          </li>
        ))}
      </ol>
    </section>
  );
}
