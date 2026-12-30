import { useState, type FormEvent } from 'react';
import '../assets/css/workspace.css';
import { createAgency, deleteAgency, fetchAgencies, restoreAgencyAccount, setAgencyUsers, updateAgency, type AgencyRecord, type MappableUser } from '../services/api';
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

/** The address to send to an agency, ready to copy. */
function LoginAddress() {
  const url = `${window.location.origin}/agency/login`;
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null);
  return (
    <Panel title="Agency login page" sub="Send this address to the agency, with the email and password you set below."
      actions={(
        <div className="ws-inline-controls">
          <button type="button" className="btn btn-primary" onClick={() => {
            navigator.clipboard.writeText(url).then(() => setCopied('yes'), () => setCopied('failed'));
          }}>{copied === 'yes' ? 'Copied' : 'Copy address'}</button>
          <a className="btn btn-secondary" href={url} target="_blank" rel="noopener">Open</a>
        </div>
      )}>
      <code style={{ display: 'inline-block', maxWidth: '100%', overflowWrap: 'anywhere' }}>{url}</code>
      {copied === 'failed' && <p className="trends-empty-inline" role="status">Copying is blocked in this browser. Select the address and copy it.</p>}
    </Panel>
  );
}

/** Owner-only page: create agency logins and choose which CMS users' accounts each one can see. */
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
            <p className="ws-sub">Give an agency its own login to see its users’ account health and scripts, and to add and edit scripts for them. Only you can see this page.</p>
          </div>
        </div>
        <LoginAddress />
        <Panel title="Create agency" sub="After creating it, choose which users it can see.">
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

        <Panel title="All agencies">
          {loadError ? <p className="trends-empty-inline">{loadError}</p>
            : !data ? <p className="trends-empty-inline">Loading…</p>
              : data.agencies.length === 0 ? <p className="trends-empty-inline">No agencies yet. Create one, then choose which users it can see.</p>
                : (
                  <ul className="account-list">
                    {data.agencies.map((a) => (
                      <li key={a.id}>
                        <div>
                          <strong>{a.name}</strong> <span className={a.is_active ? 'tag tag-rate' : 'tag'}>{a.is_active ? 'On' : 'Off'}</span>
                          <p className="ws-sub">
                            {a.email}<br />
                            {a.users.length ? `Sees ${a.users.map((u) => `@${u.username}`).join(', ')}` : 'Sees no users yet'}<br />
                            {a.last_login_at ? `Last sign-in ${new Date(a.last_login_at).toLocaleString()}` : 'Never signed in'}
                          </p>
                        </div>
                        <button type="button" className="btn btn-secondary" onClick={() => setOpenId(a.id)} aria-label={`Manage ${a.name}`}>Manage</button>
                      </li>
                    ))}
                  </ul>
                )}
          {data && open && <ManageAgency key={open.id} token={token} agency={open} users={data.users} onChanged={refresh} onClose={() => setOpenId(null)} />}
        </Panel>
      </main>
    </div>
  );
}
