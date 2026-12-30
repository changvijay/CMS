import { useState } from 'react';
import { AgencySessionError } from '../../services/agency';
import { errorMessage } from '../../utils/errors';

/** Sends a form: shows what went wrong inside the dialog, and stays open then. Closes it afterwards, or does `then`. */
export function useSend(onClose: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const send = async (job: () => Promise<unknown>, then = onClose) => {
    setBusy(true);
    setError('');
    try {
      await job();
      setBusy(false);
      then();
    } catch (err) {
      if (err instanceof AgencySessionError) return;
      setError(errorMessage(err, 'Could not save.'));
      setBusy(false);
    }
  };
  return { busy, error, setError, send };
}
