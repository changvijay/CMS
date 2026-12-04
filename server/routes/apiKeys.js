import express from 'express';
import { isDbReady } from '../db.js';
import { createApiKey, listApiKeys, revokeApiKey } from '../services/apiKeys.js';

/** Profile page: make, list and revoke the personal API keys AI agents use for the MCP server. */
export function createApiKeysRouter(authenticateToken) {
  const router = express.Router();
  router.use('/api-keys', authenticateToken, (req, res, next) => (isDbReady() ? next() : res.status(503).json({ error: 'Database is not connected.' })));

  router.get('/api-keys', async (req, res) => {
    try {
      res.json({ keys: await listApiKeys(req.user.userId) });
    } catch (err) {
      console.error('List API keys failed:', err.message);
      res.status(500).json({ error: 'Could not load your keys.' });
    }
  });

  router.post('/api-keys', async (req, res) => {
    try {
      const out = await createApiKey(req.user.userId, { name: req.body?.name, canWrite: req.body?.can_write === true });
      if (!out.key) return res.status(out.status).json({ error: out.error });
      // no-store: the only response that ever carries the full key.
      res.setHeader('Cache-Control', 'no-store');
      res.status(201).json({ key: out.key, api_key: out.apiKey });
    } catch (err) {
      console.error('Create API key failed:', err.message);
      res.status(500).json({ error: 'Could not create the key.' });
    }
  });

  router.delete('/api-keys/:id', async (req, res) => {
    try {
      if (!(await revokeApiKey(req.user.userId, req.params.id))) return res.status(404).json({ error: 'Key not found.' });
      res.status(204).end();
    } catch (err) {
      console.error('Revoke API key failed:', err.message);
      res.status(500).json({ error: 'Could not revoke the key.' });
    }
  });

  return router;
}
