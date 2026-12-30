import { versionedFetch } from './appVersion';
import { saveResponse } from '../utils/download';
import { localToday } from './scriptsApi';
import type { ImportSummary, Priority, Script, ScriptCategory, ScriptFolder, ScriptGoal, ScriptInput, ScriptStatus } from './scriptsApi';

/** API calls of the agency login. Its session is kept apart from the CMS session, so both work in one browser. */

export type HealthStatus = 'attention' | 'clear' | 'unchecked';
export type Platform = 'instagram' | 'facebook';

/** The agency's own login is its admin; the others are its employees. */
export type AgencyRole = 'admin' | MemberRole;
export type MemberRole = 'producer' | 'writer' | 'cameraman' | 'finance';
/** Who is signed in: the agency's name, and the person's own. */
export interface Agency { name: string; email: string; role: AgencyRole; person: string }

export type FlagStatus = HealthStatus | 'not_applicable';

/** This week's reach against the week before. `slow` = dropped although it posted, `expected` = dropped without posts. */
export interface ReachTrend { week: number; before: number; change: number; state: 'slow' | 'expected' | 'steady' }

export interface AgencyAccount {
  platform: Platform;
  id: string;
  name: string;
  picture: string | null;
  status: HealthStatus;
  summary: string;
  flags: { id: string; label: string; status: FlagStatus }[];
  followers: number | null;
  last_post_at: string | null;
  reach: ReachTrend | null;
  checked_at: string | null;
}

export interface HealthProblem {
  title: string;
  next: string;
  meta_says: string | null;
  post: string | null;
  link: string | null;
  rule_link: string | null;
  since: string | null;
}

export interface HealthFlag {
  id: string;
  label: string;
  status: FlagStatus;
  text: string;
  problems: HealthProblem[];
}

/** What the last check read. A number is null when Meta didn't give it, and missing when the platform doesn't have it. */
export interface CheckNumbers {
  followers: number | null;
  last_post_at: string | null;
  last_post_link: string | null;
  recent_posts: number | null;
  recent_likes: number | null;
  recent_comments: number | null;
  posts?: number | null;
  reach?: number | null;
  views?: number | null;
  engaged?: number | null;
  interactions?: number | null;
  reach_week?: number | null;
  reach_week_before?: number | null;
  new_people?: number | null;
  quota_used?: number | null;
  quota_total?: number | null;
}

export interface HistoryEntry {
  id: string;
  title: string;
  state: 'open' | 'solved' | 'past' | 'info';
  at: string | null;
  solved_at: string | null;
  link: string | null;
  note: string | null;
}

export interface AgencyAccountDetail {
  account: AgencyAccount;
  why_unchecked: string | null;
  flags: HealthFlag[];
  numbers: CheckNumbers | null;
  notes: string[];
  /** The last 30 days, oldest first. */
  days: { date: string; status: HealthStatus; reasons: string[] }[];
  history: HistoryEntry[];
  linked_page: AgencyAccount | null;
}

export interface CheckResult { account: AgencyAccount; fresh: boolean }

/** The calls behind the health screens: an agency and the owner have their own. */
export interface HealthApi {
  list: () => Promise<AgencyAccount[]>;
  load: (platform: string, id: string) => Promise<AgencyAccountDetail>;
  check: (platform: string, id: string) => Promise<CheckResult>;
  /** Takes the account away from the agency. The owner's own accounts have nothing to unmap. */
  unmap?: (platform: string, id: string) => Promise<unknown>;
}

const TOKEN_KEY = 'cms_agency_token';
const PROFILE_KEY = 'cms_agency_profile';

/** The sign-in ended (expired, password changed, or the login was turned off). */
export class AgencySessionError extends Error {}

export function getAgencyToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function saveAgencyToken(token: string | null) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* storage blocked: the sign-in lasts until the tab closes */
  }
}

/** Who signed in last here, so the right pages show at once. What they may do is checked by the server. */
export function getAgencyProfile(): Agency | null {
  try {
    const saved = JSON.parse(localStorage.getItem(PROFILE_KEY) ?? 'null');
    return saved?.role ? saved : null;
  } catch {
    return null;
  }
}

export function saveAgencyProfile(agency: Agency | null) {
  try {
    if (agency) localStorage.setItem(PROFILE_KEY, JSON.stringify(agency));
    else localStorage.removeItem(PROFILE_KEY);
  } catch {
    /* storage blocked */
  }
}

async function send(path: string, token: string | null, body?: BodyInit, type = 'application/json', method = body === undefined ? 'GET' : 'POST'): Promise<Response> {
  try {
    return await versionedFetch(`/api/agency/${path}`, {
      method,
      headers: { 'Content-Type': type, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body,
    });
  } catch {
    throw new Error('No connection. Check your internet and try again.');
  }
}

async function request<T>(path: string, token: string | null, body?: unknown, method?: 'PATCH' | 'DELETE'): Promise<T> {
  return read<T>(await send(path, token, body === undefined ? undefined : JSON.stringify(body), undefined, method), token);
}

async function read<T>(res: Response, token: string | null): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && token) throw new AgencySessionError(data.error);
  if (!res.ok) throw new Error(data.error || 'Something went wrong. Try again.');
  return data as T;
}

export const agencyLogin = (email: string, password: string) => request<{ token: string; agency: Agency }>('login', null, { email, password });
export const fetchAgency = async (token: string) => (await request<{ agency: Agency }>('me', token)).agency;

export const accountPath = (platform: string, id: string) => `accounts/${encodeURIComponent(platform)}/${encodeURIComponent(id)}`;

export const agencyHealthApi = (token: string): HealthApi => ({
  list: async () => (await request<{ accounts: AgencyAccount[] }>('accounts', token)).accounts,
  load: (platform, id) => request(accountPath(platform, id), token),
  check: (platform, id) => request(`${accountPath(platform, id)}/check`, token, {}),
  unmap: (platform, id) => request(`${accountPath(platform, id)}/unmap`, token, {}),
});

// ----- Scripts of the users shared with the agency -----

export interface AgencyUser {
  id: string;
  username: string;
  scripts: number;
  completed: number;
  /** Of the completed ones: not changed for a week, so left out of the calendar and lists. */
  archived: number;
  in_progress: number;
  overdue_scripts: number;
  /** To finish in the next 7 days, today included. */
  week: number;
  /** To finish, without a deadline. */
  undated: number;
  overdue_todos: number;
  /** By approval, whatever their date: waiting for approval, sent back, not submitted yet. */
  review: number;
  changes: number;
  draft: number;
}

export interface AgencyCalendar {
  scripts: { id: string; user_id: string; username: string; title: string; status: ScriptStatus; deadline: string }[];
  todos: { id: string; user_id: string; username: string; text: string; completed: boolean; priority: Priority; due_date: string }[];
  /** Without cancelled ones; empty for a writer. */
  shoots: { id: string; user_id: string; username: string; shoot_date: string; start_time: string | null; place: string; status: ShootStatus; cameraman: string | null }[];
}

/** Every script is in one group; archived ones are the completed that nobody changed for a week. */
export type ScriptGroup = 'late' | 'week' | 'later' | 'undated' | 'completed' | 'archived' | ApprovalGroup;
/** Across those groups: the scripts the client can't see yet. */
export type ApprovalGroup = 'review' | 'changes' | 'draft';
export type ApprovedStatus = 'draft' | 'in_review' | 'changes' | 'approved';
export interface AgencyScriptRow { id: string; user_id: string; username: string; title: string; status: ScriptStatus; approved_status: ApprovedStatus; writer: string | null; deadline: string | null; /** Last changed; only of finished scripts. */ updated?: string }
export interface AgencyScriptList { scripts: AgencyScriptRow[]; total: number; pages: number; /** Grouped by user: the first scripts of each, instead of `scripts`. */ lanes?: AgencyLane[] }
export interface AgencyLane { user_id: string; username: string; scripts: AgencyScriptRow[]; total: number; pages: number; /** The earliest deadline. */ first: string | null; /** Of overdue ones: more than 7, and more than 21 days late. */ late7?: number; late21?: number }
export type ListBy = 'user' | 'date' | 'none';
export type ListSort = 'earliest' | 'latest' | 'title' | 'progress';
/** With `q`, every script that matches, whatever its group. An empty `user` means all of them. */
export interface AgencyListFilter { group: ScriptGroup; user: string; q: string; page: number; by: ListBy; sort: ListSort }

/** Everything the Scripts page shows when it opens. `list` is the first page of the chosen group. */
export interface AgencyScriptsPage { agency: Agency; users: AgencyUser[]; calendar: AgencyCalendar; list: AgencyScriptList }

export interface ScriptReview { id: string; person: string; action: 'submitted' | 'approved' | 'changes'; comment: string; created_at: string }
export interface AgencyScript { script: Script; user: { id: string; username: string }; approved_status: ApprovedStatus; writer: { id: string; name: string } | null; reviews: ScriptReview[];
  /** The latest first. Empty for a writer. */
  shoots: { id: string; shoot_date: string; status: ShootStatus; cameraman: string | null }[];
}

export interface AgencyImport extends ImportSummary { per_user: { id: string; username: string; count: number }[] }

/** What a script of one user can be filed under. */
export interface AgencyUserLists {
  folders: Pick<ScriptFolder, 'id' | 'name'>[];
  categories: Pick<ScriptCategory, 'id' | 'name' | 'color'>[];
  goals: Pick<ScriptGoal, 'id' | 'title' | 'current_progress' | 'target_value' | 'completed'>[];
  /** Who can write for this user: the writers of their producer. Empty for a writer. */
  writers: { id: string; name: string }[];
}

export const agencyScriptsApi = (token: string) => ({
  open: (f: { today: string; from: string; to: string; user: string; group: ScriptGroup; by: ListBy; sort: ListSort }) => request<AgencyScriptsPage>(`scripts/open?${new URLSearchParams(f)}`, token),
  users: async (today: string) => (await request<{ users: AgencyUser[] }>(`scripts/users?today=${today}`, token)).users,
  calendar: (from: string, to: string) => request<AgencyCalendar>(`scripts/calendar?from=${from}&to=${to}`, token),
  lists: (userId: string) => request<AgencyUserLists>(`scripts/users/${encodeURIComponent(userId)}/lists`, token),
  list: (today: string, f: AgencyListFilter) => request<AgencyScriptList>(`scripts/list?${new URLSearchParams({ today, ...f, page: String(f.page) })}`, token),
  script: (id: string) => request<AgencyScript>(`scripts/items/${encodeURIComponent(id)}`, token),
  /** `modified_at` is the version that was opened; the server refuses when the user has saved since. */
  edit: (id: string, input: ScriptInput & { modified_at: string }) => request<{ ok: true }>(`scripts/items/${encodeURIComponent(id)}`, token, input, 'PATCH'),
  add: (input: ScriptInput & { user_id: string; writer_id?: string; submit: boolean }) => request<{ id: string }>('scripts/items', token, input),
  /** `modified_at` is the version that was read; needed to approve or send back. */
  review: (id: string, step: { action: 'submit' | 'approve' | 'changes'; comment?: string; modified_at?: string }) => request<{ ok: true }>(`scripts/items/${encodeURIComponent(id)}/review`, token, step),
  assign: (id: string, writerId: string) => request<{ ok: true }>(`scripts/items/${encodeURIComponent(id)}/writer`, token, { writer_id: writerId || null }),
  /** `count` is how many were shown; the server refuses when that changed. */
  approveAll: (user: string, count: number) => request<{ approved: number }>('scripts/approve-all', token, { user, count }),
  template: async () => {
    const res = await send('scripts/template.xlsx', token);
    if (!res.ok) await read(res, token); // throws with the server's words
    await saveResponse(res, 'Agency_Scripts_Template.xlsx');
  },
  /** Without `commit` the file is only checked. Problems in the file come back in the summary, not as an error. */
  importFile: async (file: File, commit: boolean): Promise<AgencyImport> => {
    const res = await send(`scripts/import${commit ? '?commit=1' : ''}`, token, file, 'application/octet-stream');
    if (res.status === 400) {
      const data = await res.clone().json().catch(() => ({}));
      if (Array.isArray(data.errors)) return data as AgencyImport;
    }
    return read<AgencyImport>(res, token);
  },
});
export type AgencyScriptsApi = ReturnType<typeof agencyScriptsApi>;

// ----- Shoots -----

export type ShootStatus = 'scheduled' | 'in_progress' | 'completed' | 'cancelled';
/** `start_time` is HH:MM; `links` and `scripts` are how many there are. */
export interface ShootRow { id: string; username: string; shoot_date: string; start_time: string | null; place: string; status: ShootStatus; cameraman: string | null; links: number; scripts: number }
export interface ShootList {
  shoots: ShootRow[];
  pages: number;
  /** `unassigned` are open ones without an active cameraman, `no_footage` completed ones without a link. */
  counts: { open: number; done: number; late: number; today: number; unassigned: number; no_footage: number };
}
export interface Shoot {
  id: string;
  user_id: string;
  username: string;
  shoot_date: string;
  start_time: string | null;
  place: string;
  notes: string;
  status: ShootStatus;
  footage_links: string[];
  remarks: string;
  completed_at: string | null;
  cameraman_id: string | null;
  cameraman: string | null;
  cameraman_phone: string | null;
  scripts: { id: string; title: string; notes: string; reference: string }[];
}
export interface ShootPlan { cameraman_id: string; shoot_date: string; start_time: string; place: string; notes: string; script_ids: string[] }
export interface ShootReport { status: ShootStatus; footage_links: string[]; remarks: string }

export const agencyShootsApi = (token: string) => ({
  list: (today: string, show: 'open' | 'done', page: number) => request<ShootList>(`shoots?today=${today}&show=${show}&page=${page}`, token),
  load: async (id: string) => (await request<{ shoot: Shoot }>(`shoots/${encodeURIComponent(id)}`, token)).shoot,
  /** What a client has ready to record. */
  scripts: async (userId: string) => (await request<{ scripts: { id: string; title: string; deadline: string | null }[] }>(`shoots/scripts?user=${encodeURIComponent(userId)}`, token)).scripts,
  add: (input: ShootPlan & { user_id: string }) => request<{ id: string }>('shoots', token, input),
  edit: (id: string, input: Partial<ShootPlan & ShootReport>) => request<{ ok: true }>(`shoots/${encodeURIComponent(id)}`, token, input, 'PATCH'),
});
export type AgencyShootsApi = ReturnType<typeof agencyShootsApi>;

// ----- The agency's people and clients -----

/** Picks the drawing on a card; null until someone chose. */
export type Gender = 'female' | 'male';
interface ScriptCounts { scripts: number; pending: number; completed: number; overdue: number; review: number; changes: number }
interface ShootCounts { shoots_open: number; shoots_done: number; shoots_late: number; no_footage: number }

export interface AgencyMember extends ScriptCounts, ShootCounts {
  id: string;
  /** EMP-001 */
  employee_id: string;
  full_name: string;
  email: string;
  phone: string;
  role: MemberRole;
  gender: Gender | null;
  employment_type: 'internal' | 'outsourced';
  joining_date: string | null;
  producer_id: string | null;
  skills: string;
  is_active: boolean;
}
/** With the counts this person may see: scripts, or for a cameraman their own shoots. */
export interface AgencyClient extends Partial<ScriptCounts>, Partial<ShootCounts> {
  id: string; username: string; gender: Gender | null; producer_id: string | null; producer: string | null;
  /** The day the client was shared with the agency. */
  onboarded: string;
}
/** `members` is empty for a writer and a cameraman. */
export interface AgencyTeam { members: AgencyMember[]; clients: AgencyClient[] }

/** `shown`: the employee can read the remark. `can_change`: this person can show or hide it. Feedback about a client has neither. */
export interface AgencyNote { id: string; person: string; text: string; created_at: string; shown?: boolean; can_change?: boolean }
export interface OpenScript { id: string; username: string; title: string; status: ScriptStatus; approved_status: ApprovedStatus; deadline: string | null }
export interface OpenShoot { id: string; username: string; shoot_date: string; start_time: string | null; place: string; status: ShootStatus; cameraman: string | null }
export interface MemberProfile {
  member: AgencyMember & { producer: string | null; /** Only the admin gets this. */ last_login_at?: string | null };
  /** The signed-in person's own page. */
  self: boolean;
  can_write: boolean;
  clients: AgencyClient[];
  /** A producer's writers and cameramen. */
  people: AgencyMember[];
  scripts: OpenScript[];
  shoots: OpenShoot[];
  notes: AgencyNote[];
}
export interface ClientProfile {
  client: AgencyClient;
  people: Pick<AgencyMember, 'id' | 'full_name' | 'role' | 'gender'>[];
  scripts: OpenScript[];
  shoots: OpenShoot[];
  notes: AgencyNote[];
  /** Only for the admin. */
  sees?: ClientSees;
}

/** What a client sees in their own CMS and app. */
export interface ClientSees { see_health: boolean; see_changes: boolean }

export type MemberInput = Pick<AgencyMember, 'full_name' | 'email' | 'phone' | 'role' | 'employment_type' | 'joining_date' | 'producer_id' | 'skills' | 'is_active'> & { password: string; gender?: Gender };

export const agencyTeamApi = (token: string) => {
  const member = (id: string) => `team/members/${encodeURIComponent(id)}`;
  const client = (id: string) => `team/clients/${encodeURIComponent(id)}`;
  return {
    load: () => request<AgencyTeam>(`team?today=${localToday()}`, token),
    /** 'me' is the signed-in employee. */
    member: (id: string) => request<MemberProfile>(`${member(id)}?today=${localToday()}`, token),
    client: (id: string) => request<ClientProfile>(`${client(id)}?today=${localToday()}`, token),
    add: (input: MemberInput) => request<{ id: string }>('team/members', token, input),
    edit: (id: string, input: Partial<MemberInput>) => request<{ ok: true }>(member(id), token, input, 'PATCH'),
    editClient: (id: string, input: { producer_id?: string | null; gender?: Gender } & Partial<ClientSees>) => request<{ ok: true }>(client(id), token, input, 'PATCH'),
    remark: (memberId: string, text: string) => request<AgencyNote>(`${member(memberId)}/notes`, token, { text }),
    feedback: (clientId: string, text: string) => request<AgencyNote>(`${client(clientId)}/notes`, token, { text }),
    showRemark: (noteId: string, shown: boolean) => request<{ shown: boolean }>(`team/notes/${encodeURIComponent(noteId)}`, token, { shown }, 'PATCH'),
  };
};
export type AgencyTeamApi = ReturnType<typeof agencyTeamApi>;

// ----- Money: only the admin and Finance -----

export interface Received { amount: number; date: string }
/** A month (`month` is YYYY-MM) or a script a client pays for. Amounts are whole rupees; null = not entered. */
export interface MoneyEntry {
  /** Null for a script nothing was entered for yet. */
  id: string | null;
  kind: 'month' | 'script';
  user_id: string;
  month: string | null;
  /** Null once the client deleted the script. */
  script_id: string | null;
  title: string | null;
  deadline: string | null;
  amount: number | null;
  received: Received[];
  /** All expenses of the script; 0 for a month. */
  spent: number;
  /** The server refuses a change when someone saved since. */
  version: string | null;
  changed_by: string | null;
}
export type MoneyPatch = Partial<Pick<MoneyEntry, 'month' | 'amount' | 'received'>>;

export type ExpenseKind = 'travel' | 'studio' | 'food' | 'equipment' | 'other';
export interface Expense {
  id: string;
  /** Null for a general expense, like rent. */
  user_id: string | null;
  script_id: string | null;
  /** The script's title, also after the client deleted it. */
  title: string | null;
  spent_on: string;
  amount: number;
  what: ExpenseKind;
  note: string;
  version: string;
  changed_by: string;
}
export type ExpenseInput = Partial<Pick<Expense, 'user_id' | 'script_id' | 'spent_on' | 'amount' | 'what' | 'note'>>;

/** `shared` is false once the client left the agency; what was entered stays. */
interface MoneyClient { id: string; username: string; shared: boolean }
/** By the day it was spent or received. */
export type MoneyMonths = { month: string; spent: number; came: number }[];
export interface FinanceClient extends MoneyClient {
  months: MoneyMonths;
  /** Everything that isn't fully paid. */
  owed: MoneyEntry[];
}
/** `general` is what was spent without a client. */
export interface FinanceHome { clients: FinanceClient[]; general: MoneyMonths }
/** Scripts by deadline, and expenses by the day they were spent. */
export interface MoneyCalendar { from: string; to: string; scripts: MoneyEntry[]; expenses: Expense[] }
export interface ScriptMoneyPage { scripts: MoneyEntry[]; total: number }
export interface ClientFinance extends ScriptMoneyPage {
  client: MoneyClient;
  months: MoneyMonths;
  monthly: MoneyEntry[];
  /** What is still owed for scripts, also those on later pages. */
  script_due: number;
  /** Spent for the client without a script. */
  other_spent: number;
}

/** A script without a payment. */
export const blankMoney = (e: MoneyEntry): MoneyEntry => ({ ...e, id: null, amount: null, received: [], version: null, changed_by: null });

export const agencyFinanceApi = (token: string) => {
  const today = () => `?today=${localToday()}`;
  const path = (e: MoneyEntry) => `finance/${e.kind}s/${encodeURIComponent(e.id ?? '')}`;
  return {
    /** What the Finance page needs to open. */
    load: (from: string, to: string) => request<FinanceHome & { calendar: MoneyCalendar }>(`finance?from=${from}&to=${to}`, token),
    calendar: (from: string, to: string) => request<MoneyCalendar>(`finance/calendar?from=${from}&to=${to}`, token),
    client: (id: string) => request<ClientFinance>(`finance/clients/${encodeURIComponent(id)}`, token),
    clientScripts: (id: string, page: number) => request<ScriptMoneyPage>(`finance/clients/${encodeURIComponent(id)}/scripts?page=${page}`, token),
    /** Up to 20 scripts: by title, otherwise those of `date`, otherwise the latest. */
    find: (by: { q?: string; user?: string; date?: string }) => request<{ scripts: MoneyEntry[] }>(`finance/find?${new URLSearchParams(by)}`, token),
    script: (id: string) => request<{ entry: MoneyEntry; expenses: Expense[] }>(`finance/scripts/${encodeURIComponent(id)}`, token),
    addExpense: (input: ExpenseInput) => request<Expense>(`finance/expenses${today()}`, token, input),
    editExpense: (e: Expense, input: ExpenseInput) => request<Expense>(`finance/expenses/${e.id}${today()}`, token, { ...input, version: e.version }, 'PATCH'),
    removeExpense: (e: Expense) => request<{ ok: true }>(`finance/expenses/${e.id}`, token, { version: e.version }, 'DELETE'),
    addMonth: (userId: string, input: MoneyPatch) => request<MoneyEntry>(`finance/months${today()}`, token, { ...input, user_id: userId }),
    save: async (e: MoneyEntry, patch: MoneyPatch): Promise<MoneyEntry> => {
      if (e.kind === 'month') return request<MoneyEntry>(path(e) + today(), token, { ...patch, version: e.version }, 'PATCH');
      const { entry } = e.id
        ? await request<{ entry: MoneyEntry | null }>(path(e) + today(), token, { ...patch, version: e.version }, 'PATCH')
        : await request<{ entry: MoneyEntry | null }>(`finance/scripts${today()}`, token, { ...patch, script_id: e.script_id });
      return entry ?? blankMoney(e);
    },
    remove: (e: MoneyEntry) => request<{ ok: true }>(path(e), token, { version: e.version }, 'DELETE'),
  };
};
export type AgencyFinanceApi = ReturnType<typeof agencyFinanceApi>;
