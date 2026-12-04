import { createHash, randomBytes } from 'node:crypto';
import { pool } from '../db.js';

/**
 * Personal API keys: how an AI agent signs in to the MCP server as one user.
 * A key is "cms_" + 32 random bytes. Only its sha256 hash is stored, so a leaked database cannot be used to sign in,
 * and the key itself is shown to the user once, when it is made.
 */

export const KEY_PREFIX = 'cms_';
export const MAX_ACTIVE_KEYS = 10;
const TOUCH_EVERY_MS = 60 * 1000;

export const hashApiKey = (key) => createHash('sha256').update(key).digest('hex');
const newKey = () => `${KEY_PREFIX}${randomBytes(32).toString('base64url')}`;
const looksLikeKey = (key) => typeof key === 'string' && key.startsWith(KEY_PREFIX) && key.length > 20 && key.length < 100;

const PUBLIC_COLUMNS = 'id, name, key_prefix, can_write, created_at, last_used_at';

/** Makes a key. Returns { key, apiKey } (the full key appears only here) or { status, error }. */
export async function createApiKey(userId, { name, canWrite = false } = {}, db = pool) {
  const label = String(name ?? '').trim().slice(0, 60);
  if (!label) return { status: 400, error: 'Give the key a name, for example "Claude Code on my laptop".' };
  const { rows: [{ n }] } = await db.query('SELECT COUNT(*)::int AS n FROM api_keys WHERE user_id = $1 AND revoked_at IS NULL', [userId]);
  if (n >= MAX_ACTIVE_KEYS) return { status: 409, error: `You can have up to ${MAX_ACTIVE_KEYS} keys. Revoke one you no longer use first.` };
  const key = newKey();
  const { rows } = await db.query(
    `INSERT INTO api_keys (user_id, name, key_prefix, key_hash, can_write) VALUES ($1, $2, $3, $4, $5) RETURNING ${PUBLIC_COLUMNS}`,
    [userId, label, key.slice(0, 12), hashApiKey(key), Boolean(canWrite)]
  );
  return { key, apiKey: rows[0] };
}

/** The user's keys that still work, newest first. Never includes the key or its hash. */
export async function listApiKeys(userId, db = pool) {
  const { rows } = await db.query(
    `SELECT ${PUBLIC_COLUMNS} FROM api_keys WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC`, [userId]);
  return rows;
}

/** Stops one of the user's keys working at once. True when it was theirs and still active. */
export async function revokeApiKey(userId, id, db = pool) {
  if (!/^\d{1,18}$/.test(String(id))) return false;
  const { rowCount } = await db.query('UPDATE api_keys SET revoked_at = now() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL', [id, userId]);
  return rowCount === 1;
}

const lastTouched = new Map(); // key id -> ms, so a busy agent doesn't write last_used_at on every call

/**
 * The user a key belongs to, or null when it is unknown, revoked, or its user is deactivated.
 * Returns { userId, username, email, keyId, canWrite }.
 */
export async function authenticateApiKey(key, db = pool, now = Date.now()) {
  if (!looksLikeKey(key)) return null;
  const { rows } = await db.query(
    `SELECT k.id, k.user_id, k.can_write, u.username, u.email_address
       FROM api_keys k JOIN users u ON u.id = k.user_id
      WHERE k.key_hash = $1 AND k.revoked_at IS NULL AND u.is_active`,
    [hashApiKey(key)]
  );
  const row = rows[0];
  if (!row) return null;
  const id = String(row.id);
  if (now - (lastTouched.get(id) ?? 0) >= TOUCH_EVERY_MS) {
    lastTouched.set(id, now);
    if (lastTouched.size > 5000) lastTouched.delete(lastTouched.keys().next().value);
    db.query('UPDATE api_keys SET last_used_at = now() WHERE id = $1', [row.id]).catch(() => {});
  }
  return { userId: Number(row.user_id), username: row.username, email: row.email_address, keyId: id, canWrite: row.can_write };
}
