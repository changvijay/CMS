import { useState, type FormEvent } from 'react';
import '../assets/css/workspace.css';
import { createAgency, deleteAgency, fetchAgencies, fetchWaitlist, restoreAgencyAccount, setAgencyUsers, setWaitlistDone, updateAgency, type AgencyRecord, type MappableUser } from '../services/api';
import UserAdmin from './UserAdmin';
import { PlatformIcon } from './publish/PlatformIcon';
import { PLATFORM_LABEL } from './publish/platforms';
import { Modal, Panel } from './workspace/ui';
import { invalidateLiveCache, useLive } from './workspace/useLive';

const EMPTY = { name: '', email: '', password: '' };
const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong. Try again.').replace(/^Error \d+: /, '');
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const accountsText = (u: MappableUser) => {
  if (!u.instagram && !u.facebook) return 'No Instagram or Facebook accounts';
  return [u.instagram && plural(u.instagram, 'Instagram account', 'Instagram accounts'), u.facebook && plural(u.facebook, 'Facebook Page', 'Facebook Pages')].filter(Boolean).join(', ');
};

type Tab = 'users' | 'unmapped' | 'login';

function ManageAgency({ token, agency, users, onChanged, onClose }: {
  token: string; agency: AgencyRecord; users: MappableUser[]; onChanged: () => void; onClose: () => void;
}) {
  const [tab, setTab] = useState<Tab>('users');
  const [chosen, setChosen] = useState(() => new Set(agency.users.map((u) => u.id)));
  const [form, setForm] = useState({ name: agency.name, email: agency.email, password: '' });
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function run(work: () => Promise<unknown>, done: string | null) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await work();
      onChanged();
      if (done) setNotice(done);
      else onClose();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const toggle = (id: string) => setChosen((prev) => {
    const next = new Set(prev);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  function saveLogin(e: FormEvent) {
    e.preventDefault();
    const { password, ...rest } = form;
    void run(async () => {
      await updateAgency(token, agency.id, password ? { ...rest, password } : rest);
      setForm((f) => ({ ...f, password: '' }));
    }, password ? 'Saved. Earlier sign-ins have ended; share the new password with the agency.' : 'Saved.');
  }

  return (
    <Modal title={agency.name} onClose={onClose} activeTab={tab} onTab={(id) => { setTab(id as Tab); setError(null); setNotice(null); }}
      tabs={[{ id: 'users', label: 'Users it can see' }, { id: 'unmapped', label: `Unmapped accounts${agency.unmapped.length ? ` (${agency.unmapped.length})` : ''}` }, { id: 'login', label: 'Login' }]}>
      {error && <div className="error-banner" role="alert"><span>{error}</span></div>}
      {notice && <div className="ws-notice ok" role="status">{notice}</div>}
      {tab === 'users' ? (
        <>
          <p className="ws-sub">The agency sees the health of every Instagram account and Facebook Page of the users you tick.</p>
          <ul className="account-list">
            {users.map((u) => (
              <li key={u.id}>
                <label className="ws-check"><input type="checkbox" checked={chosen.has(u.id)} onChange={() => toggle(u.id)} /><strong>@{u.username}</strong></label>
                <span className="ws-sub">{accountsText(u)}</span>
              </li>
            ))}
          </ul>
          <button type="button" className="btn btn-primary" style={{ marginTop: 16 }} disabled={busy}
            onClick={() => void run(() => setAgencyUsers(token, agency.id, [...chosen]), 'Users saved.')}>{busy ? 'Saving…' : 'Save users'}</button>
        </>
      ) : tab === 'unmapped' ? (
        <>
          <p className="ws-sub">Accounts this agency unmapped. It can’t bring them back itself; only you can.</p>
          {agency.unmapped.length === 0 ? <p className="trends-empty-inline">Nothing has been unmapped.</p> : (
            <ul className="account-list">
              {agency.unmapped.map((a) => (
                <li key={a.id}>
                  <div>
                    <strong>{a.name ?? 'Unnamed account'}</strong>
                    <p className="ws-sub">{a.platform === 'instagram' ? 'Instagram' : 'Facebook Page'}, unmapped {new Date(a.unmapped_at).toLocaleString()}</p>
                  </div>
                  <button type="button" className="btn btn-secondary" disabled={busy} aria-label={`Map ${a.name ?? 'this account'} again`}
                    onClick={() => void run(() => restoreAgencyAccount(token, agency.id, a.id), `${a.name ?? 'The account'} is mapped again.`)}>Map again</button>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <>
          <form className="account-form" onSubmit={saveLogin}>
            <label><span>Agency name</span>
              <input required type="text" maxLength={100} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </label>
            <label><span>Login email</span>
              <input required type="email" maxLength={255} autoComplete="off" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </label>
            <label><span>New password</span>
              <input type="password" minLength={8} autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
              <small>Leave empty to keep the current one.</small>
            </label>
            <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save login'}</button>
          </form>
          <div className="ws-inline-controls">
            <button type="button" className="btn btn-secondary" disabled={busy}
              onClick={() => void run(() => updateAgency(token, agency.id, { is_active: !agency.is_active }), agency.is_active ? 'Login turned off.' : 'Login turned on.')}>
              {agency.is_active ? 'Turn login off' : 'Turn login on'}
            </button>
            {deleting ? (
              <>
                <span>Delete {agency.name}? Its login stops working. The CMS users and their accounts stay.</span>
                <button type="button" className="btn btn-secondary btn-danger" disabled={busy} onClick={() => void run(() => deleteAgency(token, agency.id), null)}>Yes, delete</button>
                <button type="button" className="btn btn-secondary" onClick={() => setDeleting(false)}>Keep it</button>
              </>
            ) : <button type="button" className="btn btn-secondary btn-danger" onClick={() => setDeleting(true)}>Delete agency</button>}
          </div>
        </>
      )}
    </Modal>
  );
}

const PLATFORMS = ['instagram', 'facebook', 'linkedin', 'youtube'] as const;
const day = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

function PersonLink({ href }: { href: string }) {
  return <a href={href} title={href} target="_blank" rel="noopener noreferrer nofollow">{href.replace(/^https?:\/\/(www\.)?/i, '').replace(/[?#].*$/, '').replace(/\/$/, '')}</a>;
}

/** Everyone who joined the waiting list from the sign-in page, newest first. Done people move to the archive. */
function WaitingList({ token }: { token: string }) {
  const { data, error } = useLive(() => fetchWaitlist(token), 'admin:waitlist');
  const [archive, setArchive] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const waiting = data?.people.filter((p) => !p.done_at) ?? [];
  const done = (data?.people.filter((p) => p.done_at) ?? []).sort((a, b) => b.done_at!.localeCompare(a.done_at!));
  const people = archive ? done : waiting;

  async function mark(id: string, isDone: boolean) {
    setSaving(id);
    setSaveError(null);
    try {
      await setWaitlistDone(token, id, isDone);
      invalidateLiveCache('admin:waitlist');
    } catch (err) {
      setSaveError(errorText(err));
    } finally {
      setSaving(null);
    }
  }

  return (
    <Panel title="Waiting list" sub={archive ? 'People you marked as done. If someone joins again, they go back to Waiting.' : 'People who asked for a studio on the sign-in page, newest first.'}
      actions={data ? (
        <div className="seg" role="group" aria-label="Which people">
          <button type="button" className={archive ? '' : 'active'} aria-pressed={!archive} onClick={() => setArchive(false)}>Waiting ({waiting.length})</button>
          <button type="button" className={archive ? 'active' : ''} aria-pressed={archive} onClick={() => setArchive(true)}>Archive ({done.length})</button>
        </div>
      ) : undefined}>
      {saveError && <div className="error-banner" role="alert"><span>{saveError}</span></div>}
      {error ? <p className="trends-empty-inline">{error}</p>
        : !data ? <p className="trends-empty-inline">Loading…</p>
          : people.length === 0 ? <p className="trends-empty-inline">{archive ? 'Nobody is archived yet.' : 'Nobody is waiting.'}</p>
            : (
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead><tr><th>Person</th><th>Phone</th><th>Accounts to connect</th><th>Links</th><th>{archive ? 'Done' : 'Joined'}</th><th><span className="sr-only">Action</span></th></tr></thead>
                  <tbody>
                    {people.map((p) => {
                      const links = p.links.filter((l) => /^https?:\/\//i.test(l));
                      return (
                        <tr key={p.id}>
                          <td><span className="admin-who"><i aria-hidden="true">{p.email[0].toUpperCase()}</i><a href={`mailto:${p.email}`}>{p.email}</a></span></td>
                          <td data-label="Phone"><a href={`tel:${p.phone}`}>{p.phone}</a></td>
                          <td data-label="Accounts">
                            <span className="admin-chips">
                              {PLATFORMS.filter((x) => p[x] > 0).map((x) => (
                                <span key={x} className="admin-count" title={`${p[x]} ${PLATFORM_LABEL[x]}`} aria-label={`${p[x]} ${PLATFORM_LABEL[x]}`}><PlatformIcon platform={x} size={16} />{p[x]}</span>
                              ))}
                            </span>
                          </td>
                          <td data-label="Links" className="admin-links">
                            {links.slice(0, 2).map((l) => <PersonLink key={l} href={l} />)}
                            {links.length > 2 && <details><summary>{links.length - 2} more</summary>{links.slice(2).map((l) => <PersonLink key={l} href={l} />)}</details>}
                          </td>
                          <td data-label={archive ? 'Done' : 'Joined'} className="admin-date">{day(p.done_at ?? p.created_at)}{p.done_at && <small>Joined {day(p.created_at)}</small>}</td>
                          <td className="admin-act">
                            <button type="button" className="btn btn-secondary" disabled={saving === p.id} onClick={() => void mark(p.id, !archive)}
                              aria-label={archive ? `Move ${p.email} back to waiting` : `Mark ${p.email} as done`}>{saving === p.id ? 'Saving…' : archive ? 'Move back' : 'Done'}</button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
    </Panel>
  );
}

/** Owner-only page: agency logins, which CMS users' accounts each one can see, the CMS users and the waiting list. */
export default function AgencyAdmin({ token }: { token: string }) {
  const { data, error: loadError } = useLive(() => fetchAgencies(token), 'admin:agencies');
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const refresh = () => invalidateLiveCache('admin:agencies');
  const open = data?.agencies.find((a) => a.id === openId);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const agency = await createAgency(token, form);
      setForm(EMPTY);
      refresh();
      setOpenId(agency.id); // straight on to choosing its users
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="ws">
      <main className="ws-main">
        <div className="ws-pagehead">
          <div>
            <h2>Agencies</h2>
            <p className="ws-sub">Agency logins, CMS users and the waiting list in one place. Only you can see this page.</p>
          </div>
        </div>
        <Panel title="Create agency" sub="Gives an agency its own login to see its users’ account health and scripts, and to add and edit scripts for them. After creating it, choose which users it can see.">
          {error && <div className="error-banner" role="alert"><span>{error}</span></div>}
          <form className="account-form" onSubmit={submit}>
            <label><span>Agency name</span>
              <input required type="text" maxLength={100} autoComplete="off" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </label>
            <label><span>Login email</span>
              <input required type="email" maxLength={255} autoComplete="off" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </label>
            <label><span>Password</span>
              <input required type="password" minLength={8} autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
              <small>At least 8 characters.</small>
            </label>
            <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create agency'}</button>
          </form>
        </Panel>

        <Panel title={data?.agencies.length ? `All agencies (${data.agencies.length})` : 'All agencies'}>
          {loadError ? <p className="trends-empty-inline">{loadError}</p>
            : !data ? <p className="trends-empty-inline">Loading…</p>
              : data.agencies.length === 0 ? <p className="trends-empty-inline">No agencies yet. Create one, then choose which users it can see.</p>
                : (
                  <div className="admin-table-wrap">
                    <table className="admin-table">
                      <thead><tr><th>Agency</th><th>Login</th><th>Users it can see</th><th>Last sign-in</th><th><span className="sr-only">Manage</span></th></tr></thead>
                      <tbody>
                        {data.agencies.map((a) => (
                          <tr key={a.id}>
                            <td><span className="admin-who"><i aria-hidden="true">{a.name[0].toUpperCase()}</i><span><strong>{a.name}</strong><small>{a.email}</small></span></span></td>
                            <td data-label="Login"><span className={`admin-status${a.is_active ? ' is-on' : ''}`}>{a.is_active ? 'On' : 'Off'}</span></td>
                            <td data-label="Users">{a.users.length ? <span className="admin-chips">{a.users.map((u) => <span key={u.id} className="tag">@{u.username}</span>)}</span> : 'None yet'}</td>
                            <td data-label="Last sign-in" className="admin-date">{a.last_login_at ? <>{day(a.last_login_at)}<small>{new Date(a.last_login_at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</small></> : 'Never'}</td>
                            <td className="admin-act"><button type="button" className="btn btn-secondary" onClick={() => setOpenId(a.id)} aria-label={`Manage ${a.name}`}>Manage</button></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
          {data && open && <ManageAgency key={open.id} token={token} agency={open} users={data.users} onChanged={refresh} onClose={() => setOpenId(null)} />}
        </Panel>
        <UserAdmin token={token} />
        <WaitingList token={token} />
      </main>
    </div>
  );
}
