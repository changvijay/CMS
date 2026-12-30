import express from 'express';
import { findUserById, pool, isDbReady } from '../db.js';
import { checkAccount, listAccounts, loadAccount, userScope } from '../services/accountChecks.js';
import { loadInstagramHealth, loadPageHealth } from '../services/accountHealth.js';
import { isOwner, loadAccess } from '../services/clientAccess.js';
import { refreshPageIntegrity } from '../services/pageIntegrity.js';

/** Account health for the signed-in user's own accounts. */
export function createHealthRouter(authenticateToken) {
  const router = express.Router();

  const owned = (table, idOf, handler) => async (req, res) => {
    if (!isDbReady()) return res.status(503).json({ error: 'Database is not connected.' });
    const id = String(idOf(req) ?? '');
    if (!/^\d{1,18}$/.test(id)) return res.status(400).json({ error: 'A numeric account id is required.' });
    try {
      const { rows } = await pool.query(`SELECT * FROM ${table} WHERE id = $1 AND user_id = $2`, [id, req.user.userId]);
      if (!rows[0]) return res.status(404).json({ error: 'Choose one of your connected accounts.' });
      return res.json(await handler(rows[0], req));
    } catch (err) {
      console.error('Account health error:', err.message);
      return res.status(500).json({ error: 'Failed to load account health.' });
    }
  };

  router.get('/instagram/health', authenticateToken, owned('instagram_accounts', (req) => req.query.accountId, (account) => loadInstagramHealth(pool, account)));

  // ?refresh=true asks Facebook now instead of showing the last nightly answer
  router.get('/facebook-pages/:id/health', authenticateToken, owned('facebook_pages', (req) => req.params.id, async (page, req) => {
    if (req.query.refresh === 'true' && !page.deauthorized_at) await refreshPageIntegrity(pool, page);
    return loadPageHealth(pool, page);
  }));

  // The Health page: someone's own accounts, with the same answers an agency gets. For clients whose agency shows it, and an owner who is nobody's client.
  const health = (fn) => [authenticateToken, async (req, res) => {
    if (!isDbReady()) return res.status(503).json({ error: 'Database is not connected.' });
    try {
      const access = await loadAccess(req.user.userId);
      if (!(access.health ?? isOwner(await findUserById(req.user.userId)))) return res.status(404).json({ error: 'Not found.' });
      const data = await fn(userScope(req.user.userId), req.params);
      return data ? res.json(data) : res.status(404).json({ error: 'Account not found.' });
    } catch (err) {
      console.error('Health page error:', err.message);
      return res.status(500).json({ error: 'Something went wrong. Try again.' });
    }
  }];
  router.get('/health/accounts', health(async (scope) => ({ accounts: await listAccounts(pool, scope) })));
  router.get('/health/accounts/:platform/:id', health((scope, { platform, id }) => loadAccount(pool, scope, platform, id)));
  router.post('/health/accounts/:platform/:id/check', health((scope, { platform, id }) => checkAccount(pool, scope, platform, id)));

  return router;
}
