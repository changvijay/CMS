import bcrypt from 'bcryptjs';
import { asId, withTx } from './scripts/store.js';

/**
 * The people of an agency and who looks after which client. Only the admin changes anything here.
 * What everyone reads is in agencyProfiles.js.
 */

export const problem = (message, status = 400) => Object.assign(new Error(message), { status });

/** The start of a query for employees (as `m`), without their password. */
export const employee = (more = '') => `
  SELECT m.id::text AS id, 'EMP-' || lpad(m.employee_no::text, GREATEST(3, length(m.employee_no::text)), '0') AS employee_id, m.full_name, m.email, m.phone, m.role, m.gender,
         m.employment_type, to_char(m.joining_date, 'YYYY-MM-DD') AS joining_date, m.producer_id::text AS producer_id, m.skills, m.is_active${more}`;

/** One login email can't be used twice, also not by an agency and a member. */
async function checkEmail(db, email) {
  if (email && (await db.query('SELECT 1 FROM agencies WHERE email = $1', [email])).rows.length) throw problem('Another login already uses this email.', 409);
}
const duplicate = (err) => (err.code === '23505' && String(err.constraint).includes('email') ? problem('Another login already uses this email.', 409) : err);

async function checkProducer(db, agencyId, producerId) {
  if (!producerId) return;
  const { rows } = await db.query("SELECT 1 FROM agency_members WHERE id = $2 AND agency_id = $1 AND role = 'producer'", [agencyId, producerId]);
  if (!rows.length) throw problem('Choose a producer from your team.');
}

/** Producers lead a team, and Finance works for the whole agency. */
const noProducer = (role) => role === 'producer' || role === 'finance';

const COLUMNS = ['full_name', 'email', 'phone', 'role', 'employment_type', 'joining_date', 'producer_id', 'skills', 'gender', 'is_active'];

/** `values` are checked by readMemberInput. Returns { id }. */
export async function createMember(pool, agencyId, { password, ...values }) {
  const hash = await bcrypt.hash(password, 10);
  const v = noProducer(values.role) ? { ...values, producer_id: null } : values;
  try {
    return await withTx(async (db) => {
      await db.query('SELECT 1 FROM agencies WHERE id = $1 FOR UPDATE', [agencyId]); // one at a time, so no two get the same number
      await checkEmail(db, v.email);
      await checkProducer(db, agencyId, v.producer_id);
      const given = COLUMNS.filter((c) => v[c] !== undefined);
      const { rows } = await db.query(
        `INSERT INTO agency_members (agency_id, password_hash, employee_no${given.map((c) => `, ${c}`).join('')})
         VALUES ($1, $2, (SELECT COALESCE(MAX(employee_no), 0) + 1 FROM agency_members WHERE agency_id = $1)${given.map((_, i) => `, $${i + 3}`).join('')}) RETURNING id::text AS id`,
        [agencyId, hash, ...given.map((c) => v[c])]);
      return { id: rows[0].id };
    }, pool);
  } catch (err) {
    throw duplicate(err);
  }
}

/** Changes the given fields. Returns { ok }, or null when it isn't one of the agency's people. */
export async function updateMember(pool, agencyId, memberId, { password, ...values }) {
  const id = asId(memberId);
  if (!id) return null;
  const hash = password ? await bcrypt.hash(password, 10) : undefined;
  try {
    return await withTx(async (db) => {
      const { rows } = await db.query('SELECT role FROM agency_members WHERE id = $2 AND agency_id = $1 FOR UPDATE', [agencyId, id]);
      if (!rows.length) return null;
      const v = { ...values, ...(hash && { password_hash: hash }) };
      const role = v.role ?? rows[0].role;
      if (rows[0].role === 'producer' && role !== 'producer') {
        const busy = await db.query('SELECT 1 FROM agency_members WHERE producer_id = $1 UNION ALL SELECT 1 FROM agency_users WHERE producer_id = $1 LIMIT 1', [id]);
        if (busy.rows.length) throw problem('This producer still has a team or clients. Move them to another producer first.', 409);
      }
      if (noProducer(role)) v.producer_id = null;
      await checkEmail(db, v.email);
      await checkProducer(db, agencyId, v.producer_id);
      const given = [...COLUMNS, 'password_hash'].filter((c) => v[c] !== undefined);
      if (given.length) await db.query(`UPDATE agency_members SET ${given.map((c, i) => `${c} = $${i + 2}`).join(', ')}, updated_at = NOW() WHERE id = $1`, [id, ...given.map((c) => v[c])]);
      return { ok: true };
    }, pool);
  } catch (err) {
    throw duplicate(err);
  }
}

/** Changes a client's producer (null = nobody), gender, or what they see in their own CMS. Unfinished scripts move along to the producer. Returns null when it isn't the agency's client. */
export async function updateClient(pool, agencyId, clientId, { producer_id: producerId, ...rest }) {
  const id = asId(clientId);
  if (!id) return null;
  return withTx(async (db) => {
    const given = ['gender', 'see_health', 'see_changes'].filter((c) => rest[c] !== undefined);
    if (given.length && !(await db.query(`UPDATE agency_users SET ${given.map((c, i) => `${c} = $${i + 3}`).join(', ')} WHERE agency_id = $1 AND user_id = $2`, [agencyId, id, ...given.map((c) => rest[c])])).rowCount) return null;
    if (producerId === undefined) return { ok: true };
    await checkProducer(db, agencyId, producerId);
    const { rowCount } = await db.query('UPDATE agency_users SET producer_id = $3 WHERE agency_id = $1 AND user_id = $2', [agencyId, id, producerId]);
    if (!rowCount) return null;
    await db.query("UPDATE script_assignments SET producer_id = $3, updated_at = NOW() WHERE agency_id = $1 AND user_id = $2 AND approved_status <> 'approved'", [agencyId, id, producerId]);
    return { ok: true };
  }, pool);
}
