import express from 'express';
import { pool, isDbReady } from '../db.js';
import { processPayload } from '../services/automationEngine.js';
import { createAutomationDb } from '../services/automationDb.js';
import { sender, checkToken } from '../services/instagramMessaging.js';
import { verifySignature } from '../services/webhookEvents.js';
import { findIgUserId, processPolicyPayload } from '../services/policyEvents.js';
import { processHealthPayload } from '../services/healthEvents.js';
import { savePageComments } from '../services/pageComments.js';
import { refreshPageIntegrityById } from '../services/pageIntegrity.js';

/**
 * Public endpoint Instagram calls. It is protected by Meta's request signature, not by a login.
 * Replies are sent BEFORE answering 200: on Cloud Run the CPU is throttled once a response is sent,
 * so background work could stall. Duplicates from Meta's retries are absorbed by the event table.
 */
export function createWebhooksRouter({ env = process.env, processor = processPayload, dbFactory = () => createAutomationDb(pool, { checkToken }), isReady = isDbReady, policyProcessor = (payload) => processPolicyPayload(payload, { pool }),
  healthProcessor = (payload) => processHealthPayload(payload, { pool, findIgUserId, refresh: (id) => refreshPageIntegrityById(pool, id) }),
  commentProcessor = (payload) => savePageComments(payload, pool) } = {}) {
  const router = express.Router();

  // One-time handshake when the webhook is saved in the Meta dashboard
  router.get(['/webhooks/instagram', '/webhooks/facebook'], (req, res) => {
    const expected = env.WEBHOOK_VERIFY_TOKEN;
    if (expected && req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === expected) {
      return res.status(200).type('text/plain').send(String(req.query['hub.challenge'] ?? ''));
    }
    return res.sendStatus(403);
  });

  router.post('/webhooks/instagram', async (req, res) => {
    // Instagram Login webhooks are signed with the Instagram app secret, which differs from the Meta app secret.
    const secrets = [env.INSTAGRAM_APP_SECRET, env.META_APP_SECRET].map((s) => String(s ?? '').trim()).filter(Boolean);
    if (!secrets.length) {
      console.error('Webhook received but META_APP_SECRET is not set; refusing to process unsigned events.');
      return res.status(503).json({ error: 'META_APP_SECRET is not configured.' });
    }
    const signature = req.get('x-hub-signature-256');
    if (!secrets.some((secret) => verifySignature(req.rawBody, signature, secret))) {
      console.error(`Webhook rejected: signature does not match ${secrets.length > 1 ? 'INSTAGRAM_APP_SECRET or META_APP_SECRET' : 'META_APP_SECRET'}. `
        + 'Use the "Instagram app secret" from Meta -> Instagram -> API setup with Instagram login.');
      return res.sendStatus(403);
    }
    if (!isReady()) return res.sendStatus(503); // Meta will retry later

    try {
      const results = await processor(req.body, { db: dbFactory(), sender, dryRun: env.AUTOMATION_DRY_RUN === 'true' });
      if (results.length) console.log('Webhook:', results.map((r) => `${r.source}:${r.status}${r.reason ? `[${r.reason}]` : ''}${r.error ? `(${r.error.code})` : ''}`).join(', '));
      else console.log('Webhook received with no comment or message events.');
      return res.sendStatus(200);
    } catch (error) {
      console.error('Webhook processing error:', error);
      return res.sendStatus(500); // lets Meta retry; the event table prevents double replies
    }
  });

  // Facebook Page events. Stored: Messenger policy events, integrity (violations, restrictions, appeals) and content that was
  // removed, hidden, blocked or muted, and comments (for the Live events tab). Everything else is ignored.
  router.post('/webhooks/facebook', async (req, res) => {
    const secrets = [env.FACEBOOK_APP_SECRET, env.META_APP_SECRET].map((s) => String(s ?? '').trim()).filter(Boolean);
    if (!secrets.length) {
      console.error('Facebook webhook received but FACEBOOK_APP_SECRET is not set; refusing to process unsigned events.');
      return res.status(503).json({ error: 'FACEBOOK_APP_SECRET is not configured.' });
    }
    const signature = req.get('x-hub-signature-256');
    if (!secrets.some((secret) => verifySignature(req.rawBody, signature, secret))) {
      console.error('Facebook webhook rejected: signature does not match FACEBOOK_APP_SECRET or META_APP_SECRET.');
      return res.sendStatus(403);
    }
    if (!isReady()) return res.sendStatus(503); // Meta will retry later

    try {
      const results = [...(await policyProcessor(req.body)), ...(await healthProcessor(req.body)), ...(await commentProcessor(req.body))];
      const entries = [].concat(req.body?.entry ?? []);
      if (results.length) console.log('Facebook webhook:', results.map((r) => `${r.action}:${r.saved ? 'saved' : 'duplicate'}${r.matched ? '' : '[no_instagram_match]'}`).join(', '));
      // Likes and new posts arrive all day, so skipped `feed` events are not worth a log line.
      else if (!entries.some((e) => e?.changes?.[0]?.field === 'feed')) console.log('Facebook webhook received with nothing to store. Object:', req.body?.object, 'entry keys:', JSON.stringify(entries.map((e) => Object.keys(e ?? {}))));
      return res.sendStatus(200);
    } catch (error) {
      console.error('Facebook webhook processing error:', error);
      return res.sendStatus(500); // lets Meta retry; the unique key prevents double rows
    }
  });

  return router;
}
