import type { AgencyUser, ApprovalGroup, ApprovedStatus, ScriptGroup } from '../../services/agency';

/** One part of the colour bar. "completed" counts the archived ones too, so the parts add up to every script. */
export type Part = Exclude<ScriptGroup, 'archived' | ApprovalGroup>;
export type Counts = Record<Part | ApprovalGroup, number> & { total: number; pending: number; in_progress: number; archived: number; overdue_todos: number };

export const PARTS: { id: Part; name: string }[] = [
  { id: 'late', name: 'Overdue' },
  { id: 'week', name: 'Due this week' },
  { id: 'later', name: 'Later' },
  { id: 'undated', name: 'No date' },
  { id: 'completed', name: 'Completed' },
];

/** The scripts the client can't see yet. They are also counted in the parts above, by their date. */
export const APPROVALS: { id: ApprovalGroup; name: string }[] = [
  { id: 'review', name: 'Waiting for approval' },
  { id: 'changes', name: 'Changes needed' },
  { id: 'draft', name: 'Drafts' },
];
export const isApproval = (g: ScriptGroup): g is ApprovalGroup => APPROVALS.some((a) => a.id === g);
export const APPROVAL_LABEL: Record<ApprovedStatus, string> = { draft: 'Draft', in_review: 'Waiting for approval', changes: 'Changes needed', approved: 'Approved' };

/** The counts of one or more users together. */
export function countScripts(users: AgencyUser[]): Counts {
  const sum = (pick: (u: AgencyUser) => number) => users.reduce((n, u) => n + pick(u), 0);
  const total = sum((u) => u.scripts);
  const completed = sum((u) => u.completed);
  const late = sum((u) => u.overdue_scripts);
  const week = sum((u) => u.week);
  const undated = sum((u) => u.undated);
  return {
    total, completed, late, week, undated,
    pending: total - completed,
    later: total - completed - late - week - undated,
    in_progress: sum((u) => u.in_progress),
    archived: sum((u) => u.archived),
    overdue_todos: sum((u) => u.overdue_todos),
    review: sum((u) => u.review),
    changes: sum((u) => u.changes),
    draft: sum((u) => u.draft),
  };
}

const GROUPS: string[] = [...PARTS.map((p) => p.id), 'archived', ...APPROVALS.map((a) => a.id)];
export const readGroup = (value: string | null): ScriptGroup => (value && GROUPS.includes(value) ? value as ScriptGroup : 'late');

/** `n` days after a YYYY-MM-DD date. */
export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** The part a script is counted in, the same rule the server uses. */
export function groupOf(s: { status: string; deadline: string | null }, today: string): Part {
  if (s.status === 'completed') return 'completed';
  if (!s.deadline) return 'undated';
  return s.deadline < today ? 'late' : s.deadline <= addDays(today, 6) ? 'week' : 'later';
}
