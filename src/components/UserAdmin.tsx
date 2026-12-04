import { useState, type FormEvent } from 'react';
import { createUser, fetchUsers, type User } from '../services/api';
import { Panel } from './workspace/ui';
import { invalidateLiveCache, useLive } from './workspace/useLive';

const EMPTY = { username: '', email_address: '', phone_number: '', password: '' };

function errorText(err: unknown, fallback: string): string {
  return (err instanceof Error ? err.message : fallback).replace(/^Error \d+: /, '');
}

/** Owner-only: create users and list everything in public.users. */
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

      <Panel title="All users" sub={users ? `${users.length} in public.users` : undefined}>
        {listError ? (
          <p className="trends-empty-inline">{listError}</p>
        ) : !users ? (
          <p className="trends-empty-inline">Loading…</p>
        ) : (
          <div className="viz-table-wrap">
            <table className="viz-table">
              <thead>
                <tr><th>ID</th><th>Username</th><th>Email</th><th>Phone</th><th>Status</th><th>Created</th></tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id}>
                    <td>{u.id}</td>
                    <td>@{u.username}</td>
                    <td>{u.email_address}</td>
                    <td>{u.phone_number || '–'}</td>
                    <td>{u.is_active ? 'Active' : 'Deactivated'}</td>
                    <td>{new Date(u.created_at).toLocaleDateString()}</td>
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
