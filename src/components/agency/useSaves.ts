import { useRef } from 'react';
import { AgencySessionError } from '../../services/agency';
import { forgetAgencyData } from './useAgencyData';

/** Runs saves one after another, so each starts from what the last one saved. */
export function useSaves(onSessionEnd: () => void) {
  const last = useRef<Promise<unknown>>(Promise.resolve());
  return <T>(job: () => Promise<T>): Promise<T> => {
    const run = last.current.then(job);
    last.current = run.catch(() => {});
    return run.catch((err: unknown) => {
      if (err instanceof AgencySessionError) onSessionEnd();
      else forgetAgencyData('finance'); // someone may have changed it, so the page asks again next time
      throw err;
    });
  };
}
