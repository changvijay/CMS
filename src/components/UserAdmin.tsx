import { useState, type FormEvent } from 'react';
import { createUser, fetchUsers, type User } from '../services/api';
import { Panel } from './workspace/ui';
import { invalidateLiveCache, useLive } from './workspace/useLive';

const EMPTY = { username: '', email_address: '', phone_number: '', password: '' };

function errorText(err: unknown, fallback: string): string {
  return (err instanceof Error ? err.message : fallback).replace(/^Error \d+: /, '');
}

/** Owner-only, on the Agencies page: create CMS users and list them all. */
export default function UserAdmin({ token }: { token: string }) {
  const list = useLive(() => fetchUsers(token), 'admin:users');
  const users: User[] | null = list.data;
  const listError = list.error;
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (form.password.length < 8) return setError('Password must be at least 8 characters.');
    setBusy(true);
    try {
      const user = await createUser(token, {
        username: form.username.trim(),
        email_address: form.email_address.trim(),
        phone_number: form.phone_number.trim() || undefined,
        password: form.password,
      });
      setForm(EMPTY);
      setNotice(`Created @${user.username}. They can sign in with that password now.`);
      invalidateLiveCache('admin:users');
      invalidateLiveCache('admin:agencies'); // the new user can be given to an agency straight away
    } catch (err) {
      setError(errorText(err, 'Could not create the user.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Panel title="Create user" sub="Only you can see this. The new user signs in with the username or email and this password.">
        {error && <div className="error-banner"><span>{error}</span></div>}
        {notice && <div className="ws-notice ok" role="status">{notice}</div>}
        <form className="account-form" onSubmit={submit}>
          <label><span>Username</span>
            <input required type="text" autoComplete="off" minLength={3} maxLength={100} pattern="[A-Za-z0-9._\-]+"
              value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} />
            <small>Letters, numbers, dot, dash or underscore.</small>
          </label>
          <label><span>Email</span>
            <input required type="email" autoComplete="off" maxLength={255}
              value={form.email_address} onChange={(e) => setForm({ ...form, email_address: e.target.value })} />
          </label>
          <label><span>Phone (optional)</span>
            <input type="text" autoComplete="off" maxLength={20}
              value={form.phone_number} onChange={(e) => setForm({ ...form, phone_number: e.target.value })} />
          </label>
          <label><span>Password</span>
            <input required type="password" autoComplete="new-password" minLength={8}
              value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
            <small>At least 8 characters.</small>
          </label>
          <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create user'}</button>
        </form>
      </Panel>

      <Panel title={users ? `All users (${users.length})` : 'All users'}>
        {listError ? (
          <p className="trends-empty-inline">{listError}</p>
        ) : !users ? (
          <p className="trends-empty-inline">Loading…</p>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr><th>User</th><th>User ID</th><th>Phone</th><th>Login</th><th>Created</th></tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id}>
                    <td><span className="admin-who"><i aria-hidden="true">{u.username.charAt(0).toUpperCase()}</i><span><strong>@{u.username}</strong><small>{u.email_address}</small></span></span></td>
                    <td data-label="User ID">{u.id}</td>
                    <td data-label="Phone">{u.phone_number ? <a href={`tel:${u.phone_number}`}>{u.phone_number}</a> : '–'}</td>
                    <td data-label="Login"><span className={`admin-status${u.is_active ? ' is-on' : ''}`}>{u.is_active ? 'On' : 'Off'}</span></td>
                    <td data-label="Created" className="admin-date">{new Date(u.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </>
  );
}
