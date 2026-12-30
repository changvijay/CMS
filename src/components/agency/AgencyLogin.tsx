import { useState, type FormEvent } from 'react';
import { agencyLogin, type Agency } from '../../services/agency';

export function AgencyLogin({ notice, onSignIn }: { notice: string | null; onSignIn: (token: string, agency: Agency) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { token, agency } = await agencyLogin(email.trim(), password);
      onSignIn(token, agency);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign in. Try again.');
      setBusy(false);
    }
  }

  return (
    <main className="login-container">
      <div className="login-card">
        <div className="login-header">
          <img className="brand-logo-full" src="/brand/logo.webp" alt="CMS, Chang Content Management System" width="200" height="152" />
          <h1>Agency sign in</h1>
          <p>For agencies and their teams</p>
        </div>
        {error ? <div className="error-alert" role="alert"><span>{error}</span></div>
          : notice && <div className="ws-notice" role="status">{notice}</div>}
        <form className="login-form ag-login-form" onSubmit={submit}>
          <label><span>Email</span>
            <input type="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label><span>Password</span>
            <input type={show ? 'text' : 'password'} required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          <label className="ws-check"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />Show password</label>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        </form>
        <div className="login-footer"><p>Forgot your password? Ask the person who gave you this login to reset it.</p></div>
      </div>
    </main>
  );
}
