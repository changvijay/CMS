import { useCallback, useEffect, useEffectEvent, useState } from 'react';
import { errorMessage } from '../../utils/errors';

interface Fresh<T> { key: string; data: T | null; error: string | null }

/**
 * Loads for `key` (null = nothing to load) and again every `everyMs` while the tab is visible. Unlike useLive, nothing is
 * kept in the shared cache or on the device: this is for private messages. A failed repeat keeps what is on screen.
 */
export function useFresh<T>(load: () => Promise<T>, key: string | null, everyMs = 0) {
  const [state, setState] = useState<Fresh<T> | null>(null);
  const [tick, setTick] = useState(0);
  const run = useEffectEvent(load);

  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    run().then(
      (data) => { if (!cancelled) setState({ key, data, error: null }); },
      (err) => { if (!cancelled) setState((s) => (s?.key === key && s.data ? s : { key, data: null, error: errorMessage(err, 'Could not load this.') })); },
    );
    return () => { cancelled = true; };
  }, [key, tick]);

  useEffect(() => {
    if (!key || !everyMs) return;
    const t = setInterval(() => { if (!document.hidden) setTick((n) => n + 1); }, everyMs);
    return () => clearInterval(t);
  }, [key, everyMs]);

  const current = state && state.key === key ? state : null;
  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { data: current?.data ?? null, error: current?.error ?? null, loading: Boolean(key) && !current, reload };
}
