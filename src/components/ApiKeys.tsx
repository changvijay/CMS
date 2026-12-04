import { useState, type FormEvent } from 'react';
import { createApiKey, listApiKeys, revokeApiKey, type ApiKey } from '../services/api';
import { Panel } from './workspace/ui';
import { invalidateLiveCache, useLive } from './workspace/useLive';

const KEYS = 'api-keys';
const clean = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback).replace(/^(Error|API keys error) \d+: /, '');

/** The MCP address agents connect to: this site's own origin. */
const mcpUrl = () => `${window.location.origin}/mcp`;

function when(iso: string | null): string {
  if (!iso) return 'Never used';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '–' : `Last used ${d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}`;
}

function CopyBox({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* clipboard blocked: the text can still be selected */ }
  };
  return (
    <div className="apikey-copy">
      <span className="apikey-copy-label">{label}</span>
      <pre><code>{text}</code></pre>
      <button type="button" className="btn btn-secondary" onClick={copy} aria-live="polite">{copied ? 'Copied' : 'Copy'}</button>
    </div>
  );
}

/** The key just made: shown once, with setup for the common agents. */
function NewKey({ value, onDone }: { value: string; onDone: () => void }) {
  const url = mcpUrl();
  const json = JSON.stringify({ mcpServers: { cms: { type: 'http', url, headers: { Authorization: `Bearer ${value}` } } } }, null, 2);
  return (
    <div className="apikey-new" role="status">
      <p><strong>Copy this key now.</strong> It is shown only once; if you lose it, revoke it and make a new one.</p>
      <CopyBox label="API key" text={value} />
      <CopyBox label="Claude Code" text={`claude mcp add --transport http cms ${url} --header "Authorization: Bearer ${value}"`} />
      <CopyBox label="Cursor and other MCP apps (JSON config)" text={json} />
      <button type="button" className="btn btn-primary" onClick={onDone}>Done</button>
    </div>
  );
}

/** Profile page: personal API keys that let an AI agent read the studio (and, if allowed, save drafts) through MCP. */
export default function ApiKeys({ token }: { token: string }) {
  const keys = useLive(() => listApiKeys(token), KEYS);
  const [name, setName] = useState('');
  const [canWrite, setCanWrite] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);

  async function create(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const out = await createApiKey(token, name.trim(), canWrite);
      setFresh(out.key);
      setName('');
      setCanWrite(false);
      invalidateLiveCache(KEYS);
    } catch (err) {
      setError(clean(err, 'Could not create the key.'));
    } finally {
      setBusy(false);
    }
  }

  async function revoke(k: ApiKey) {
    setError(null);
    try {
      await revokeApiKey(token, k.id);
      invalidateLiveCache(KEYS);
    } catch (err) {
      setError(clean(err, 'Could not revoke the key.'));
    }
  }

  return (
    <Panel title="AI agents (MCP)" sub="Let an AI agent such as Claude or Cursor read your analytics, posts and scripts. Each key works until you revoke it.">
      {error && <div className="error-banner" role="alert"><span>{error}</span></div>}
      {fresh ? (
        <NewKey value={fresh} onDone={() => setFresh(null)} />
      ) : (
        <form className="account-form" onSubmit={create}>
          <label><span>Key name</span>
            <input required maxLength={60} placeholder="Claude Code on my laptop" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="apikey-write">
            <span>Permission</span>
            <span className="apikey-check">
              <input type="checkbox" checked={canWrite} onChange={(e) => setCanWrite(e.target.checked)} />
              Allow changes: drafts, scripts, auto-reply rules (saved switched off) and Update data
            </span>
            <small>Agents can never publish, schedule or delete.</small>
          </label>
          <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create key'}</button>
        </form>
      )}

      {keys.data && keys.data.length > 0 && (
        <ul className="apikey-list">
          {keys.data.map((k) => (
            <li key={k.id}>
              <div>
                <b>{k.name}</b>
                <span className="apikey-meta"><code>{k.key_prefix}…</code> · {k.can_write ? 'Read and changes' : 'Read only'} · {when(k.last_used_at)}</span>
              </div>
              <button type="button" className="btn btn-secondary btn-danger" onClick={() => revoke(k)} aria-label={`Revoke ${k.name}`}>Revoke</button>
            </li>
          ))}
        </ul>
      )}
      {keys.data && keys.data.length === 0 && !fresh && <p className="trends-empty-inline">No keys yet. The agent connects to <code>{mcpUrl()}</code>.</p>}
    </Panel>
  );
}
