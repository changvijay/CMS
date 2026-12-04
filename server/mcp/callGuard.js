import { createRateLimiter } from '../utils/rateLimit.js';

/**
 * Guardrails around every MCP tool call, kept in memory (per server instance, no database cost):
 *  - an identical read within a minute is answered from the last result instead of running again,
 *  - the same call repeated too often is refused (an agent stuck in a loop),
 *  - a call that just failed is refused for a while instead of being retried,
 *  - at most a couple of calls run at once per key, and writes are capped per hour,
 *  - each call has a time limit, and oversized results are cut down,
 *  - every call is written to the log (tool and argument names only, never values or content).
 */

export const NO_RETRY = 'Do not retry this call. Tell the user what happened.';

const DEFAULTS = {
  cacheMs: 60 * 1000,
  repeatWindowMs: 5 * 60 * 1000,
  maxRepeats: 5,
  errorMemoryMs: 5 * 60 * 1000,
  maxInFlightPerKey: 2,
  writesPerHour: 20,
  timeoutMs: 20 * 1000,
  maxResultBytes: 100 * 1024,
  maxEntries: 5000,
};

/** JSON with sorted keys, so { a, b } and { b, a } are the same call. */
export function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().filter((k) => value[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/** A tool error the agent must not retry. */
export function toolError(message) {
  return {
    content: [{ type: 'text', text: `${message} ${NO_RETRY}` }],
    structuredContent: { error: message, retryable: false },
    isError: true,
  };
}

/** Halves the longest list in `data` until its JSON fits in `maxBytes`. Marks the result as shortened. */
export function shrinkToFit(data, maxBytes) {
  let size = Buffer.byteLength(JSON.stringify(data));
  if (size <= maxBytes) return { data, truncated: false };
  const copy = JSON.parse(JSON.stringify(data));
  const longestArray = (node, best = { arr: null, len: 1 }) => {
    if (Array.isArray(node)) {
      if (node.length > best.len) { best.arr = node; best.len = node.length; }
      node.forEach((n) => longestArray(n, best));
    } else if (node && typeof node === 'object') {
      Object.values(node).forEach((n) => longestArray(n, best));
    }
    return best;
  };
  while (size > maxBytes) {
    const { arr } = longestArray(copy);
    if (!arr) break;
    arr.length = Math.ceil(arr.length / 2);
    size = Buffer.byteLength(JSON.stringify(copy));
  }
  if (size > maxBytes) return { data: { truncated: true, note: 'The result was too large. Ask for a shorter period or fewer items.' }, truncated: true };
  return { data: { ...copy, truncated: true, note: 'Some lists were shortened to keep the answer small. Ask for a shorter period or fewer items for the rest.' }, truncated: true };
}

/** A Map with a size cap: the oldest entries go first. */
const capped = (max) => {
  const map = new Map();
  return {
    get: (k) => map.get(k),
    set(k, v) {
      map.delete(k);
      map.set(k, v);
      while (map.size > max) map.delete(map.keys().next().value);
    },
    delete: (k) => map.delete(k),
  };
};

export function createCallGuard(options = {}) {
  const o = { ...DEFAULTS, ...options };
  const now = o.now ?? (() => Date.now());
  const log = o.log ?? ((entry) => console.log(JSON.stringify(entry)));
  const cache = capped(o.maxEntries); // call key -> { at, result }
  const failures = capped(o.maxEntries); // call key -> time of the failure
  const repeats = capped(o.maxEntries); // call key -> [times]
  const inFlight = new Map(); // api key id -> running calls
  const writes = createRateLimiter({ limit: o.writesPerHour, windowMs: 60 * 60 * 1000, now });

  /**
   * Runs one tool call under the guardrails.
   * `call` is { userId, keyId, tool, args, write, timeoutMs }; `fn` returns an MCP tool result.
   */
  async function run(call, fn) {
    const t0 = now();
    const key = `${call.userId}\u0000${call.tool}\u0000${stableStringify(call.args ?? {})}`;
    const record = (outcome, extra = {}) => log({
      event: 'mcp_call', user: call.userId, key: call.keyId, tool: call.tool, args: Object.keys(call.args ?? {}),
      outcome, ms: now() - t0, ...extra,
    });

    // A call that just failed is not run again: retrying rarely helps and costs every time.
    const failedAt = failures.get(key);
    if (failedAt !== undefined && t0 - failedAt < o.errorMemoryMs) {
      record('refused_recent_failure');
      return toolError('This exact call failed a moment ago.');
    }

    // The same call over and over is a loop, whether or not the answer is cached.
    const times = (repeats.get(key) ?? []).filter((t) => t0 - t < o.repeatWindowMs);
    times.push(t0);
    repeats.set(key, times);
    if (times.length > o.maxRepeats) {
      record('refused_repeated');
      return toolError('This exact call was already made several times in the last few minutes. Use the earlier result instead of calling again.');
    }

    if (!call.write) {
      const hit = cache.get(key);
      if (hit && t0 - hit.at < o.cacheMs) {
        record('cached');
        return hit.result;
      }
    } else if (!writes.hit(String(call.userId)).allowed) {
      record('refused_write_limit');
      return toolError(`The limit of ${o.writesPerHour} changes an hour through AI agents was reached.`);
    }

    const running = inFlight.get(call.keyId) ?? 0;
    if (running >= o.maxInFlightPerKey) {
      record('refused_busy');
      return toolError('Another call with this key is still running. Wait for it to finish before calling again.');
    }
    inFlight.set(call.keyId, running + 1);

    let timer;
    try {
      const limit = call.timeoutMs ?? o.timeoutMs;
      const timeout = new Promise((resolve) => {
        timer = setTimeout(() => resolve(toolError(`This took longer than ${Math.round(limit / 1000)} seconds and was stopped.`)), limit);
      });
      let result = await Promise.race([fn(), timeout]);

      if (result?.structuredContent && !result.isError) {
        const { data, truncated } = shrinkToFit(result.structuredContent, o.maxResultBytes);
        if (truncated) result = { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data };
      }
      if (result?.isError) {
        failures.set(key, now());
        record('error', { error: String(result.structuredContent?.error ?? result.content?.[0]?.text ?? '').slice(0, 200) });
      } else {
        if (!call.write) cache.set(key, { at: now(), result });
        record('ok');
      }
      return result;
    } finally {
      clearTimeout(timer);
      const left = (inFlight.get(call.keyId) ?? 1) - 1;
      if (left > 0) inFlight.set(call.keyId, left);
      else inFlight.delete(call.keyId);
    }
  }

  return { run };
}
