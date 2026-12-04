import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchSyncStatus, SyncLimitError } from '../../services/api';

/** Everyone's "Update data" buttons share one answer: pressing it on one page locks it on all of them. */
let shared: number | null = null;
const listeners = new Set<(at: number | null) => void>();
const publish = (at: number | null) => {
  shared = at;
  for (const l of listeners) l(at);
};

const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/**
 * "Update data" may be pressed once an hour. Returns whether the button is locked, a label for it, and `track`
 * to call with the outcome of a sync (a result or the error it threw) so the lock follows the server's answer.
 */
export function useSyncLimit(token: string) {
  const [nextAt, setNextAt] = useState<number | null>(shared);
  // The time the lock is checked against; moved forward when the hour is up (render stays pure).
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    listeners.add(setNextAt);
    let cancelled = false;
    fetchSyncStatus(token)
      .then((s) => { if (!cancelled) publish(s.next_allowed_at ? Date.parse(s.next_allowed_at) : null); })
      .catch(() => { /* the server still enforces the limit; the button just stays enabled */ });
    return () => {
      cancelled = true;
      listeners.delete(setNextAt);
    };
  }, [token]);

  // Unlock by itself when the hour is up.
  const locked = nextAt !== null && nextAt > now;
  useEffect(() => {
    if (!locked || nextAt === null) return;
    const id = window.setTimeout(() => setNow(Date.now()), Math.min(Math.max(nextAt - Date.now(), 0) + 500, 2 ** 31 - 1));
    return () => window.clearTimeout(id);
  }, [locked, nextAt]);

  const track = useCallback((outcome: { next_allowed_at?: string | null } | unknown) => {
    if (outcome instanceof SyncLimitError) publish(outcome.nextAllowedAt ? Date.parse(outcome.nextAllowedAt) : null);
    else if (outcome && typeof outcome === 'object' && 'next_allowed_at' in outcome) {
      const at = (outcome as { next_allowed_at?: string | null }).next_allowed_at;
      publish(at ? Date.parse(at) : null);
    }
  }, []);

  return useMemo(() => ({
    locked,
    /** Button text while locked, e.g. "Next update 3:45 PM". */
    label: locked && nextAt !== null ? `Next update ${clock(nextAt)}` : null,
    title: locked ? 'Update data works once an hour. Numbers also update automatically every night at 2 AM.' : undefined,
    track,
  }), [locked, nextAt, track]);
}
