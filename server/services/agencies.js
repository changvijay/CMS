import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { agencyScope, checkAccount, listAccounts, loadAccount, unmapAccount } from './accountChecks.js';

export const AGENCY_TOKEN_TTL = '12h';
const PURPOSE = 'agency';
// Compared against when the email is unknown, so a wrong email takes as long as a wrong password.
const DUMMY_HASH = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 10);

/** Changes with the password, so a reset ends every earlier sign-in. */
const passwordMark = (hash) => crypto.createHash('sha256').update(hash).digest('hex').slice(0, 16);

/** What a signed-in person may know about themself. */
export const profileOf = (who) => ({ name: who.name, email: who.email, role: who.role, person: who.person });

/** A member's row with their agency, as the person routes work with. The agency's own login is the admin. */
const asMember = (m) => ({ id: m.agency_id, name: m.agency, email: m.email, role: m.role, person: m.full_name, memberId: m.id, producerId: m.producer_id });
const MEMBER = `SELECT m.id::text AS id, m.agency_id, m.email, m.full_name, m.role, m.producer_id::text AS producer_id, m.password_hash, m.is_active AND a.is_active AS is_active, a.name AS agency
  FROM agency_members m JOIN agencies a ON a.id = m.agency_id`;

/** Returns { token, agency }, or { error } for a wrong login or one that is turned off. Works for an agency and for its members. */
export async function signInAgency(pool, secret, email, password) {
  const { rows } = await pool.query('SELECT id, name, email, password_hash, is_active FROM agencies WHERE email = $1', [email]);
  const member = rows[0] ? null : (await pool.query(`${MEMBER} WHERE m.email = $1`, [email])).rows[0];
  const agency = rows[0] ?? member;
  const valid = await bcrypt.compare(password, agency?.password_hash ?? DUMMY_HASH);
  if (!agency || !valid) return { error: 'Wrong email or password.', status: 401 };
  if (!agency.is_active) return { error: 'This login is turned off. Contact the person who gave it to you.', status: 403 };
  await pool.query(`UPDATE ${member ? 'agency_members' : 'agencies'} SET last_login_at = NOW() WHERE id = $1`, [agency.id]);
  // `purpose` keeps this token out of the CMS: authenticateToken refuses any token that has one.
  const token = jwt.sign({ purpose: PURPOSE, agencyId: String(member?.agency_id ?? agency.id), ...(member && { memberId: member.id }), mark: passwordMark(agency.password_hash) }, secret, { expiresIn: AGENCY_TOKEN_TTL });
  return { token, agency: profileOf(member ? asMember(member) : { ...agency, role: 'admin', person: agency.name }) };
}

/** The person a token belongs to: { id (of the agency), name, email, role, person, memberId?, producerId? }, or null. Read from the
 * database on every request, so turning a login off or changing a role works at once. */
export async function agencyFromToken(pool, secret, token) {
  let data;
  try {
    data = jwt.verify(String(token ?? ''), secret, { algorithms: ['HS256'] });
  } catch {
    return null;
  }
  if (data.purpose !== PURPOSE || !/^\d+$/.test(String(data.agencyId ?? ''))) return null;
  if (data.memberId !== undefined) {
    if (!/^\d+$/.test(String(data.memberId))) return null;
    const member = (await pool.query(`${MEMBER} WHERE m.id = $1 AND m.agency_id = $2`, [data.memberId, data.agencyId])).rows[0];
    return member?.is_active && passwordMark(member.password_hash) === data.mark ? asMember(member) : null;
  }
  const { rows } = await pool.query('SELECT id, name, email, password_hash FROM agencies WHERE id = $1 AND is_active', [data.agencyId]);
  const agency = rows[0];
  return agency && passwordMark(agency.password_hash) === data.mark ? { id: agency.id, name: agency.name, email: agency.email, role: 'admin', person: agency.name } : null;
}

// ----- What an agency sees -----

export const listAgencyAccounts = (pool, agencyId) => listAccounts(pool, agencyScope(agencyId));
export const loadAgencyAccount = (pool, agencyId, platform, id) => loadAccount(pool, agencyScope(agencyId), platform, id);
export const checkAgencyAccount = (pool, agencyId, platform, id) => checkAccount(pool, agencyScope(agencyId), platform, id);
export const unmapAgencyAccount = unmapAccount;

// ----- What the owner manages -----

const ADMIN_LIST = `
  SELECT a.id, a.name, a.email, a.is_active, a.last_login_at, a.created_at,
         COALESCE((SELECT json_agg(json_build_object('id', u.id::text, 'username', u.username) ORDER BY u.id)
                     FROM agency_users au JOIN users u ON u.id = au.user_id WHERE au.agency_id = a.id), '[]') AS users,
         COALESCE((SELECT json_agg(json_build_object('id', un.id::text, 'platform', un.platform, 'name', un.name, 'unmapped_at', un.unmapped_at) ORDER BY un.id DESC)
                     FROM agency_unmapped_accounts un WHERE un.agency_id = a.id), '[]') AS unmapped
    FROM agencies a`;

export async function listAgencies(pool) {
  return (await pool.query(`${ADMIN_LIST} ORDER BY a.id`)).rows;
}

const getAgency = async (pool, id) => (await pool.query(`${ADMIN_LIST} WHERE a.id = $1`, [id])).rows[0] ?? null;

/** Every CMS user, with how many accounts an agency would see through them. */
export async function listMappableUsers(pool) {
  return (await pool.query(
    `SELECT u.id, u.username,
            (SELECT COUNT(*)::int FROM instagram_accounts i WHERE i.user_id = u.id) AS instagram,
            (SELECT COUNT(*)::int FROM facebook_pages p WHERE p.user_id = u.id) AS facebook
       FROM users u ORDER BY u.id`)).rows;
}

/** An agency can't take the login email of someone's employee. */
async function checkEmail(pool, email) {
  if (email && (await pool.query('SELECT 1 FROM agency_members WHERE email = $1', [email])).rows.length) throw Object.assign(new Error('Another login already uses this email.'), { status: 409 });
}

const duplicate = (err) => (err.code === '23505' ? Object.assign(new Error('Another agency already uses this email.'), { status: 409 }) : err);

export async function createAgency(pool, { name, email, password }) {
  await checkEmail(pool, email);
  try {
    const { rows } = await pool.query('INSERT INTO agencies (name, email, password_hash) VALUES ($1,$2,$3) RETURNING id', [name, email, await bcrypt.hash(password, 10)]);
    return getAgency(pool, rows[0].id);
  } catch (err) {
    throw duplicate(err);
  }
}

/** Changes only the fields that are given. Returns null when there is no such agency. */
export async function updateAgency(pool, id, { name, email, password, is_active }) {
  await checkEmail(pool, email);
  try {
    const { rowCount } = await pool.query(
      `UPDATE agencies SET name = COALESCE($2, name), email = COALESCE($3, email), password_hash = COALESCE($4, password_hash),
              is_active = COALESCE($5, is_active), updated_at = NOW() WHERE id = $1`,
      [id, name ?? null, email ?? null, password ? await bcrypt.hash(password, 10) : null, is_active ?? null]);
    return rowCount ? getAgency(pool, id) : null;
  } catch (err) {
    throw duplicate(err);
  }
}

export async function deleteAgency(pool, id) {
  return (await pool.query('DELETE FROM agencies WHERE id = $1', [id])).rowCount > 0;
}

/** Gives an unmapped account back to the agency. Returns null when there is nothing to give back. */
export async function remapAccount(pool, id, unmappedId) {
  const { rowCount } = await pool.query('DELETE FROM agency_unmapped_accounts WHERE id = $2 AND agency_id = $1', [id, unmappedId]);
  return rowCount ? getAgency(pool, id) : null;
}

/** Replaces the agency's users with exactly `userIds`. Returns null when there is no such agency. */
export async function setAgencyUsers(pool, id, userIds) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const found = await client.query('SELECT 1 FROM agencies WHERE id = $1 FOR UPDATE', [id]);
    if (!found.rowCount) {
      await client.query('ROLLBACK');
      return null;
    }
    await client.query('DELETE FROM agency_users WHERE agency_id = $1 AND NOT (user_id = ANY($2::bigint[]))', [id, userIds]);
    await client.query('INSERT INTO agency_users (agency_id, user_id) SELECT $1, unnest($2::bigint[]) ON CONFLICT DO NOTHING', [id, userIds]);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err.code === '23503') throw Object.assign(new Error('One of the chosen users no longer exists. Reload the page.'), { status: 400 });
    throw err;
  } finally {
    client.release();
  }
  return getAgency(pool, id);
}
