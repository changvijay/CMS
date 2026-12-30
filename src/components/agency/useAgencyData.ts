import { useEffect, useState } from 'react';
import { AgencySessionError, type AgencyListFilter } from '../../services/agency';

interface State<T> { key: string; data: T | null; error: string | null }

/** Script data already loaded on this visit. In memory only, so a browser reload starts fresh. */
const memory = new Map<string, { promise: Promise<unknown>; data?: unknown }>();

export const listKey = (filter: AgencyListFilter) => `scripts:${JSON.stringify([filter.group, filter.user, filter.q, filter.page, filter.by, filter.sort])}`;
export const calendarKey = (from: string, to: string) => `script-calendar:${from}:${to}`;

/** Forgets everything remembered, or only the keys that start with `start`. Call after a change to any script, on Refresh, and on sign-out. */
export const forgetAgencyData = (start = '') => { for (const key of [...memory.keys()]) if (key.startsWith(start)) memory.delete(key); };

/** Puts something that came along with another answer into memory. */
export const rememberAgencyData = (key: string, data: unknown) => { memory.set(key, { promise: Promise.resolve(data), data }); };

/** What is loaded already under the keys that start with `start`. */
export const knownAgencyData = <T>(start: string) => [...memory].filter(([key, v]) => key.startsWith(start) && v.data !== undefined).map(([, v]) => v.data as T);

/** Changes what is loaded already, after a save, so nothing has to be asked again. */
export function changeAgencyData<T>(start: string, change: (data: T) => T) {
  for (const [key, v] of [...memory]) if (key.startsWith(start) && v.data !== undefined) rememberAgencyData(key, change(v.data as T));
}

/** One request per key, also when two views ask at once. A failed one is forgotten, so it can be tried again. */
export function loadRemembered<T>(key: string, load: () => Promise<T>): Promise<T> {
  const known = memory.get(key);
  if (known) return known.promise as Promise<T>;
  const entry: { promise: Promise<unknown>; data?: unknown } = {
    promise: load().then(
      (data) => { entry.data = data; return data; },
      (err: unknown) => { if (memory.get(key) === entry) memory.delete(key); throw err; },
    ),
  };
  memory.set(key, entry);
  return entry.promise as Promise<T>;
}

/**
 * Loads once per `key`. `retry` loads again; a finished sign-in is reported through `onSessionEnd`.
 * With `remember`, what was loaded before is shown at once without asking again.
 */
export function useAgencyData<T>(key: string, load: () => Promise<T>, onSessionEnd: () => void, { remember = false } = {}) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<State<T>>({ key: '', data: null, error: null });
  const current = `${key}#${attempt}`;
  useEffect(() => {
    let stale = false;
    (remember ? loadRemembered(key, load) : load()).then(
      (data) => { if (!stale) setState({ key: current, data, error: null }); },
      (err: unknown) => {
        if (stale) return;
        if (err instanceof AgencySessionError) return onSessionEnd();
        setState({ key: current, data: null, error: err instanceof Error ? err.message : 'Something went wrong. Try again.' });
      },
    );
    return () => { stale = true; };
    // `load` and `onSessionEnd` are new functions on every render; `current` says when to load again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current]);
  const ready = state.key === current;
  const known = !ready && remember ? (memory.get(key)?.data as T | undefined) ?? null : null;
  return { loading: !ready && !known, data: ready ? state.data : known, error: ready ? state.error : null, retry: () => setAttempt((n) => n + 1) };
}
