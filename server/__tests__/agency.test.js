import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { afterEach, describe, expect, it } from 'vitest';
import { createAgencyRouter, readAgencyInput, readMemberInput } from '../routes/agency.js';
import { agencyFromToken, signInAgency } from '../services/agencies.js';
import { plainFlags, plainHistory, summarize } from '../services/agencyView.js';
import { instagramHealth, pageHealth } from '../services/accountHealth.js';

const SECRET = 'test';
const now = Date.now();
const row = () => ({ id: '7', name: 'Acme', email: 'a@acme.test', password_hash: bcrypt.hashSync('password1', 4), is_active: true });
const poolWith = (agency) => ({
  query: async (sql, [key] = []) => {
    if (sql.startsWith('UPDATE')) return { rows: [] };
    const match = sql.includes('email = $1') ? key === agency.email : String(key) === agency.id && agency.is_active;
    return { rows: match ? [agency] : [] };
  },
});

describe('agency sign-in', () => {
  it('signs in, and ends when the password changes or the login is turned off', async () => {
    const agency = row();
    const pool = poolWith(agency);
    const { token } = await signInAgency(pool, SECRET, agency.email, 'password1');
    expect(await agencyFromToken(pool, SECRET, token)).toEqual({ id: '7', name: 'Acme', email: agency.email, role: 'admin', person: 'Acme' });
    agency.is_active = false;
    expect(await agencyFromToken(pool, SECRET, token)).toBeNull();
    agency.is_active = true;
    agency.password_hash = bcrypt.hashSync('password2', 4);
    expect(await agencyFromToken(pool, SECRET, token)).toBeNull();
  });
  it('says the same for a wrong email and a wrong password', async () => {
    const pool = poolWith(row());
    expect(await signInAgency(pool, SECRET, 'x@x.test', 'password1')).toEqual(await signInAgency(pool, SECRET, 'a@acme.test', 'nope'));
    const off = poolWith({ ...row(), is_active: false });
    expect((await signInAgency(off, SECRET, 'a@acme.test', 'password1')).status).toBe(403);
    expect((await signInAgency(off, SECRET, 'a@acme.test', 'nope')).status).toBe(401);
  });
  it('refuses CMS tokens and tokens signed with another secret', async () => {
    const pool = poolWith(row());
    expect(await agencyFromToken(pool, SECRET, jwt.sign({ userId: 1 }, SECRET))).toBeNull();
    expect(await agencyFromToken(pool, SECRET, jwt.sign({ purpose: 'agency', agencyId: '7' }, SECRET))).toBeNull();
    expect(await agencyFromToken(pool, SECRET, jwt.sign({ purpose: 'agency', agencyId: '7' }, 'other'))).toBeNull();
  });
});

describe('agency employees', () => {
  const member = () => ({ id: '4', agency_id: '7', agency: 'Acme', email: 'w@acme.test', full_name: 'Wim', role: 'writer', producer_id: '3', password_hash: bcrypt.hashSync('password1', 4), is_active: true });
  const poolFor = (m) => ({ query: async (sql, [key, agencyId] = []) => ({ rows: sql.includes('FROM agency_members') && (sql.includes('m.email = $1') ? key === m.email : String(key) === m.id && String(agencyId) === m.agency_id) ? [m] : [] }) });
  it('sign in as themselves, until they are turned off, moved role or get a new password', async () => {
    const m = member();
    const pool = poolFor(m);
    const { token, agency } = await signInAgency(pool, SECRET, m.email, 'password1');
    expect(agency).toEqual({ name: 'Acme', email: m.email, role: 'writer', person: 'Wim' });
    expect(await agencyFromToken(pool, SECRET, token)).toEqual({ id: '7', name: 'Acme', email: m.email, role: 'writer', person: 'Wim', memberId: '4', producerId: '3' });
    m.role = 'cameraman';
    expect((await agencyFromToken(pool, SECRET, token)).role).toBe('cameraman');
    m.is_active = false;
    expect(await agencyFromToken(pool, SECRET, token)).toBeNull();
    expect((await signInAgency(pool, SECRET, m.email, 'password1')).status).toBe(403);
    m.is_active = true;
    m.password_hash = bcrypt.hashSync('password2', 4);
    expect(await agencyFromToken(pool, SECRET, token)).toBeNull();
  });
  it('have their fields checked', () => {
    const base = { full_name: ' Wim ', email: 'W@acme.test', password: 'password1', role: 'writer' };
    expect(readMemberInput(base, true)).toEqual({ values: { full_name: 'Wim', email: 'w@acme.test', password: 'password1', role: 'writer' } });
    expect(readMemberInput({ joining_date: '', producer_id: '', phone: '+91 98765 43210' }, false)).toEqual({ values: { joining_date: null, producer_id: null, phone: '+91 98765 43210' } });
    for (const wrong of [{ role: 'admin' }, { full_name: ' ' }, { password: 'short' }, { producer_id: '1 OR 1' }, { joining_date: 'soon' }, { phone: 'call me' }, { employment_type: 'x' }]) expect(readMemberInput({ ...base, ...wrong }, true).error).toBeTruthy();
    expect(readMemberInput({}, false).error).toBeTruthy();
  });
});

describe('agency routes', () => {
  let server;
  afterEach(() => server?.close());
  const start = async (agencies) => {
    const app = express();
    app.use(express.json());
    app.use('/api', createAgencyRouter({
      jwtSecret: SECRET, pool: {}, isReady: () => true, agencies,
      authenticateToken: (req, res, next) => (req.headers.authorization === 'Bearer cms-1' || req.headers.authorization === 'Bearer cms-3' ? next() : res.status(401).json({})),
      requireOwner: (req, res, next) => (req.headers.authorization === 'Bearer cms-1' ? next() : res.status(404).json({ error: 'Not found.' })),
    }));
    server = app.listen(0);
    await new Promise((r) => { server.once('listening', r); });
    return (method, path, token, body) => fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
      method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body),
    });
  };
  it('keeps agency management for the owner', async () => {
    const calls = [];
    const call = await start({ listAgencies: async () => [], listMappableUsers: async () => [], setAgencyUsers: async (_p, id, ids) => { calls.push([id, ids]); return { id }; }, deleteAgency: async () => false });
    for (const [m, p] of [['GET', ''], ['POST', ''], ['PATCH', '/1'], ['DELETE', '/1'], ['PUT', '/1/users']]) {
      expect((await call(m, `/admin/agencies${p}`, 'cms-3', m === 'GET' ? undefined : {})).status).toBe(404);
      expect((await call(m, `/admin/agencies${p}`, 'agency-token', m === 'GET' ? undefined : {})).status).toBe(401);
    }
    expect((await call('GET', '/admin/agencies', 'cms-1')).status).toBe(200);
    expect((await call('PUT', '/admin/agencies/1/users', 'cms-1', { user_ids: ['1', 1, '3'] })).status).toBe(200);
    expect(calls).toEqual([['1', ['1', '3']]]);
    expect((await call('PUT', '/admin/agencies/1/users', 'cms-1', { user_ids: 'all' })).status).toBe(400);
    expect((await call('DELETE', '/admin/agencies/9', 'cms-1')).status).toBe(404);
  });
  it('needs an agency sign-in, hides unshared accounts and slows down guessing', async () => {
    const call = await start({
      agencyFromToken: async (_p, _s, t) => (t === 'good' ? { id: '7', name: 'A', email: 'a@a.test', role: 'admin' } : null),
      loadAgencyAccount: async () => null, signInAgency: async () => ({ error: 'Wrong email or password.', status: 401 }),
    });
    expect((await call('GET', '/agency/accounts', 'cms-1')).status).toBe(401);
    expect((await call('GET', '/agency/accounts/facebook/1', 'good')).status).toBe(404);
    expect((await call('GET', '/agency/accounts/users/1', 'good')).status).toBe(404);
    const statuses = [];
    for (let i = 0; i < 11; i += 1) statuses.push((await call('POST', '/agency/login', null, { email: 'a@a.test', password: 'x' })).status);
    expect(statuses).toEqual([...Array(10).fill(401), 429]);
  });
  it('checks an account only for the agency it is shared with', async () => {
    const calls = [];
    const call = await start({
      agencyFromToken: async (_p, _s, t) => (t === 'good' ? { id: '7', role: 'admin' } : null),
      checkAgencyAccount: async (_p, ...args) => { calls.push(args); return args[2] === '1' ? { account: {}, fresh: true } : null; },
    });
    expect((await call('POST', '/agency/accounts/instagram/1/check', 'cms-1', {})).status).toBe(401);
    expect((await call('POST', '/agency/accounts/instagram/1/check', 'good', {})).status).toBe(200);
    expect((await call('POST', '/agency/accounts/instagram/2/check', 'good', {})).status).toBe(404);
    expect(calls).toEqual([['7', 'instagram', '1'], ['7', 'instagram', '2']]);
  });
  it('lets an agency unmap its own account, and only the owner map it again', async () => {
    const calls = [];
    const call = await start({
      agencyFromToken: async (_p, _s, t) => (t === 'good' ? { id: '7', role: 'admin' } : null),
      unmapAgencyAccount: async (_p, ...args) => { calls.push(args); return args[2] === '1'; },
      remapAccount: async (_p, id, unmapped) => (unmapped === '5' ? { id } : null),
    });
    expect((await call('POST', '/agency/accounts/instagram/1/unmap', 'cms-1', {})).status).toBe(401);
    expect((await call('POST', '/agency/accounts/instagram/1/unmap', 'good', {})).status).toBe(200);
    expect((await call('POST', '/agency/accounts/instagram/2/unmap', 'good', {})).status).toBe(404);
    expect(calls).toEqual([['7', 'instagram', '1'], ['7', 'instagram', '2']]);
    expect((await call('POST', '/admin/agencies/7/unmapped/5/restore', 'good', {})).status).toBe(401);
    expect((await call('POST', '/admin/agencies/7/unmapped/5/restore', 'cms-3', {})).status).toBe(404);
    expect((await call('POST', '/admin/agencies/7/unmapped/5/restore', 'cms-1', {})).status).toBe(200);
    expect((await call('POST', '/admin/agencies/7/unmapped/6/restore', 'cms-1', {})).status).toBe(404);
  });
  it('checks the form', () => {
    expect(readAgencyInput({ name: ' Acme ', email: 'A@Acme.test', password: 'password1' }, true)).toEqual({ values: { name: 'Acme', email: 'a@acme.test', password: 'password1' } });
    for (const bad of [{ name: '' }, { email: 'x' }, { password: 'short' }, { is_active: 'no' }, {}]) expect(readAgencyInput(bad, false).error).toBeTruthy();
    expect(readAgencyInput({ name: 'A' }, true).error).toBeTruthy();
  });
});

describe('plain words', () => {
  const ok = { status: 'ok' };
  const event = (source, event_type, extra = {}) => ({ id: 1, source, event_type, status: 'open', event_time: new Date(now - 1000), details: {}, ...extra });

  it('explains a restricted Page without Meta codes', () => {
    const health = pageHealth({ integrity: { status: 'restricted', violations: [{ type: 'HATE_SPEECH', description: 'd', url: 'javascript:alert(1)' }], restrictions: [{ feature: 'page_messaging_api', description: 'For 1 day' }] }, policy: ok, events: [], now });
    const items = plainFlags('facebook', health, {}, null);
    expect(items[0]).toMatchObject({ status: 'attention', problems: [{ title: 'The Page can’t send messages from connected apps', meta_says: 'For 1 day' }] });
    expect(items[1].problems).toHaveLength(1);
    expect(items[1].problems[0]).toMatchObject({ title: 'Facebook says the Page broke a rule: Hate speech', rule_link: null });
    expect(JSON.stringify(items)).not.toMatch(/page_messaging|HATE_SPEECH|javascript/);
    expect(items.map((i) => i.id)).toEqual(['features', 'removed_content', 'recommendations']);
    expect(items[2].status).toBe('not_applicable');
    expect(summarize(items, null)).toEqual({ status: 'attention', summary: 'The Page can’t send messages from connected apps, and 1 more' });
  });
  it('tells "nothing noticed" from "couldn’t check"', () => {
    const health = instagramHealth({ events: [], now });
    expect(summarize(plainFlags('instagram', health, { new_people: 5 }, null), null).status).toBe('clear');
    const flags = plainFlags('instagram', health, { new_people: 5 }, 'why');
    expect(flags.map((f) => [f.status, f.text])).toEqual(Array(3).fill(['unchecked', 'why']));
    expect(summarize(flags, 'why')).toEqual({ status: 'unchecked', summary: 'why' });
  });
  it('names a missing post without a dead link', () => {
    const health = instagramHealth({ events: [event('missing_media', 'post_missing', { permalink: 'https://ig/p/1', details: { title: 'My reel' } })], now });
    expect(plainFlags('instagram', health, {}, null)[1].problems[0]).toMatchObject({ post: 'My reel', link: null });
  });
  it('drops Messenger warnings after 30 days but keeps blocks', () => {
    const since = new Date(now - 40 * 86400000);
    const status = (s) => pageHealth({ integrity: { status: 'ok' }, policy: { status: s, reason: null, since }, events: [], now }).items.content_and_messages.status;
    expect([status('warning'), status('blocked')]).toEqual(['ok', 'issue']);
  });
  it('lists history newest first with a state', () => {
    const list = plainHistory([
      event('missing_media', 'post_missing', { id: 1, status: 'resolved', event_time: new Date(now - 5000), resolved_at: new Date(now), details: { title: 'My reel' } }),
      event('facebook_feed', 'content_removed', { id: 2 }),
      event('page_integrity', 'restriction', { id: 3, event_time: new Date(now - 9000), details: { feature: 'page_publish', expiration_time: new Date(now - 10).toISOString() } }),
      event('page_integrity', 'action', { id: 4, status: 'info', event_time: new Date(now - 10000), details: { type: 'FILE_APPEAL', status: 'OPEN' } }),
    ], [{ id: 1, action: 'block', event_time: new Date(now - 20000) }], now);
    expect(list.map((h) => [h.title, h.state])).toEqual([
      ['A post was removed from the Page', 'open'], ['A post is no longer on Instagram', 'solved'], ['The Page can’t publish posts', 'past'],
      ['A review was requested (open)', 'info'], ['Facebook blocked the Page from sending messages', 'info'],
    ]);
    expect(list[1].note).toBe('My reel');
  });
});
