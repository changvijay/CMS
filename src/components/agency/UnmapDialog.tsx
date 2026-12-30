import { useState } from 'react';
import { AgencySessionError, type AgencyAccount } from '../../services/agency';
import { Modal } from '../workspace/ui';

/** Asks before an account leaves the agency, because the agency can't bring it back. */
export function UnmapDialog({ account, unmap, onDone, onClose, onSessionEnd }: {
  account: AgencyAccount; unmap: (platform: string, id: string) => Promise<unknown>; onDone: () => void; onClose: () => void; onSessionEnd: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await unmap(account.platform, account.id);
      onDone();
    } catch (err) {
      if (err instanceof AgencySessionError) return onSessionEnd();
      setError(err instanceof Error ? err.message : 'Something went wrong. Try again.');
      setBusy(false);
    }
  }

  return (
    <Modal title={`Unmap ${account.name}?`} onClose={onClose}>
      <div className="ag-confirm">
        {error && <div className="error-banner" role="alert"><span>{error}</span></div>}
        <p>This account will disappear from your agency’s page, for everyone who uses this login.</p>
        <p><strong>You can’t map it again yourself.</strong> Only Chang IT Solution can bring it back. Contact <a href="mailto:info@changtechs.com">info@changtechs.com</a>.</p>
        <div className="ag-confirm-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>Keep account</button>
          <button type="button" className="btn ag-btn-danger" onClick={() => void confirm()} disabled={busy}>{busy ? 'Unmapping…' : 'Unmap account'}</button>
        </div>
      </div>
    </Modal>
  );
}
