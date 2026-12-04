import { describe, it, expect, vi, beforeEach } from 'vitest';
import { clearLiveCache, invalidateAfterSync, invalidateLiveCache, loadShared, peekLiveCache, storedDataKeys, syncedDataKeys } from './useLive';

describe('live cache', () => {
  beforeEach(() => clearLiveCache());

  it('shares one request between callers asking for the same key at once', async () => {
    let resolve!: (v: string) => void;
    const load = vi.fn(() => new Promise<string>((r) => { resolve = r; }));
    const a = loadShared('history:youtube:1', load);
    const b = loadShared('history:youtube:1', load);
    resolve('data');
    expect(await Promise.all([a, b])).toEqual(['data', 'data']);
    expect(load).toHaveBeenCalledTimes(1);
    expect(peekLiveCache('history:youtube:1')).toBe('data');
  });

  it('does not cache a failed request', async () => {
    await expect(loadShared('k', () => Promise.reject(new Error('down')))).rejects.toThrow('down');
    expect(peekLiveCache('k')).toBeUndefined();
  });

  it('invalidates by prefix and leaves other keys', async () => {
    await loadShared('history:youtube:1:a', async () => 1);
    await loadShared('history:instagram:1:a', async () => 2);
    await loadShared('vids:1', async () => 3);
    invalidateLiveCache(...storedDataKeys('youtube'));
    expect(peekLiveCache('history:youtube:1:a')).toBeUndefined();
    expect(peekLiveCache('history:instagram:1:a')).toBe(2);
    expect(peekLiveCache('vids:1')).toBe(3);
  });

  it('does not store a result that was invalidated while it was loading', async () => {
    let resolve!: (v: string) => void;
    const pending = loadShared('overview:x', () => new Promise<string>((r) => { resolve = r; }));
    invalidateLiveCache('overview:');
    resolve('stale');
    await pending;
    expect(peekLiveCache('overview:x')).toBeUndefined();
  });

  it('names the stored-data keys a sync makes out of date', () => {
    expect(storedDataKeys('linkedin')).toEqual(['history:linkedin:', 'media:linkedin:', 'overview:']);
    expect(storedDataKeys()).toEqual(['history:', 'media:', 'overview:']);
  });

  it('a sync also drops the live panels of that platform, not of the others', async () => {
    await loadShared('fb:7:2026-11-01:2026-11-30:stored:0:daily', async () => 1);
    await loadShared('acct:3:a:b', async () => 2);
    await loadShared('overview:a:b', async () => 3);
    invalidateAfterSync({ errors: [] }, 'facebook');
    expect(peekLiveCache('fb:7:2026-11-01:2026-11-30:stored:0:daily')).toBeUndefined();
    expect(peekLiveCache('overview:a:b')).toBeUndefined();
    expect(peekLiveCache('acct:3:a:b')).toBe(2);
    expect(syncedDataKeys()).toEqual(expect.arrayContaining(['fb:', 'acct:', 'yt:', 'vids:', 'stories:', 'accounts:instagram']));
  });

  it('reloads once more after an account timed out, since it is still saving on the server', async () => {
    vi.useFakeTimers();
    try {
      invalidateAfterSync({ errors: [{ code: 504 }] });
      await loadShared('overview:a:b', async () => 'early');
      vi.advanceTimersByTime(60 * 1000);
      expect(peekLiveCache('overview:a:b')).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});
