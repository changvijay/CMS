import { useState } from 'react';
import { AgencySessionError, type AgencyScriptsApi } from '../../services/agency';
import { errorMessage } from '../../utils/errors';
import { ImportForm } from '../scripts/ImportPanel';
import { Modal } from '../workspace/ui';

/** One Excel file for many users; the User ID column says whose script each row is. */
export function ImportScriptsDialog({ api, onImported, onClose, onSessionEnd }: {
  api: AgencyScriptsApi; onImported: (n: number) => void; onClose: () => void; onSessionEnd: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title="Import scripts" onClose={onClose}>
      <div className="sv">
        <ImportForm hint="Needs a User ID and a Title column." templateLabel="the template with your users’ IDs"
          send={(file, commit) => { setError(null); return api.importFile(file, commit); }} getTemplate={() => { setError(null); return api.template(); }}
          details={(check) => <ul className="ag-per-user">{check.per_user.map((u) => <li key={u.id}><span>{u.username} (ID {u.id})</span><strong>{u.count}</strong></li>)}</ul>}
          onError={(err) => (err instanceof AgencySessionError ? onSessionEnd() : setError(errorMessage(err, 'Something went wrong. Try again.')))} onImported={onImported} />
        {error && <div className="sv-banner error" role="alert">{error}</div>}
      </div>
    </Modal>
  );
}
