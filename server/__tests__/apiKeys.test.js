import { describe, it, expect, vi } from 'vitest';

vi.mock('../db.js', async (importOriginal) => ({ ...(await importOriginal()), pool: { query: vi.fn() }, isDbReady: () => true }));
const { authenticateApiKey, createApiKey, hashApiKey, revokeApiKey, MAX_ACTIVE_KEYS } = await import('../services/apiKeys.js');

describe('API keys', () => {
  it('makes a cms_ key and stores only its hash', async () => {
    const query = vi.fn().mockResolvedValueOnce({ rows: [{ n: 0 }] }).mockResolvedValueOnce({ rows: [{ id: '1', name: 'Laptop' }] });
    const out = await createApiKey(7, { name: 'Laptop', canWrite: true }, { query });
    expect(out.key).toMatch(/^cms_[A-Za-z0-9_-]{43}$/);
    const params = query.mock.calls[1][1];
    expect(params).toEqual([7, 'Laptop', out.key.slice(0, 12), hashApiKey(out.key), true]);
    expect(params).not.toContain(out.key);
  });

  it('needs a name and caps active keys', async () => {
    expect((await createApiKey(7, { name: ' ' }, { query: vi.fn() })).status).toBe(400);
    const query = vi.fn().mockResolvedValueOnce({ rows: [{ n: MAX_ACTIVE_KEYS }] });
    expect((await createApiKey(7, { name: 'x' }, { query })).status).toBe(409);
  });

  it('signs in with a known key and looks it up by hash, for active users and unrevoked keys only', async () => {
    const query = vi.fn().mockResolvedValueOnce({ rows: [{ id: '4', user_id: '7', can_write: false, username: 'u', email_address: 'e' }] }).mockResolvedValue({ rows: [] });
    const user = await authenticateApiKey('cms_abcdefghijklmnopqrstuvwxyz', { query }, 1e12);
    expect(user).toEqual({ userId: 7, username: 'u', email: 'e', keyId: '4', canWrite: false });
    const [sql, params] = query.mock.calls[0];
    expect(params).toEqual([hashApiKey('cms_abcdefghijklmnopqrstuvwxyz')]);
    expect(sql).toMatch(/revoked_at IS NULL/);
    expect(sql).toMatch(/u\.is_active/);
  });

  it('rejects unknown, revoked or malformed keys without a lookup for malformed ones', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    expect(await authenticateApiKey('cms_abcdefghijklmnopqrstuvwxyz', { query })).toBeNull();
    query.mockClear();
    expect(await authenticateApiKey('not-a-key', { query })).toBeNull();
    expect(await authenticateApiKey(undefined, { query })).toBeNull();
    expect(query).not.toHaveBeenCalled();
  });

  it('revokes only the user\'s own key', async () => {
    const query = vi.fn().mockResolvedValueOnce({ rowCount: 1 }).mockResolvedValueOnce({ rowCount: 0 });
    expect(await revokeApiKey(7, '4', { query })).toBe(true);
    expect(query.mock.calls[0][1]).toEqual(['4', 7]);
    expect(await revokeApiKey(7, '5', { query })).toBe(false);
    expect(await revokeApiKey(7, 'abc', { query })).toBe(false);
  });
});
