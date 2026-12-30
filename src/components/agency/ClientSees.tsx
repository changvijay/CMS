import { useState } from 'react';
import { AgencySessionError, type AgencyTeamApi, type ClientSees as Sees } from '../../services/agency';
import { errorMessage } from '../../utils/errors';
import { toast } from '../scripts/util';

const CHOICES: { key: keyof Sees; label: string; hint: string }[] = [
  { key: 'see_health', label: 'Health menu', hint: 'The Health page with their own accounts, on the website.' },
  { key: 'see_changes', label: 'Up/down percentages', hint: 'The green and red changes against the period before, on the website and the mobile app.' },
];

/** What the client sees in their own CMS and app. Only for the admin; each switch saves at once. */
export function ClientSees({ id, name, sees: loaded, api, onSessionEnd }: { id: string; name: string; sees: Sees; api: AgencyTeamApi; onSessionEnd: () => void }) {
  const [sees, setSees] = useState(loaded);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function change(key: keyof Sees, on: boolean, label: string) {
    setBusy(true);
    setError('');
    setSees((s) => ({ ...s, [key]: on }));
    try {
      await api.editClient(id, { [key]: on });
      toast(`${label} ${on ? 'on' : 'off'} for ${name}`);
    } catch (err) {
      if (err instanceof AgencySessionError) return onSessionEnd();
      setSees((s) => ({ ...s, [key]: !on }));
      setError(errorMessage(err, 'Could not save.'));
    }
    setBusy(false);
  }
  return (
    <section className="ag-plist ag-sees" aria-label="What this client can see">
      <h2>What this client can see</h2>
      <ul>
        {CHOICES.map((c) => (
          <li key={c.key}>
            <label className="ag-switch">
              <span><strong>{c.label}</strong><small>{c.hint}</small></span>
              <input type="checkbox" role="switch" checked={sees[c.key]} disabled={busy} onChange={(e) => void change(c.key, e.target.checked, c.label)} />
            </label>
          </li>
        ))}
      </ul>
      {error && <div className="sv-banner error" role="alert">{error}</div>}
      <p>{name} sees a change the next time they open or reload the CMS.</p>
    </section>
  );
}
