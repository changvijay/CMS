import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import pg from 'pg';
import dotenv from 'dotenv';
import { refreshIfDue } from './services/instagramAuth.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const { Pool } = pg;

// SSL mode detection for cloud providers (Aiven, Render, Neon, Supabase)
const useSsl =
  process.env.PGSSLMODE === 'require' ||
  (process.env.PGHOST && process.env.PGHOST.includes('aivencloud.com')) ||
  (process.env.DATABASE_URL && process.env.DATABASE_URL.includes('sslmode=require'));

const sslOption = useSsl ? { rejectUnauthorized: false } : false;

// PostgreSQL Pool configuration
const poolConfig = process.env.DATABASE_URL
  ? {
    connectionString: process.env.DATABASE_URL,
    ssl: sslOption,
    max: 5,
    connectionTimeoutMillis: 15000,
  }
  : {
    user: process.env.PGUSER || 'postgres',
    password: process.env.PGPASSWORD || '',
    host: process.env.PGHOST || 'localhost',
    port: parseInt(process.env.PGPORT || '5432', 10),
    database: process.env.PGDATABASE || 'cms_db',
    ssl: sslOption,
    max: 5,
    connectionTimeoutMillis: 15000,
  };

let isDbConnected = false;
let dbLastError = null;

// Opening a connection takes about half a second, so idle ones stay open for 5 minutes instead of pg's 10 seconds.
export const pool = new Pool({ ...poolConfig, idleTimeoutMillis: 5 * 60 * 1000, keepAlive: true });

// Handle idle pool connection errors gracefully to prevent container crashes on startup.
// Managed Postgres drops idle connections, so an error here must trigger a reconnect, not a permanent outage.
pool.on('error', (err) => {
  console.warn('⚠️ Unexpected error on PostgreSQL pool connection:', err.message);
  isDbConnected = false;
  dbLastError = err.message;
  scheduleReconnect();
});

const RECONNECT_DELAY_MS = 10000;
let reconnectTimer = null;

function scheduleReconnect() {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    initDb();
  }, RECONNECT_DELAY_MS);
}

// Dynamic in-memory store for fallback mode when database is not initialized
const memoryDb = {
  users: [],
  instagram_accounts: [],
  youtube_accounts: [],
};

export async function initDb() {
  let client;
  try {
    client = await pool.connect();
    console.log('✅ Connected to PostgreSQL database successfully!');
    isDbConnected = true;
    dbLastError = null;

    // Run schema.sql script to ensure tables exist
    const schemaPath = path.join(__dirname, 'schema.sql');
    if (fs.existsSync(schemaPath)) {
      const sql = fs.readFileSync(schemaPath, 'utf8');
      await client.query(sql);
      console.log('✅ PostgreSQL Schema verified/initialized.');
    }
    client.release();
    client = null;
  } catch (err) {
    client?.release(err);
    console.warn(
      '⚠️ PostgreSQL connection status:',
      err.message,
      '\n👉 Note: Operating in fallback mode.'
    );
    isDbConnected = false;
    dbLastError = err.message;
    scheduleReconnect(); // a boot-time timeout must not leave the server disconnected until the next deploy
  }
}

export function getDbStatus() {
  return {
    connected: isDbConnected,
    mode: isDbConnected ? 'PostgreSQL' : 'Disconnected / Memory Mode',
    error: isDbConnected ? null : dbLastError,
    config: {
      host: process.env.PGHOST || 'localhost',
      port: process.env.PGPORT || '5432',
      database: process.env.PGDATABASE || 'cms_db',
      has_user: Boolean(process.env.PGUSER),
      has_password: Boolean(process.env.PGPASSWORD),
    },
  };
}

// Database helper methods
export async function findUserByUsernameOrEmail(identifier) {
  if (isDbConnected) {
    const query = `
      SELECT * FROM users 
      WHERE username = $1 OR email_address = $1 
      LIMIT 1
    `;
    const res = await pool.query(query, [identifier]);
    return res.rows[0] || null;
  } else {
    return (
      memoryDb.users.find(
        (u) =>
          u.username.toLowerCase() === identifier.toLowerCase() ||
          u.email_address.toLowerCase() === identifier.toLowerCase()
      ) || null
    );
  }
}

export async function findUserById(id) {
  if (isDbConnected) {
    const query = `SELECT id, username, email_address, phone_number, is_active, created_at FROM users WHERE id = $1`;
    const res = await pool.query(query, [parseInt(id, 10)]);
    return res.rows[0] || null;
  } else {
    const u = memoryDb.users.find((user) => user.id === parseInt(id, 10));
    if (!u) return null;
    const { password_hash, ...userInfo } = u;
    return userInfo;
  }
}

const PUBLIC_USER_COLUMNS = 'id, username, email_address, phone_number, is_active, created_at';

/** Every user (without password hashes), oldest first. */
export async function listUsers() {
  if (isDbConnected) {
    const res = await pool.query(`SELECT ${PUBLIC_USER_COLUMNS} FROM public.users ORDER BY id`);
    return res.rows;
  }
  return memoryDb.users.map(({ password_hash, ...u }) => u);
}

/** Adds a user. Throws an Error with code 'DUPLICATE' when the username or email is taken. */
export async function createUser({ username, email_address, phone_number, password_hash }) {
  if (isDbConnected) {
    try {
      const res = await pool.query(
        `INSERT INTO public.users (username, email_address, phone_number, password_hash)
         VALUES ($1, $2, $3, $4) RETURNING ${PUBLIC_USER_COLUMNS}`,
        [username, email_address, phone_number || null, password_hash],
      );
      return res.rows[0];
    } catch (err) {
      if (err.code === '23505') throw Object.assign(new Error('Username or email is already in use.'), { code: 'DUPLICATE' });
      throw err;
    }
  }
  const taken = memoryDb.users.some((u) => u.username.toLowerCase() === username.toLowerCase()
    || u.email_address.toLowerCase() === email_address.toLowerCase());
  if (taken) throw Object.assign(new Error('Username or email is already in use.'), { code: 'DUPLICATE' });
  const user = {
    id: memoryDb.users.reduce((m, u) => Math.max(m, u.id), 0) + 1,
    username, email_address, phone_number: phone_number || null, password_hash,
    is_active: true, created_at: new Date().toISOString(),
  };
  memoryDb.users.push(user);
  const { password_hash: _omit, ...publicUser } = user;
  return publicUser;
}

/** The stored password hash for one user, or null when the user is unknown. */
export async function getUserPasswordHash(userId) {
  if (isDbConnected) {
    const res = await pool.query('SELECT password_hash FROM users WHERE id = $1', [parseInt(userId, 10)]);
    return res.rows[0]?.password_hash ?? null;
  }
  const u = memoryDb.users.find((user) => user.id === parseInt(userId, 10));
  return u?.password_hash ?? null;
}

export async function updateUserPassword(userId, newPasswordHash) {
  if (isDbConnected) {
    await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [
      newPasswordHash,
      userId,
    ]);
  } else {
    const u = memoryDb.users.find((user) => user.id === parseInt(userId, 10));
    if (u) u.password_hash = newPasswordHash;
  }
}

const INSTAGRAM_COLUMNS = `id, user_id, page_name, access_token, page_id, ig_user_id, created_at,
  token_expires_at, token_refreshed_at, last_refresh_error, last_refresh_failed_at, profile_picture_url, deauthorized_at`;

export async function getInstagramAccountsByUserId(userId) {
  if (isDbConnected) {
    const query = `
      SELECT ${INSTAGRAM_COLUMNS}
      FROM instagram_accounts
      WHERE user_id = $1
      ORDER BY created_at DESC
    `;
    const res = await pool.query(query, [parseInt(userId, 10)]);
    // Every Instagram feature loads accounts here, so tokens due for renewal are renewed before use.
    return Promise.all(res.rows.map((a) => refreshIfDue(a)));
  } else {
    return memoryDb.instagram_accounts.filter(
      (acc) => acc.user_id === parseInt(userId, 10)
    );
  }
}

export async function getYoutubeAccountsByUserId(userId) {
  if (isDbConnected) {
    const query = `
      SELECT id, user_id, channel_name, access_token, playlist_id, created_at 
      FROM Youtube_accounts 
      WHERE user_id = $1 
      ORDER BY created_at DESC
    `;
    const res = await pool.query(query, [parseInt(userId, 10)]);
    return res.rows;
  } else {
    return memoryDb.youtube_accounts.filter(
      (acc) => acc.user_id === parseInt(userId, 10)
    );
  }
}

export async function getDataFromTable(tableName, userId) {
  const safeTable = tableName === 'Youtube_accounts' ? 'Youtube_accounts' : 'instagram_accounts';
  if (isDbConnected) {
    const query = `SELECT * FROM ${safeTable} WHERE user_id = $1 ORDER BY created_at DESC`;
    const res = await pool.query(query, [parseInt(userId, 10)]);
    return res.rows;
  } else {
    const key = safeTable.toLowerCase();
    return (memoryDb[key] || []).filter((acc) => acc.user_id === parseInt(userId, 10));
  }
}

export function isDbReady() {
  return isDbConnected;
}

export async function getAllInstagramAccounts() {
  if (!isDbConnected) return [];
  const res = await pool.query(`SELECT ${INSTAGRAM_COLUMNS} FROM instagram_accounts WHERE deauthorized_at IS NULL`);
  return Promise.all(res.rows.map((a) => refreshIfDue(a)));
}

export async function getAllYoutubeAccounts() {
  if (!isDbConnected) return [];
  const res = await pool.query('SELECT id, user_id, channel_name, access_token, playlist_id FROM Youtube_accounts');
  return res.rows;
}

// LinkedIn company pages. `page_name` / `page_id` mirror the Instagram shape so shared code keeps working.
const LINKEDIN_COLUMNS = `id, user_id, name AS page_name, member_id, vanity_name, access_token, access_token_expires_at,
  refresh_token, refresh_token_expires_at, split_part(member_id, ':', 4) AS page_id, created_at`;

export async function getLinkedInAccountsByUserId(userId) {
  if (!isDbConnected) return [];
  const res = await pool.query(
    `SELECT ${LINKEDIN_COLUMNS} FROM linkedin_accounts WHERE user_id = $1 AND member_id LIKE 'urn:li:organization:%' ORDER BY created_at DESC`,
    [parseInt(userId, 10)]
  );
  return res.rows;
}

export async function getAllFacebookPages() {
  if (!isDbConnected) return [];
  const res = await pool.query('SELECT id, user_id, page_id, name, picture_url, page_access_token FROM facebook_pages WHERE deauthorized_at IS NULL');
  return res.rows;
}

export async function getAllLinkedInAccounts() {
  if (!isDbConnected) return [];
  const res = await pool.query(`SELECT ${LINKEDIN_COLUMNS} FROM linkedin_accounts WHERE member_id LIKE 'urn:li:organization:%'`);
  return res.rows;
}
