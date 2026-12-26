import express from 'express';
import { pool as dbPool, isDbReady } from '../db.js';
import { deauthorize, deleteMetaUserData, parseSignedRequest } from '../services/metaDeletion.js';

const SECRETS = {
  facebook: (env) => [env.FACEBOOK_APP_SECRET, env.META_APP_SECRET],
  instagram: (env) => [env.INSTAGRAM_APP_SECRET, env.META_APP_SECRET],
};
const LABELS = {
  connected_accounts: 'Connected accounts', daily_statistics: 'Daily statistics', post_statistics: 'Post statistics', video_ai_reports: 'Video AI reports',
  auto_reply_rules: 'Auto-reply rules', auto_reply_activity: 'Auto-reply activity', cancelled_scheduled_posts: 'Scheduled posts cancelled',
  published_post_links: 'Links to published posts', sign_in_logs: 'Sign-in log lines', health_alerts: 'Account health alerts', policy_events: 'Policy events', page_status: 'Page status records',
};

/**
 * Public addresses Facebook and Instagram call when someone removes our app or asks for their data to be deleted.
 * Protected by Meta's signature (signed_request), like the webhooks.
 */
export function createMetaCallbacksRouter({ env = process.env, pool = dbPool, isReady = isDbReady } = {}) {
  const router = express.Router();
  const form = express.urlencoded({ extended: false, limit: '20kb' });

  const signed = (handler) => async (req, res) => {
    const { provider } = req.params;
    const secrets = SECRETS[provider](env).map((s) => String(s ?? '').trim()).filter(Boolean);
    if (!secrets.length) return res.status(503).json({ error: 'The app secret is not configured.' });
    const data = parseSignedRequest(req.body?.signed_request, secrets);
    if (!data) {
      console.error(`Meta ${provider} callback rejected: signed_request missing or signed with another secret.`);
      return res.status(403).json({ error: 'Invalid signed_request.' });
    }
    if (!isReady()) return res.status(503).json({ error: 'Database is not connected.' });
    try {
      return await handler(req, res, provider, data.user_id);
    } catch (err) {
      console.error(`Meta ${provider} callback failed:`, err.message);
      return res.status(500).json({ error: 'The request could not be completed.' });
    }
  };

  router.post('/meta/:provider(facebook|instagram)/deauthorize', form, signed(async (_req, res, provider, userId) => {
    const accounts = await deauthorize(pool, provider, userId);
    console.log(`Meta ${provider} deauthorize: ${accounts} account(s) disconnected.`);
    return res.json({ success: true });
  }));

  router.post('/meta/:provider(facebook|instagram)/data-deletion', form, signed(async (req, res, provider, userId) => {
    const { code, deleted } = await deleteMetaUserData(pool, provider, userId);
    console.log(`Meta ${provider} data deletion ${code}:`, JSON.stringify(deleted));
    const base = env.PUBLIC_BASE_URL?.trim().replace(/\/$/, '') || `${req.protocol}://${req.get('host')}`;
    return res.json({ url: `${base}/api/meta/data-deletion/${code}`, confirmation_code: code });
  }));

  // What was deleted, for the person holding the confirmation code: a plain page in a browser, JSON otherwise.
  router.get('/meta/data-deletion/:code', async (req, res) => {
    if (!isReady()) return res.status(503).json({ error: 'Database is not connected.' });
    try {
      const { rows } = await pool.query('SELECT confirmation_code, provider, status, deleted, created_at FROM data_deletion_requests WHERE confirmation_code = $1', [req.params.code]);
      const r = rows[0];
      if (!r) return res.status(404).json({ error: 'No deletion request has this code.' });
      if (req.accepts(['json', 'html']) !== 'html') return res.json(r);
      const items = Object.entries(r.deleted).filter(([, n]) => n > 0).map(([k, n]) => `<li>${LABELS[k] ?? 'Other records'}: ${Number(n)}</li>`).join('');
      const text = r.status === 'completed' ? 'Your data was deleted.' : 'We found no data stored for this account.';
      return res.type('html').send(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>Data deletion</title>
<body style="font:16px/1.5 system-ui;max-width:36rem;margin:3rem auto;padding:0 1rem"><h1>Data deletion</h1><p>${text}</p>${items ? `<ul>${items}</ul>` : ''}
<p>Date: ${new Date(r.created_at).toISOString().slice(0, 10)}<br>Confirmation code: ${r.confirmation_code}</p></body></html>`);
    } catch (err) {
      console.error('Deletion status failed:', err.message);
      return res.status(500).json({ error: 'Failed to load the request.' });
    }
  });

  return router;
}
