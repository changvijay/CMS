import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import http from 'node:http';
import express from 'express';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const calls = { createRule: [], createDraft: [], runManualSync: [], buildOverview: [] };

vi.mock('../db.js', async (importOriginal) => ({ ...(await importOriginal()), pool: { query: vi.fn() }, isDbReady: () => true }));
vi.mock('../services/publishAccounts.js', () => ({
  PLATFORMS: ['instagram', 'facebook', 'linkedin', 'youtube'],
  listAccounts: async (platform, userId) => (platform === 'instagram'
    ? [{ id: '3', name: `IG of ${userId}`, handle: 'me', type: 'Business', tokenMessage: null, access_token: 'SECRET' }]
    : []),
}));
vi.mock('../routes/insights.js', () => ({
  buildOverview: async (userId, opts) => {
    calls.buildOverview.push({ userId, ...opts });
    return { totals: { combined: { views: 10 } }, leaderboard: [], top_by_views: [], account_cards: [{ page_access_token: 'SECRET', name: 'x' }] };
  },
}));
vi.mock('../routes/history.js', () => ({
  loadPlatformHistory: async () => ({ daily: [] }),
  loadStoredMedia: async () => ({ media: [] }),
  nextManualSyncAt: async () => null,
  runManualSync: async (userId, opts) => { calls.runManualSync.push({ userId, ...opts }); return { status: 200, body: { results: [], errors: [] } }; },
}));
vi.mock('../routes/facebookInsights.js', () => ({ getFacebookPagesByUserId: async () => [], checkedRange: (q) => q }));
vi.mock('../utils/accounts.js', () => ({ accountsOf: async (platform) => (platform === 'instagram' ? [{ id: '3' }] : []) }));
vi.mock('../services/facebookInsights.js', () => ({ buildDailyReport: async () => ({}) }));
vi.mock('../jobs/snapshot.js', () => ({ lastNightlyRun: async () => null }));
vi.mock('../services/scripts/store.js', () => ({
  createFolder: async () => ({ folder: { id: '1' } }), createScript: async () => ({ script: { id: '1' } }), getScriptById: async () => null,
  listFolders: async () => ({ folders: [] }), listScripts: async () => ({ scripts: [] }), updateScript: async () => ({ status: 404, error: 'Script not found.' }),
}));
vi.mock('../routes/automation.js', () => ({
  listRules: async () => [],
  createRule: async (userId, input, opts) => { calls.createRule.push({ userId, input, opts }); return { rule: { id: '9', is_active: false } }; },
}));
vi.mock('../routes/publish.js', () => ({
  listPosts: async () => [],
  createDraft: async (userId, wizard) => { calls.createDraft.push({ userId, wizard }); return { id: '5', status: 'draft' }; },
}));

const { createMcpRouter } = await import('../mcp/index.js');
const { createRateLimiter } = await import('../utils/rateLimit.js');
const { createCallGuard } = await import('../mcp/callGuard.js');

const KEYS = {
  'cms_reader': { userId: 7, username: 'r', email: 'r@x', keyId: '1', canWrite: false },
  'cms_writer': { userId: 8, username: 'w', email: 'w@x', keyId: '2', canWrite: true },
};

let server;
let base;
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(createMcpRouter({
    authenticate: async (key) => KEYS[key] ?? null,
    guard: createCallGuard({ log: () => {} }),
    perKey: createRateLimiter({ limit: 1000, windowMs: 60000 }),
    dbReady: () => true,
  }));
  // A tiny limit on its own path to test 429.
  const tight = express();
  tight.use(express.json());
  tight.use(createMcpRouter({ authenticate: async (key) => KEYS[key] ?? null, perKey: createRateLimiter({ limit: 1, windowMs: 60000 }), dbReady: () => true, guard: createCallGuard({ log: () => {} }) }));
  app.use('/tight', tight);
  server = http.createServer(app).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(() => server.close());
beforeEach(() => { for (const k of Object.keys(calls)) calls[k].length = 0; });

async function connect(key, path = '/mcp') {
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}${path}`), { requestInit: { headers: { Authorization: `Bearer ${key}` } } }));
  return client;
}

const initBody = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
const post = (key, path = '/mcp') => fetch(`${base}${path}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(key ? { authorization: `Bearer ${key}` } : {}) },
  body: initBody,
});

describe('MCP server', () => {
  it('refuses a missing or unknown key', async () => {
    expect((await post(null)).status).toBe(401);
    expect((await post('cms_nope')).status).toBe(401);
  });

  it('limits requests per key', async () => {
    expect((await post('cms_reader', '/tight/mcp')).status).toBe(200);
    const second = await post('cms_reader', '/tight/mcp');
    expect(second.status).toBe(429);
    expect(second.headers.get('retry-after')).toBeTruthy();
  });

  it('gives a read-only key no write tools', async () => {
    const client = await connect('cms_reader');
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toContain('get_overview');
    expect(names).not.toContain('create_post_draft');
    expect(names).not.toContain('update_data');
    await client.close();
  });

  it('gives a read+write key the safe writes, and never a publish tool', async () => {
    const client = await connect('cms_writer');
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(['update_data', 'create_post_draft', 'create_script', 'create_auto_reply_rule']));
    expect(names.some((n) => /publish|schedule|delete/.test(n))).toBe(false);
    await client.close();
  });

  it('answers for the key\'s own user, from stored data only, and strips tokens', async () => {
    const client = await connect('cms_reader');
    const overview = await client.callTool({ name: 'get_overview', arguments: { days: 7 } });
    expect(calls.buildOverview[0]).toMatchObject({ userId: 7, live: false });
    expect(JSON.stringify(overview)).not.toContain('SECRET');
    const accounts = await client.callTool({ name: 'list_accounts', arguments: {} });
    expect(accounts.structuredContent.accounts.instagram[0]).toMatchObject({ id: '3', name: 'IG of 7', connection_ok: true });
    expect(JSON.stringify(accounts)).not.toContain('SECRET');
    await client.close();
  });

  it('saves auto-reply rules switched off and drafts without publishing', async () => {
    const client = await connect('cms_writer');
    await client.callTool({ name: 'create_auto_reply_rule', arguments: { account_id: '3', keywords: ['price'], reply_text: 'Hi!' } });
    expect(calls.createRule[0]).toMatchObject({ userId: 8, opts: { forceInactive: true } });
    const draft = await client.callTool({ name: 'create_post_draft', arguments: { title: 'T', description: 'D', hashtags: ['#a'] } });
    expect(calls.createDraft[0].userId).toBe(8);
    expect(calls.createDraft[0].wizard.shared).toMatchObject({ title: 'T', description: 'D', hashtags: ['a'], scheduleAt: '' });
    expect(draft.isError).toBeFalsy();
    await client.close();
  });

  it('reports a store error as a tool error', async () => {
    const client = await connect('cms_writer');
    const out = await client.callTool({ name: 'update_script', arguments: { script_id: '1', title: 'x' } });
    expect(out.isError).toBe(true);
    expect(out.content[0].text).toMatch(/^Script not found\. Do not retry/);
    expect(out.structuredContent).toMatchObject({ retryable: false });
    await client.close();
  });
});
