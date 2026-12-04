import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const runs = { overview: 0, history: [] };

vi.mock('../db.js', async (importOriginal) => ({ ...(await importOriginal()), pool: { query: vi.fn() }, isDbReady: () => true }));
vi.mock('../services/publishAccounts.js', () => ({ PLATFORMS: ['instagram', 'facebook', 'linkedin', 'youtube'], listAccounts: async () => [] }));
vi.mock('../routes/insights.js', () => ({
  buildOverview: async () => { runs.overview += 1; return { leaderboard: [], top_by_views: [], big: Array.from({ length: 5000 }, (_, i) => ({ i, text: 'x'.repeat(50) })) }; },
}));
vi.mock('../routes/history.js', () => ({
  loadPlatformHistory: async (userId, platform, opts) => { runs.history.push(opts.accountId); return { platform, daily: [] }; },
  loadStoredMedia: async () => ({ media: [] }),
  nextManualSyncAt: async () => null,
  runManualSync: async () => ({ status: 200, body: { results: [], errors: [] } }),
}));
vi.mock('../routes/facebookInsights.js', () => ({ getFacebookPagesByUserId: async () => [{ id: '20', name: 'Mine' }], checkedRange: (q) => q }));
vi.mock('../utils/accounts.js', () => ({ accountsOf: async (platform, userId) => (userId === 7 ? [{ id: '3' }, { id: '4' }] : [{ id: '99' }]) }));
vi.mock('../services/facebookInsights.js', () => ({ buildDailyReport: async () => ({}) }));
vi.mock('../jobs/snapshot.js', () => ({ lastNightlyRun: async () => null }));
vi.mock('../services/scripts/store.js', () => ({
  createFolder: async () => ({ folder: { id: '1' } }), createScript: async () => ({ script: { id: '1' } }),
  getScriptById: async (userId, id) => (id === '1' ? { id: '1', title: 'Mine' } : null),
  listFolders: async () => ({ folders: [] }), listScripts: async () => ({ scripts: [] }), updateScript: async () => ({ script: { id: '1' } }),
}));
vi.mock('../routes/automation.js', () => ({
  listRules: async () => [{ id: '1', user_id: '8', name: 'not yours' }],
  createRule: async () => ({ rule: { id: '9' } }),
}));
vi.mock('../routes/publish.js', () => ({ listPosts: async () => [], createDraft: async () => ({ id: '5' }) }));

const { createMcpRouter } = await import('../mcp/index.js');
const { createCallGuard, shrinkToFit, stableStringify } = await import('../mcp/callGuard.js');
const { ALLOWED_TOOLS } = await import('../mcp/tools.js');

const KEYS = {
  cms_reader: { userId: 7, keyId: '1', canWrite: false },
  cms_writer: { userId: 7, keyId: '2', canWrite: true },
};

let server;
let base;
const mount = (app, prefix, opts = {}) => {
  const sub = express();
  sub.use(express.json());
  sub.use(createMcpRouter({ dbReady: () => true, authenticate: async (k) => KEYS[k] ?? null, guard: createCallGuard({ log: () => {} }), ...opts }));
  app.use(prefix, sub);
};

beforeAll(async () => {
  const app = express();
  mount(app, '/a');
  mount(app, '/off', { env: { MCP_ENABLED: 'false' } });
  mount(app, '/ro', { env: { MCP_READ_ONLY: 'true' } });
  server = http.createServer(app).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(() => server.close());

async function connect(key, prefix = '/a') {
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}${prefix}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${key}` } } }));
  return client;
}

describe('own data only', () => {
  it('refuses another user\'s account id instead of falling back', async () => {
    const c = await connect('cms_reader');
    const out = await c.callTool({ name: 'get_platform_history', arguments: { platform: 'instagram', account_id: '99' } });
    expect(out.isError).toBe(true);
    expect(out.content[0].text).toMatch(/not yours/);
    expect(runs.history).not.toContain('99');
    const mine = await c.callTool({ name: 'get_platform_history', arguments: { platform: 'instagram', account_id: '4' } });
    expect(mine.isError).toBeFalsy();
    expect(runs.history).toContain('4');
    await c.close();
  });

  it('refuses another user\'s script and Facebook Page', async () => {
    const c = await connect('cms_reader');
    expect((await c.callTool({ name: 'get_script', arguments: { script_id: '2' } })).isError).toBe(true);
    expect((await c.callTool({ name: 'get_facebook_insights', arguments: { account_id: '21' } })).isError).toBe(true);
    await c.close();
  });

  it('blocks a result that names another user', async () => {
    const c = await connect('cms_reader');
    const out = await c.callTool({ name: 'list_auto_reply_rules', arguments: {} });
    expect(out.isError).toBe(true);
    expect(JSON.stringify(out)).not.toContain('not yours');
    await c.close();
  });

  it('refuses extra arguments such as user_id or sql', async () => {
    const c = await connect('cms_reader');
    for (const extra of [{ user_id: '8' }, { sql: 'SELECT 1' }]) {
      const out = await c.callTool({ name: 'get_overview', arguments: { days: 7, ...extra } }).catch((e) => ({ isError: true, content: [{ text: String(e) }] }));
      expect(out.isError).toBe(true);
    }
    await c.close();
  });
});

describe('only the MCP tools, no database', () => {
  it('registers exactly the allow-listed tools', async () => {
    const c = await connect('cms_writer');
    expect((await c.listTools()).tools.map((t) => t.name).sort()).toEqual([...ALLOWED_TOOLS].sort());
    await c.close();
  });

  it('no file of the MCP layer imports the database', () => {
    const dir = path.join(here, '../mcp');
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.js'))) {
      const src = fs.readFileSync(path.join(dir, file), 'utf8');
      expect(src, file).not.toMatch(/from ['"](\.\.\/)+db\.js['"]|from ['"]pg['"]|\bpool\b/);
    }
  });

  it('accepts only API keys at /mcp (a login token is refused)', async () => {
    const res = await fetch(`${base}/a/mcp`, { method: 'POST', headers: { authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.e30.x', 'content-type': 'application/json' }, body: '{}' });
    expect(res.status).toBe(401);
  });

  it('can be switched off or made read-only', async () => {
    const off = await fetch(`${base}/off/mcp`, { method: 'POST', headers: { authorization: 'Bearer cms_reader', 'content-type': 'application/json' }, body: '{}' });
    expect(off.status).toBe(503);
    const c = await connect('cms_writer', '/ro');
    const names = (await c.listTools()).tools.map((t) => t.name);
    expect(names).not.toContain('create_script');
    await c.close();
  });
});

describe('call guard', () => {
  const quiet = (o = {}) => createCallGuard({ log: () => {}, ...o });
  const okResult = (v) => ({ content: [{ type: 'text', text: 'ok' }], structuredContent: { v } });
  const errResult = { content: [{ type: 'text', text: 'boom' }], structuredContent: { error: 'boom' }, isError: true };
  const call = (args = {}, extra = {}) => ({ userId: 7, keyId: 'k', tool: 't', args, ...extra });

  it('answers an identical read from the last result', async () => {
    const g = quiet();
    const fn = vi.fn(async () => okResult(1));
    await g.run(call({ a: 1, b: 2 }), fn);
    await g.run(call({ b: 2, a: 1 }), fn);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('refuses the 6th identical call within 5 minutes', async () => {
    const g = quiet({ cacheMs: 0 });
    const fn = vi.fn(async () => okResult(1));
    for (let i = 0; i < 5; i++) expect((await g.run(call(), fn)).isError).toBeFalsy();
    const sixth = await g.run(call(), fn);
    expect(sixth.isError).toBe(true);
    expect(sixth.content[0].text).toMatch(/several times/);
    expect(fn).toHaveBeenCalledTimes(5);
  });

  it('does not run a call again right after it failed, and says not to retry', async () => {
    const g = quiet();
    const fn = vi.fn(async () => errResult);
    await g.run(call(), fn);
    const again = await g.run(call(), fn);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(again.structuredContent).toMatchObject({ retryable: false });
    expect(again.content[0].text).toMatch(/Do not retry/);
  });

  it('runs at most 2 calls at once per key', async () => {
    const g = quiet();
    let release;
    const gate = new Promise((r) => { release = r; });
    const slow = () => gate.then(() => okResult(1));
    const a = g.run(call({ n: 1 }), slow);
    const b = g.run(call({ n: 2 }), slow);
    const c = await g.run(call({ n: 3 }), slow);
    expect(c.isError).toBe(true);
    expect(c.content[0].text).toMatch(/still running/);
    release();
    await Promise.all([a, b]);
  });

  it('caps writes at 20 an hour per user', async () => {
    const g = quiet();
    for (let i = 0; i < 20; i++) expect((await g.run(call({ i }, { write: true }), async () => okResult(i))).isError).toBeFalsy();
    expect((await g.run(call({ i: 21 }, { write: true }), async () => okResult(21))).content[0].text).toMatch(/changes an hour/);
  });

  it('stops a call that takes too long', async () => {
    const g = quiet();
    const out = await g.run(call({}, { timeoutMs: 20 }), () => new Promise((r) => setTimeout(() => r(okResult(1)), 500)));
    expect(out.isError).toBe(true);
    expect(out.content[0].text).toMatch(/longer than/);
  });

  it('cuts down a result that is too large', () => {
    const { data, truncated } = shrinkToFit({ rows: Array.from({ length: 10000 }, (_, i) => ({ i })) }, 10 * 1024);
    expect(truncated).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(data))).toBeLessThanOrEqual(10 * 1024);
    expect(data.note).toMatch(/shortened/);
  });

  it('logs tool and argument names, never values', async () => {
    const lines = [];
    const g = createCallGuard({ log: (l) => lines.push(l) });
    await g.run(call({ q: 'secret plans' }), async () => okResult(1));
    expect(lines[0]).toMatchObject({ event: 'mcp_call', tool: 't', args: ['q'], outcome: 'ok' });
    expect(JSON.stringify(lines)).not.toContain('secret plans');
  });

  it('treats argument order as the same call', () => {
    expect(stableStringify({ a: 1, b: [1, { c: 2, d: 3 }] })).toBe(stableStringify({ b: [1, { d: 3, c: 2 }], a: 1 }));
  });
});

describe('clients that leave out arguments', () => {
  it('still runs a tool with no inputs', async () => {
    const headers = { authorization: 'Bearer cms_reader', 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
    const res = await fetch(`${base}/a/mcp`, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'get_sync_status' } }) });
    const body = await res.json();
    expect(body.result?.isError).toBeFalsy();
    expect(body.result?.structuredContent).toMatchObject({ update_data_available_at: 'now' });
  });
});

describe('big overview result through the server', () => {
  it('is shortened with a note', async () => {
    const c = await connect('cms_writer');
    const out = await c.callTool({ name: 'get_overview', arguments: { days: 30 } });
    expect(out.structuredContent.truncated).toBe(true);
    await c.close();
  });
});
