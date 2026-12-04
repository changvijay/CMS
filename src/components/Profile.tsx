import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { changePassword, getInstagramAccounts, getYoutubeAccounts, isOwner, type User } from '../services/api';
import UserAdmin from './UserAdmin';
import ApiKeys from './ApiKeys';
import '../assets/css/workspace.css';
import { Panel, StatTiles } from './workspace/ui';
import { useLive } from './workspace/useLive';

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '–' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
}

function ChangePassword({ token }: { token: string }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (next.length < 8) return setError('New password must be at least 8 characters.');
    if (next !== confirm) return setError('The new passwords don’t match.');
    if (next === current) return setError('New password must be different from the current one.');
    setBusy(true);
    try {
      await changePassword(token, current, next);
      setCurrent('');
      setNext('');
      setConfirm('');
      setNotice('Password changed. Other devices have been signed out.');
    } catch (err) {
      setError((err instanceof Error ? err.message : 'Could not change the password.').replace(/^Error \d+: /, ''));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title="Change password" sub="You stay signed in here; other devices will need the new password.">
      {error && <div className="error-banner"><span>{error}</span></div>}
      {notice && <div className="ws-notice ok" role="status">{notice}</div>}
      <form className="account-form" onSubmit={submit}>
        <label><span>Current password</span>
          <input required type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
        </label>
        <label><span>New password</span>
          <input required type="password" autoComplete="new-password" minLength={8} value={next} onChange={(e) => setNext(e.target.value)} />
          <small>At least 8 characters.</small>
        </label>
        <label><span>Confirm new password</span>
          <input required type="password" autoComplete="new-password" minLength={8} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </label>
        <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Change password'}</button>
      </form>
    </Panel>
  );
}

export default function Profile({ user, token, onLogout }: { user: User; token: string; onLogout: () => void }) {
  const counts = useLive(async () => {
    const [ig, yt] = await Promise.all([getInstagramAccounts(token), getYoutubeAccounts(token)]);
    return { instagram: ig.length, youtube: yt.length };
  }, `counts:${user.id}`);

  return (
    <div className="ws">
      <main className="ws-main">
        <div className="ws-pagehead">
          <div>
            <h2>My profile</h2>
            <p className="ws-sub">Your account details and connected accounts.</p>
          </div>
        </div>

        <section className="ws-profile">
          <div className="ws-avatar" aria-hidden="true">{user.username.charAt(0).toUpperCase()}</div>
          <div className="ws-profile-main">
            <h2>@{user.username}</h2>
            <span className="ws-handle">{user.email_address}</span>
          </div>
          <span className={`tag ${user.is_active ? 'tag-rate' : ''}`}>{user.is_active ? 'Active' : 'Deactivated'}</span>
        </section>

        <Panel title="Account details">
          <dl className="profile-details">
            <div><dt>Username</dt><dd>{user.username}</dd></div>
            <div><dt>Email</dt><dd>{user.email_address}</dd></div>
            <div><dt>Phone</dt><dd>{user.phone_number || 'Not provided'}</dd></div>
            <div><dt>Member since</dt><dd>{formatDate(user.created_at)}</dd></div>
          </dl>
        </Panel>

        <Panel title="Connected accounts" sub="Add, update or remove the accounts you analyse." actions={<Link className="btn btn-secondary" to="/accounts">Manage accounts</Link>}>
          {counts.error ? (
            <p className="trends-empty-inline">{counts.error}</p>
          ) : (
            <StatTiles items={[
              { label: 'Instagram accounts', value: counts.data ? String(counts.data.instagram) : '…' },
              { label: 'YouTube channels', value: counts.data ? String(counts.data.youtube) : '…' },
            ]} />
          )}
        </Panel>

        <ChangePassword token={token} />

        <ApiKeys token={token} />

        {isOwner(user) && <UserAdmin token={token} />}

        <Panel title="Session" sub="Signing out ends this session on this device.">
          <button className="btn btn-secondary btn-danger" onClick={onLogout}>Log out</button>
        </Panel>
      </main>
    </div>
  );
}
