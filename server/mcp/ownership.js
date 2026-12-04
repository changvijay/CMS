import { accountsOf } from '../utils/accounts.js';
import { getFacebookPagesByUserId } from '../routes/facebookInsights.js';

/**
 * Strict ownership for AI agents. The website falls back to the user's first account when an id is not theirs;
 * an agent gets an error instead, so a wrong or guessed id never silently returns some other data.
 */

const notYours = (what) => Object.assign(new Error(`That ${what} is not yours or is no longer connected. Use an id from list_accounts.`), { status: 404, expose: true, body: { error: `That ${what} is not yours or is no longer connected. Use an id from list_accounts.` } });

const ownedFrom = (rows, id, what) => {
  if (id === undefined || id === null || id === '') return rows[0] ?? null;
  const row = rows.find((r) => String(r.id) === String(id));
  if (!row) throw notYours(what);
  return row;
};

/** The user's account with this id (or their first one when no id is given). Throws for anyone else's id. */
export async function ownAccount(userId, platform, accountId) {
  return ownedFrom(await accountsOf(platform, userId), accountId, `${platform} account`);
}

/** The user's Facebook Page with this id (or their first one when no id is given). Throws for anyone else's id. */
export async function ownPage(userId, pageId) {
  return ownedFrom(await getFacebookPagesByUserId(userId), pageId, 'Facebook Page');
}

/**
 * A last check on what goes back to the agent: any row that names a user must name this one.
 * Throws when something of another user slipped through, so it is never sent.
 */
export function assertOwnData(value, userId) {
  const walk = (node) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== 'object') return;
    for (const [k, v] of Object.entries(node)) {
      if (k === 'user_id' && v !== null && v !== undefined && String(v) !== String(userId)) {
        throw new Error('A result contained another user\'s data and was blocked.');
      }
      walk(v);
    }
  };
  walk(value);
}
