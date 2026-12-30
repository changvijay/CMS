import express from 'express';
import { isDbReady } from '../db.js';
import { createRateLimiter } from '../utils/rateLimit.js';
import { olderScripts, syncScripts } from '../services/scripts/sync.js';

/**
 * The ScriptVault app's two calls. Whether there is anything new comes with /api/auth/refresh.
 *   POST /scripts/sync         { cursor, device, changes } → what changed in the CMS since `cursor`
 *   GET  /scripts/sync/older   scripts completed over a month ago, 20 at a time
 */
export function createScriptsSyncRouter(authenticateToken, { limiter = createRateLimiter({ limit: 60, windowMs: 15 * 60 * 1000 }) } = {}) {
  const router = express.Router();

  router.use('/scripts/sync', authenticateToken, (req, res, next) => {
    if (!isDbReady()) return res.status(503).json({ error: 'The CMS is unavailable right now. Your changes are safe on this phone.' });
    const limit = limiter.hit(String(req.user.userId));
    if (limit.allowed) return next();
    res.setHeader('Retry-After', String(limit.retryAfterSeconds));
    res.status(429).json({ error: 'Too many syncs. Please wait a few minutes and try again.' });
  });

  const answer = (message, work) => async (req, res) => {
    try {
      res.json(await work(req));
    } catch (err) {
      if (err?.status && err.status < 500) return res.status(err.status).json({ error: err.message });
      console.error(message, err?.message ?? err);
      res.status(500).json({ error: message });
    }
  };

  router.post('/scripts/sync', answer('The sync failed. Your changes are safe on this phone.', (req) => syncScripts(req.user.userId, req.body)));
  router.get('/scripts/sync/older', answer('Could not load older scripts.', (req) => olderScripts(req.user.userId, { before: req.query.before })));

  return router;
}
