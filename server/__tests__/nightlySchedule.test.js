import { describe, it, expect, vi } from 'vitest';

vi.mock('../db.js', async (importOriginal) => ({ ...(await importOriginal()), pool: { query: vi.fn() }, isDbReady: () => true }));
vi.mock('node-cron', () => ({ default: { schedule: vi.fn() } }));

const { dueNightlyPeriod, claimJob } = await import('../jobs/snapshot.js');
const { claimManualSync } = await import('../routes/history.js');

// 02:00 IST is 20:30 UTC the day before.
describe('dueNightlyPeriod', () => {
  it('is still the previous night just before 2 AM IST', () => {
    expect(dueNightlyPeriod(new Date('2026-12-04T20:29:00Z'))).toBe('2026-12-04');
  });
  it('becomes the new day at 2 AM IST', () => {
    expect(dueNightlyPeriod(new Date('2026-12-04T20:30:00Z'))).toBe('2026-12-05');
  });
  it('stays on that day through the afternoon (so a missed run catches up)', () => {
    expect(dueNightlyPeriod(new Date('2026-12-05T09:00:00Z'))).toBe('2026-12-05');
  });
  it('treats just after IST midnight as the night before', () => {
    expect(dueNightlyPeriod(new Date('2026-12-04T19:00:00Z'))).toBe('2026-12-04');
  });
});

describe('claimJob', () => {
  it('only the caller whose insert or update went through does the work', async () => {
    const db = { query: vi.fn().mockResolvedValueOnce({ rowCount: 1 }).mockResolvedValueOnce({ rowCount: 0 }) };
    expect(await claimJob('nightly', '2026-12-05', db)).toBe(true);
    expect(await claimJob('nightly', '2026-12-05', db)).toBe(false);
  });
});

describe('claimManualSync', () => {
  it('allows the first update of the hour', async () => {
    const db = { query: vi.fn().mockResolvedValueOnce({ rowCount: 1 }) };
    expect(await claimManualSync(1, db)).toEqual({ ok: true });
  });
  it('refuses a second one and says when the next is allowed', async () => {
    const next = new Date('2026-12-05T10:00:00Z');
    const db = { query: vi.fn().mockResolvedValueOnce({ rowCount: 0 }).mockResolvedValueOnce({ rows: [{ next_at: next }] }) };
    expect(await claimManualSync(1, db)).toEqual({ ok: false, nextAllowedAt: next });
  });
});
