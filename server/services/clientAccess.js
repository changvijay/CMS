import { isDbReady, pool as dbPool } from '../db.js';

/**
 * What the agency's admin lets a client see in their own CMS and mobile app (agency_users.see_health, see_changes):
 *  - health: the Health page with their own accounts
 *  - changes: how numbers went up or down against the period before
 * Both are off until the admin turns them on. With several agencies, one saying yes is enough.
 * Someone who is nobody's client sees the changes; `health` is then null, and the owner check decides.
 */
export async function loadAccess(userId, pool = dbPool) {
  const { rows } = await pool.query('SELECT bool_or(see_health) AS health, bool_or(see_changes) AS changes FROM agency_users WHERE user_id = $1', [userId]);
  const { health = null, changes = null } = rows[0] ?? {};
  return { health, changes: changes ?? true };
}

/** What the CMS and the app are told at sign-in. */
export async function accessOf(user) {
  const access = isDbReady() ? await loadAccess(user.id) : { health: null, changes: true };
  return { ...access, health: access.health ?? isOwner(user) };
}

/** The owner account: id 1, username "chang". */
export const isOwner = (user) => String(user?.id) === '1' && user?.username === 'chang';
