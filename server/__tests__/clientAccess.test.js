import { beforeEach, describe, expect, it, vi } from 'vitest';

const query = vi.fn();
vi.mock('../db.js', () => ({ pool: { query: (...a) => query(...a) }, isDbReady: () => true }));
const { accessOf, loadAccess } = await import('../services/clientAccess.js');

beforeEach(() => { query.mockReset(); });
const answer = (health, changes) => query.mockResolvedValue({ rows: [{ health, changes }] });
const chang = { id: 1, username: 'chang' };

describe('what a client can see', () => {
  it('is nobody\'s client: changes are shown, and Health is for the owner only', async () => {
    answer(null, null);
    expect(await loadAccess(9)).toEqual({ health: null, changes: true });
    expect(await accessOf({ id: 9, username: 'someone' })).toEqual({ health: false, changes: true });
    expect(await accessOf(chang)).toEqual({ health: true, changes: true });
  });
  it('is a client: only what the admin turned on, the owner included', async () => {
    answer(false, false);
    expect(await accessOf(chang)).toEqual({ health: false, changes: false });
    answer(true, false);
    expect(await accessOf({ id: 9, username: 'someone' })).toEqual({ health: true, changes: false });
  });
  it('asks only about that user', async () => {
    answer(false, true);
    await loadAccess(9);
    expect(query.mock.calls[0][1]).toEqual([9]);
  });
});
