import crypto from 'node:crypto';
import express from 'express';
import { afterEach, describe, expect, it } from 'vitest';
import { createWebhooksRouter } from '../routes/webhooks.js';

const SECRET = 'fb-secret';
const sign = (body, secret = SECRET) => `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
const BODY = JSON.stringify({ object: 'page', entry: [] });

let server;
let calls;

async function boot({ env = { FACEBOOK_APP_SECRET: SECRET, WEBHOOK_VERIFY_TOKEN: 'verify' }, ready = true, fail = false } = {}) {
  calls = [];
  const app = express();
  app.use(express.json({ verify: (req, _res, buf) => { req.rawBody = buf; } }));
  app.use('/api', createWebhooksRouter({
    env, isReady: () => ready,
    policyProcessor: async (payload) => { calls.push(payload); if (fail) throw new Error('db down'); return []; },
    healthProcessor: async () => [],
    commentProcessor: async () => [],
  }));
  server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  return `http://127.0.0.1:${server.address().port}/api/webhooks/facebook`;
}
const post = (url, signature) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(signature ? { 'X-Hub-Signature-256': signature } : {}) }, body: BODY });

describe('Facebook webhook route', () => {
  afterEach(() => server.close());

  it('completes the handshake only with the right token', async () => {
    const url = await boot();
    const ok = await fetch(`${url}?hub.mode=subscribe&hub.verify_token=verify&hub.challenge=42`);
    expect([ok.status, await ok.text()]).toEqual([200, '42']);
    expect((await fetch(`${url}?hub.mode=subscribe&hub.verify_token=no&hub.challenge=42`)).status).toBe(403);
  });

  it('processes only correctly signed deliveries', async () => {
    const url = await boot();
    expect((await post(url)).status).toBe(403);
    expect((await post(url, sign(BODY, 'wrong'))).status).toBe(403);
    expect(calls).toHaveLength(0);
    expect((await post(url, sign(BODY))).status).toBe(200);
    expect(calls).toHaveLength(1);
  });

  it('answers 500 when saving fails, so Meta retries', async () => {
    expect((await post(await boot({ fail: true }), sign(BODY))).status).toBe(500);
  });

  it('answers 503 without a database', async () => {
    expect((await post(await boot({ ready: false }), sign(BODY))).status).toBe(503);
    expect(calls).toHaveLength(0);
  });

  it('answers 503 without an app secret', async () => {
    expect((await post(await boot({ env: {} }), sign(BODY))).status).toBe(503);
    expect(calls).toHaveLength(0);
  });
});
