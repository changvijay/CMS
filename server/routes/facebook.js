import express from 'express';
import jwt from 'jsonwebtoken';
import { pool, isDbReady } from '../db.js';
import { buildFacebookAuthUrl, exchangeFacebookCode, facebookConfig, fbGet, fetchManagedPages, isFacebookConfigured, logFacebookTokenDiagnostics, pagesFromPastedToken, subscribedFields, subscribePageWebhooks } from '../services/facebookApi.js';
import { listPageComments } from '../services/pageComments.js';
import { refreshPageIntegrity } from '../services/pageIntegrity.js';
import { flowLogger, mask, newFlowId, requestInfo } from '../utils/oauthLog.js';
import { resolveRedirectUri, safeReturnPath, withParams } from '../utils/oauth.js';

const CALLBACK_PATH = '/api/facebook/callback';

/**
 * Saves Pages for a user (Connect Facebook and pasted tokens share this). One row per Page: saving again updates it.
 * Also fills the linked Instagram account's professional id, so webhooks and publishing can match it.
 */
export async function savePages(userId, pages, scope, { log = null, keepMissing = false, fbUserId = null } = {}) {
  // A pasted token may lack instagram_basic or report no scopes: then keep what Connect Facebook stored before.
  const ig = keepMissing ? 'COALESCE(EXCLUDED.ig_user_id, facebook_pages.ig_user_id)' : 'EXCLUDED.ig_user_id';
  const sc = keepMissing ? 'COALESCE(EXCLUDED.scope, facebook_pages.scope)' : 'EXCLUDED.scope';
  const fb = keepMissing ? 'COALESCE(EXCLUDED.fb_user_id, facebook_pages.fb_user_id)' : 'EXCLUDED.fb_user_id';
  for (const p of pages) {
    await pool.query(
      `INSERT INTO facebook_pages (user_id, page_id, name, picture_url, page_access_token, ig_user_id, scope, fb_user_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (user_id, page_id) DO UPDATE SET name = EXCLUDED.name, picture_url = EXCLUDED.picture_url,
         page_access_token = EXCLUDED.page_access_token, ig_user_id = ${ig}, scope = ${sc}, fb_user_id = ${fb}, deauthorized_at = NULL, updated_at = NOW()`,
      [userId, p.page_id, p.name, p.picture_url, p.access_token, p.ig_user_id, scope, fbUserId]
    );
    log?.step('callback.db_page_saved', { page_id: p.page_id, name: p.name, ig_user_id: p.ig_user_id, page_access_token: mask(p.access_token) });
    if (p.ig_user_id) {
      const linked = await pool.query('UPDATE instagram_accounts SET ig_user_id = $2 WHERE user_id = $1 AND ig_user_id IS NULL AND page_id = $2', [userId, p.ig_user_id]);
      log?.step('callback.db_link_instagram', { ig_user_id: p.ig_user_id, instagramRowsUpdated: linked.rowCount });
    }
  }
}

/** Turns on webhooks for Pages just saved and reads their current status. A failure is logged and reported, but never undoes the connection. */
async function subscribePages(pages, log = null) {
  return Promise.all(pages.map(async (p) => {
    const [{ error, data }] = await Promise.all([
      subscribePageWebhooks(p),
      refreshPageIntegrity(pool, { page_id: p.page_id, page_access_token: p.access_token }).catch((err) => console.warn(`Page status ${p.page_id}: ${err.message}`)),
    ]);
    log?.step('callback.policy_webhook', { page_id: p.page_id, subscribed: !error, error: error || null, missing: data?.missing ?? [] });
    if (error) console.warn(`Webhooks not turned on for Page ${p.page_id}: ${error.message}`);
    return { page_id: p.page_id, subscribed: !error, error: error?.message ?? null, missing: data?.missing ?? [] };
  }));
}

export function createFacebookRouter(authenticateToken, jwtSecret) {
  const router = express.Router();

  router.get('/facebook/connect-url', authenticateToken, (req, res) => {
    const log = flowLogger('facebook', newFlowId('facebook'), req.user?.userId);
    const cfg = facebookConfig();
    log.step('connect_url.request', { ...requestInfo(req), userId: req.user?.userId });
    log.step('connect_url.config', {
      configured: isFacebookConfigured(), appId: cfg.appId || null, appSecret: mask(cfg.appSecret), envRedirectUri: cfg.redirectUri,
      configId: cfg.configId, mode: cfg.configId ? 'Login for Business (config_id; scopes come from the saved configuration)' : 'classic scope list',
      scopes: cfg.configId ? '(ignored, config_id used)' : cfg.scopes, scopesFromEnv: Boolean(process.env.FACEBOOK_SCOPES),
    });
    if (!isFacebookConfigured()) { log.step('connect_url.abort', { reason: 'FACEBOOK_APP_ID / FACEBOOK_APP_SECRET missing' }); return res.status(500).json({ error: 'Facebook is not set up on the server yet (FACEBOOK_APP_ID / FACEBOOK_APP_SECRET).' }); }
    const redirectUri = resolveRedirectUri(String(req.query.origin || ''), cfg.redirectUri, CALLBACK_PATH);
    log.step('connect_url.redirect_uri', { origin: req.query.origin || null, redirectUri, source: cfg.redirectUri ? 'FACEBOOK_REDIRECT_URI env' : 'browser origin', note: 'must match a Valid OAuth Redirect URI in the Meta app EXACTLY' });
    if (!redirectUri) { log.step('connect_url.abort', { reason: 'missing or invalid origin' }); return res.status(400).json({ error: 'Missing or invalid origin.' }); }
    const back = safeReturnPath(req.query.returnTo);
    const state = jwt.sign({ uid: req.user.userId, ru: redirectUri, back, purpose: 'facebook', fid: log.flowId }, jwtSecret, { expiresIn: '10m' });
    log.step('connect_url.state', { uid: req.user.userId, returnTo: req.query.returnTo || null, back, expiresIn: '10m' });
    const url = buildFacebookAuthUrl({ state, redirectUri });
    log.step('connect_url.sent', { authorizeUrl: url.replace(/state=[^&]+/, 'state=<jwt>'), next: 'browser goes to Facebook; waiting for /api/facebook/callback' });
    return res.json({ url, flowId: log.flowId });
  });

  router.get('/facebook/callback', async (req, res) => {
    // Read the flow id from the state (unverified peek, only for the log) so these lines join the connect-url ones.
    const peek = jwt.decode(String(req.query.state || '')) || {};
    const log = flowLogger('facebook', peek.fid || newFlowId('facebook'), peek.uid);
    log.step('callback.hit', { ...requestInfo(req), hasCode: Boolean(req.query.code), hasState: Boolean(req.query.state), statePeek: peek });
    let back = '/accounts';
    const finish = (params) => {
      const to = withParams(back, params);
      log.step(params.facebook === 'connected' ? 'callback.finish SUCCESS' : 'callback.finish FAILED', { redirectTo: to, ...params });
      return res.redirect(to);
    };
    try {
      let payload;
      try {
        payload = jwt.verify(String(req.query.state || ''), jwtSecret);
      } catch (err) {
        log.error('callback.state_verify', err, { hint: err.name === 'TokenExpiredError' ? 'more than 10 min between clicking Connect and coming back' : 'state missing/tampered, or JWT_SECRET differs between the server that made the URL and this one' });
        throw err;
      }
      if (payload.purpose !== 'facebook') { log.step('callback.state_bad_purpose', { purpose: payload.purpose }); throw new Error('bad state'); }
      back = `${new URL(payload.ru).origin}${safeReturnPath(payload.back)}`;
      log.step('callback.state_ok', { uid: payload.uid, redirectUri: payload.ru, back, issuedAt: new Date(payload.iat * 1000).toISOString(), expiresAt: new Date(payload.exp * 1000).toISOString() });
      if (req.query.error) {
        log.step('callback.facebook_returned_error', { error: req.query.error, error_code: req.query.error_code, error_reason: req.query.error_reason, error_description: req.query.error_description, hint: 'user cancelled, or the app/scopes/config_id are not allowed for this Facebook user' });
        return finish({ facebook: 'error', message: String(req.query.error_description || req.query.error) });
      }
      if (!isDbReady()) { log.step('callback.db_not_ready'); return finish({ facebook: 'error', message: 'Database is not connected.' }); }
      if (!req.query.code) log.step('callback.no_code', { hint: 'Facebook came back with neither code nor error' });

      const user = await exchangeFacebookCode(String(req.query.code || ''), payload.ru, log);
      await logFacebookTokenDiagnostics(user.access_token, log);
      const pages = await fetchManagedPages(user.access_token, log);
      if (!pages.length) log.step('callback.no_pages', { hint: 'me/accounts returned nothing: no Page was ticked in the dialog, the user is not a Page admin, or pages_show_list was not granted. Check diag.debug_token granular_scopes above.' });
      if (!pages.length) return finish({ facebook: 'error', message: 'This Facebook login does not manage any Page, or no Page was ticked when connecting.' });

      const me = await fbGet('me', user.access_token, { fields: 'id' });
      await savePages(payload.uid, pages, facebookConfig().scopes.join(','), { log, fbUserId: me.data?.id ? String(me.data.id) : null });
      await subscribePages(pages, log);
      return finish({ facebook: 'connected', name: pages.map((p) => p.name).join(', ') });
    } catch (err) {
      console.error('Facebook callback failed:', err.message);
      log.error('callback.failed', err);
      const expired = err.name === 'TokenExpiredError' || err.name === 'JsonWebTokenError' || err.message === 'bad state';
      return finish({ facebook: 'error', message: expired ? 'That Facebook sign-in link expired. Please click Connect Facebook again.' : err.message });
    }
  });

  router.get('/facebook-pages', authenticateToken, async (req, res) => {
    if (!isDbReady()) return res.status(503).json({ error: 'Database is not connected.' });
    try {
      const { rows } = await pool.query('SELECT id, page_id, name, picture_url, ig_user_id, created_at FROM facebook_pages WHERE user_id = $1 ORDER BY created_at DESC', [req.user.userId]);
      return res.json({ configured: isFacebookConfigured(), pages: rows });
    } catch (err) {
      console.error('Error loading Facebook pages:', err.message);
      return res.status(500).json({ error: 'Failed to load Facebook pages.' });
    }
  });

  // Adding Pages with a token pasted by hand (e.g. from Graph API Explorer), for when Facebook Login can't be used.
  router.post('/facebook-pages/token', authenticateToken, async (req, res) => {
    if (!isDbReady()) return res.status(503).json({ error: 'Database is not connected.' });
    try {
      const result = await pagesFromPastedToken(req.body?.token);
      await savePages(req.user.userId, result.pages, result.scopes ? result.scopes.join(',') : null, { keepMissing: true, fbUserId: result.fbUserId ?? null });
      const webhooks = await subscribePages(result.pages);
      return res.status(201).json({
        kind: result.kind,
        pages: result.pages.map((p) => ({ page_id: p.page_id, name: p.name, ig_user_id: p.ig_user_id })),
        expires_at: result.expiresAt,
        made_long_lived: result.exchanged,
        page_webhooks: webhooks,
        other_app: Boolean(result.appId && facebookConfig().appId && result.appId !== String(facebookConfig().appId)),
      });
    } catch (err) {
      if (err.status === 400) return res.status(400).json({ error: err.message });
      console.error('Saving a pasted Facebook token failed:', err.message);
      return res.status(502).json({ error: `Facebook could not be reached: ${err.message}` });
    }
  });

  // Turns on webhooks for a Page connected earlier, or again after Meta switched them off.
  router.post('/facebook-pages/:id/subscribe', authenticateToken, async (req, res) => {
    if (!isDbReady()) return res.status(503).json({ error: 'Database is not connected.' });
    if (!/^\d+$/.test(req.params.id)) return res.status(404).json({ error: 'Page not found.' });
    try {
      const { rows } = await pool.query('SELECT page_id, page_access_token AS access_token FROM facebook_pages WHERE id = $1 AND user_id = $2', [req.params.id, req.user.userId]);
      if (!rows[0]) return res.status(404).json({ error: 'Page not found.' });
      const result = await subscribePageWebhooks(rows[0]);
      if (result.error) return res.status(result.error.code === 409 ? 409 : 502).json({ error: result.error.message, error_details: result.error });
      return res.json({ success: true, ...result.data });
    } catch (err) {
      console.error('Subscribing a Facebook Page failed:', err.message);
      return res.status(500).json({ error: 'Failed to turn on webhooks for this Page.' });
    }
  });

  // The Live events tab: is the Page subscribed (asked live from Facebook), and the comment events that arrived.
  const ownPage = async (req) => (/^\d+$/.test(req.params.id)
    ? (await pool.query('SELECT id, page_id, page_access_token AS access_token FROM facebook_pages WHERE id = $1 AND user_id = $2', [req.params.id, req.user.userId])).rows[0]
    : null);

  router.get('/facebook-pages/:id/subscription', authenticateToken, async (req, res) => {
    if (!isDbReady()) return res.status(503).json({ error: 'Database is not connected.' });
    try {
      const page = await ownPage(req);
      if (!page) return res.status(404).json({ error: 'Page not found.' });
      const r = await subscribedFields(page);
      if (r.error) return res.status(502).json({ error: r.error.message, error_details: r.error });
      return res.json({ subscribed: r.data.includes('feed'), fields: r.data });
    } catch (err) {
      console.error('Reading a Page subscription failed:', err.message);
      return res.status(500).json({ error: 'Failed to check this Page.' });
    }
  });

  router.get('/facebook-pages/:id/events', authenticateToken, async (req, res) => {
    if (!isDbReady()) return res.status(503).json({ error: 'Database is not connected.' });
    try {
      const page = await ownPage(req);
      if (!page) return res.status(404).json({ error: 'Page not found.' });
      return res.json({ events: await listPageComments(pool, page.id) });
    } catch (err) {
      console.error('Loading Page events failed:', err.message);
      return res.status(500).json({ error: 'Failed to load the events.' });
    }
  });

  router.delete('/facebook-pages/:id', authenticateToken, async (req, res) => {
    if (!isDbReady()) return res.status(503).json({ error: 'Database is not connected.' });
    const result = await pool.query('DELETE FROM facebook_pages WHERE id = $1 AND user_id = $2', [req.params.id, req.user.userId]);
    if (!result.rowCount) return res.status(404).json({ error: 'Page not found.' });
    return res.status(204).end();
  });

  return router;
}
