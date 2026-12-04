import express from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { authenticateApiKey, KEY_PREFIX } from '../services/apiKeys.js';
import { createRateLimiter } from '../utils/rateLimit.js';
import { createCallGuard } from './callGuard.js';
import { INSTRUCTIONS, registerTools } from './tools.js';

/**
 * The MCP server for AI agents, at /mcp (Streamable HTTP, stateless: every request stands alone, so any server
 * instance can answer it and nothing is kept between calls). Agents sign in with a personal API key:
 * "Authorization: Bearer cms_...", made on the Profile page. A website login token does not work here, and an API
 * key does not work anywhere else.
 *
 * Switches (environment): MCP_ENABLED=false turns /mcp off (503); MCP_READ_ONLY=true hides every write tool.
 */

export const MCP_PATH = '/mcp';
const VERSION = '1.1.0';

const rpcError = (res, status, message, headers = {}) => {
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  return res.status(status).json({ jsonrpc: '2.0', error: { code: -32000, message }, id: null });
};

/** `dbReady` comes from the app: this layer never imports the database. */
export function createMcpRouter({
  dbReady,
  authenticate = authenticateApiKey,
  // Generous for a person working with an agent, tight enough that a looping agent cannot run up the bill.
  perKey = createRateLimiter({ limit: 30, windowMs: 60 * 1000 }),
  perUser = createRateLimiter({ limit: 2000, windowMs: 24 * 60 * 60 * 1000 }),
  guard = createCallGuard(),
  env = process.env,
} = {}) {
  if (typeof dbReady !== 'function') throw new Error('createMcpRouter needs dbReady.');
  const router = express.Router();

  const signIn = async (req, res, next) => {
    if (env.MCP_ENABLED === 'false') return rpcError(res, 503, 'AI agent access is switched off for now.');
    if (!dbReady()) return rpcError(res, 503, 'Database is not connected. Do not retry right away.', { 'Retry-After': '60' });
    const header = req.headers.authorization || '';
    const key = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!key.startsWith(KEY_PREFIX)) {
      return rpcError(res, 401, 'This address only accepts a personal API key (cms_...). Make one on the Profile page and send it as "Authorization: Bearer <key>".',
        { 'WWW-Authenticate': 'Bearer realm="cms-mcp"' });
    }
    let user = null;
    try {
      user = await authenticate(key);
    } catch (err) {
      console.error('MCP key check failed:', err.message);
      return rpcError(res, 500, 'Could not check the API key. Do not retry right away.');
    }
    if (!user) {
      return rpcError(res, 401, 'This API key is not valid or was revoked. Make a new one on the Profile page. Do not retry with the same key.',
        { 'WWW-Authenticate': 'Bearer realm="cms-mcp", error="invalid_token"' });
    }
    for (const [limiter, id, what] of [[perKey, `k:${user.keyId}`, 'this key'], [perUser, `u:${user.userId}`, 'your account today']]) {
      const hit = limiter.hit(id);
      if (!hit.allowed) {
        return rpcError(res, 429, `Too many requests for ${what}. Do not retry before ${hit.retryAfterSeconds} seconds have passed.`, { 'Retry-After': String(hit.retryAfterSeconds) });
      }
    }
    req.user = { userId: user.userId, username: user.username, email: user.email };
    req.mcpUser = { ...user, canWrite: user.canWrite && env.MCP_READ_ONLY !== 'true' };
    next();
  };

  router.post(MCP_PATH, signIn, async (req, res) => {
    const server = new McpServer({ name: 'cms-analytics-studio', version: VERSION }, { instructions: INSTRUCTIONS });
    registerTools(server, req.mcpUser, guard);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      transport.close().catch(() => {});
      server.close().catch(() => {});
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      console.error('MCP request failed:', err);
      if (!res.headersSent) rpcError(res, 500, 'Internal server error. Do not retry right away.');
    }
  });

  // Stateless: no event stream to open and no session to end.
  const notAllowed = (req, res) => rpcError(res, 405, 'Method not allowed.', { Allow: 'POST' });
  router.get(MCP_PATH, notAllowed);
  router.delete(MCP_PATH, notAllowed);

  return router;
}
