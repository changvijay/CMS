import express from 'express';
import { pool as dbPool, isDbReady } from '../db.js';
import { createRateLimiter } from '../utils/rateLimit.js';
import * as service from '../services/agencies.js';
import * as scriptsService from '../services/agencyScripts.js';
import * as shootsService from '../services/agencyShoots.js';
import * as teamService from '../services/agencyMembers.js';
import * as profilesService from '../services/agencyProfiles.js';
import * as financeService from '../services/agencyFinance.js';
import { normaliseDate } from '../services/scripts/validation.js';
import { addDays, istDateString } from '../utils/dates.js';

const ID = /^\d{1,18}$/;
const rawFile = express.raw({ type: () => true, limit: '5mb' });
const text = (v) => (typeof v === 'string' ? v.trim() : '');

/** Checks the fields that are present; `all` also requires every one of them. Returns { values } or { error }. */
export function readAgencyInput(body, all) {
  const b = body && typeof body === 'object' ? body : {};
  const values = {};
  if (all || b.name !== undefined) {
    values.name = text(b.name);
    if (!values.name || values.name.length > 100) return { error: 'Enter the agency’s name (100 characters max).' };
  }
  if (all || b.email !== undefined) {
    values.email = text(b.email).toLowerCase();
    if (values.email.length > 255 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) return { error: 'Enter a valid email address.' };
  }
  if (all || b.password !== undefined) {
    if (typeof b.password !== 'string' || b.password.length < 8) return { error: 'Password must be at least 8 characters.' };
    if (Buffer.byteLength(b.password, 'utf8') > 72) return { error: 'Password is too long (72 bytes max).' };
    values.password = b.password;
  }
  if (b.is_active !== undefined) {
    if (typeof b.is_active !== 'boolean') return { error: 'is_active must be true or false.' };
    values.is_active = b.is_active;
  }
  return Object.keys(values).length ? { values } : { error: 'Nothing to change.' };
}

const ROLES = ['producer', 'writer', 'cameraman', 'finance'];
const GENDERS = ['female', 'male'];

/** Checks an employee's fields that are present; `all` also requires the needed ones. Returns { values } or { error }. */
export function readMemberInput(body, all) {
  const b = body && typeof body === 'object' ? body : {};
  // The name, email, password and on/off are the same as an agency's.
  const login = {};
  for (const [from, to] of [['full_name', 'name'], ['email', 'email'], ['password', 'password'], ['is_active', 'is_active']]) if (b[from] !== undefined) login[to] = b[from];
  const read = all || Object.keys(login).length ? readAgencyInput(login, all) : { values: {} };
  if (read.error) return { error: read.error.replace('the agency’s name', 'a name') };
  const { name, ...values } = read.values;
  if (name !== undefined) values.full_name = name;
  if (all || b.role !== undefined) {
    if (!ROLES.includes(b.role)) return { error: 'Choose a role.' };
    values.role = b.role;
  }
  if (b.employment_type !== undefined) {
    if (!['internal', 'outsourced'].includes(b.employment_type)) return { error: 'Choose internal or outsourced.' };
    values.employment_type = b.employment_type;
  }
  if (b.phone !== undefined) {
    values.phone = text(b.phone);
    if (values.phone && !/^[+\d][\d ()-]{5,19}$/.test(values.phone)) return { error: 'Enter a valid mobile number.' };
  }
  if (b.joining_date !== undefined) {
    values.joining_date = text(b.joining_date) ? normaliseDate(b.joining_date) || undefined : null;
    if (values.joining_date === undefined) return { error: 'Enter a valid joining date.' };
  }
  if (b.producer_id !== undefined) {
    values.producer_id = b.producer_id === null || b.producer_id === '' ? null : String(b.producer_id);
    if (values.producer_id && !ID.test(values.producer_id)) return { error: 'Choose a producer from your team.' };
  }
  if (b.skills !== undefined) {
    values.skills = text(b.skills);
    if (values.skills.length > 500) return { error: 'Skills: 500 characters max.' };
  }
  if (b.gender !== undefined) {
    if (!GENDERS.includes(b.gender)) return { error: 'Choose female or male.' };
    values.gender = b.gender;
  }
  return Object.keys(values).length ? { values } : { error: 'Nothing to change.' };
}

/** Checks what the admin changes about a client. Returns { values } or { error }. */
export function readClientInput(body) {
  const b = body && typeof body === 'object' ? body : {};
  const values = {};
  if (b.producer_id !== undefined) {
    values.producer_id = b.producer_id === null || b.producer_id === '' ? null : String(b.producer_id);
    if (values.producer_id && !ID.test(values.producer_id)) return { error: 'Choose a producer from your team.' };
  }
  if (b.gender !== undefined) {
    if (!GENDERS.includes(b.gender)) return { error: 'Choose female or male.' };
    values.gender = b.gender;
  }
  for (const key of ['see_health', 'see_changes']) {
    if (b[key] === undefined) continue;
    if (typeof b[key] !== 'boolean') return { error: `${key} must be true or false.` };
    values[key] = b[key];
  }
  return Object.keys(values).length ? { values } : { error: 'Nothing to change.' };
}

/** The agency's own API (its own login) and the owner's screens to manage agencies. */
export function createAgencyRouter({ authenticateToken, requireOwner, jwtSecret, pool = dbPool, isReady = isDbReady, agencies = service, scripts = scriptsService, team = teamService, profiles = profilesService, shoots = shootsService, finance = financeService }) {
  const router = express.Router();
  const byClient = createRateLimiter({ limit: 10, windowMs: 15 * 60 * 1000 });
  const byEmail = createRateLimiter({ limit: 30, windowMs: 15 * 60 * 1000 });

  const handle = (fn) => async (req, res) => {
    if (!isReady()) return res.status(503).json({ error: 'The service is not available right now. Try again in a minute.' });
    try {
      return await fn(req, res);
    } catch (err) {
      if (err.status) return res.status(err.status).json({ error: err.message });
      console.error(`Agency API error (${req.method} ${req.path}):`, err.message);
      return res.status(500).json({ error: 'Something went wrong. Try again.' });
    }
  };

  router.post('/agency/login', handle(async (req, res) => {
    const email = text(req.body?.email).toLowerCase();
    const password = req.body?.password;
    if (!email || typeof password !== 'string' || !password) return res.status(400).json({ error: 'Enter your email and password.' });
    const client = `${req.ip}|${email}`;
    const blocked = [byClient.hit(client), byEmail.hit(email)].find((l) => !l.allowed);
    if (blocked) {
      res.setHeader('Retry-After', String(blocked.retryAfterSeconds));
      return res.status(429).json({ error: 'Too many attempts. Wait 15 minutes and try again.' });
    }
    const result = await agencies.signInAgency(pool, jwtSecret, email, password);
    if (result.error) return res.status(result.status).json({ error: result.error });
    byClient.reset(client);
    return res.json(result);
  }));

  /** Runs `fn` for a signed-in person of an agency with one of these roles. Without a list: the admin only. */
  const asAgency = (fn, roles = ['admin']) => handle(async (req, res) => {
    const token = String(req.headers.authorization ?? '').match(/^Bearer (.+)$/)?.[1];
    const agency = token ? await agencies.agencyFromToken(pool, jwtSecret, token) : null;
    if (!agency) return res.status(401).json({ error: 'Your sign-in ended. Sign in again.' });
    res.setHeader('Cache-Control', 'no-store');
    if (!roles.includes(agency.role)) return res.status(403).json({ error: 'Your role can’t open this.' });
    return fn(req, res, agency);
  });
  const LEADS = ['admin', 'producer'];
  const WRITING = [...LEADS, 'writer'];
  const READING = [...WRITING, 'finance'];

  router.get('/agency/me', asAgency((_req, res, agency) => res.json({ agency: service.profileOf(agency) }), ['admin', ...ROLES]));
  router.get('/agency/accounts', asAgency(async (_req, res, agency) => res.json({ accounts: await agencies.listAgencyAccounts(pool, agency.id) })));
  router.get('/agency/accounts/:platform/:id', asAgency(async (req, res, agency) => {
    const { platform, id } = req.params;
    const data = ['instagram', 'facebook'].includes(platform) && ID.test(id) ? await agencies.loadAgencyAccount(pool, agency.id, platform, id) : null;
    return data ? res.json(data) : res.status(404).json({ error: 'Account not found.' });
  }));
  router.post('/agency/accounts/:platform/:id/check', asAgency(async (req, res, agency) => {
    const result = await agencies.checkAgencyAccount(pool, agency.id, req.params.platform, req.params.id);
    return result ? res.json(result) : res.status(404).json({ error: 'Account not found.' });
  }));
  router.post('/agency/accounts/:platform/:id/unmap', asAgency(async (req, res, agency) => (
    (await agencies.unmapAgencyAccount(pool, agency.id, req.params.platform, req.params.id)) ? res.json({ ok: true }) : res.status(404).json({ error: 'Account not found.' }))));

  // ----- The scripts of the users shared with the agency -----
  const answer = (res, result) => (result.error ? res.status(result.status).json({ error: result.error }) : res.json(result));
  const todayOf = (req) => normaliseDate(req.query.today) || istDateString();
  router.get('/agency/scripts/users', asAgency(async (req, res, agency) => (
    res.json({ users: await scripts.listUsers(pool, agency, todayOf(req)) })), READING));
  router.get('/agency/scripts/users/:id/lists', asAgency(async (req, res, agency) => {
    const lists = await scripts.loadUserLists(pool, agency, req.params.id);
    return lists ? res.json(lists) : res.status(404).json({ error: 'User not found.' });
  }, READING));
  router.get('/agency/scripts/list', asAgency(async (req, res, agency) => {
    const { group, user, q, page, by, sort } = req.query;
    res.json(await scripts.listScripts(pool, agency, { today: todayOf(req), group, userId: user, q, page, by, sort }));
  }, READING));
  router.get('/agency/scripts/items/:id', asAgency(async (req, res, agency) => {
    const found = await scripts.loadScript(pool, agency, req.params.id);
    return found ? res.json(found) : res.status(404).json({ error: 'Script not found.' });
  }, READING));
  router.patch('/agency/scripts/items/:id', asAgency(async (req, res, agency) => {
    const result = await scripts.editScript(pool, agency, req.params.id, req.body);
    return result.error ? res.status(result.status).json({ error: result.error }) : res.json(result);
  }, WRITING));
  /** The from/to of a request, or null after answering 400. */
  const calendarRange = (req, res) => {
    const from = normaliseDate(req.query.from);
    const to = normaliseDate(req.query.to);
    if (from && to && from <= to && addDays(from, 62) >= to) return { from, to };
    res.status(400).json({ error: 'Give a from/to range of up to 62 days.' });
    return null;
  };
  // Everything the Scripts page needs to open, so it asks once.
  router.get('/agency/scripts/open', asAgency(async (req, res, agency) => {
    const range = calendarRange(req, res);
    if (!range) return;
    const page = await scripts.openPage(pool, agency, { ...range, today: todayOf(req), userId: req.query.user, group: req.query.group, by: req.query.by, sort: req.query.sort });
    res.json({ agency: service.profileOf(agency), ...page });
  }, READING));
  router.get('/agency/scripts/calendar', asAgency(async (req, res, agency) => {
    const range = calendarRange(req, res);
    if (range) res.json(await scripts.loadCalendar(pool, agency, range.from, range.to));
  }, READING));
  router.post('/agency/scripts/items', asAgency(async (req, res, agency) => {
    const result = await scripts.addScript(pool, agency, req.body);
    return result.error ? res.status(result.status).json({ error: result.error }) : res.status(201).json(result);
  }, WRITING));
  router.post('/agency/scripts/items/:id/review', asAgency(async (req, res, agency) => answer(res, await scripts.reviewScript(pool, agency, req.params.id, req.body)), WRITING));
  router.post('/agency/scripts/items/:id/writer', asAgency(async (req, res, agency) => answer(res, await scripts.assignWriter(pool, agency, req.params.id, req.body?.writer_id)), LEADS));
  router.post('/agency/scripts/approve-all', asAgency(async (req, res, agency) => answer(res, await scripts.approveAll(pool, agency, { user: req.body?.user, count: req.body?.count })), LEADS));
  router.get('/agency/scripts/template.xlsx', asAgency(async (_req, res, agency) => {
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="Agency_Scripts_Template.xlsx"',
    });
    return res.send(await scripts.importTemplate(pool, agency));
  }, LEADS));
  router.post('/agency/scripts/import', asAgency(async (req, res, agency) => {
    // Read here, not before the handler: only a signed-in agency gets to send a file.
    await new Promise((resolve, reject) => { rawFile(req, res, (err) => (err ? reject(err) : resolve())); }).catch((err) => {
      throw Object.assign(new Error(err.status === 413 ? 'The file is larger than 5 MB. Split it into smaller files.' : 'The file could not be read. Try again.'), { status: err.status ?? 400 });
    });
    if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'Choose an .xlsx file to import.' });
    const summary = await scripts.importFile(pool, agency, req.body, req.query.commit === '1');
    return res.status(summary.error_count ? 400 : 200).json(summary);
  }, LEADS));

  // ----- Shoots -----
  const SHOOTING = [...LEADS, 'cameraman'];
  router.get('/agency/shoots', asAgency(async (req, res, agency) => (
    res.json(await shoots.listShoots(pool, agency, { today: todayOf(req), show: req.query.show, page: req.query.page }))), SHOOTING));
  router.get('/agency/shoots/scripts', asAgency(async (req, res, agency) => {
    const list = await shoots.scriptsToShoot(pool, agency, req.query.user);
    return list ? res.json({ scripts: list }) : res.status(404).json({ error: 'User not found.' });
  }, LEADS));
  router.get('/agency/shoots/:id', asAgency(async (req, res, agency) => {
    const shoot = await shoots.loadShoot(pool, agency, req.params.id);
    return shoot ? res.json({ shoot }) : res.status(404).json({ error: 'Shoot not found.' });
  }, SHOOTING));
  router.post('/agency/shoots', asAgency(async (req, res, agency) => {
    const result = await shoots.addShoot(pool, agency, req.body);
    return result.error ? answer(res, result) : res.status(201).json(result);
  }, LEADS));
  router.patch('/agency/shoots/:id', asAgency(async (req, res, agency) => answer(res, await shoots.editShoot(pool, agency, req.params.id, req.body)), SHOOTING));

  // ----- The agency's people and their clients -----
  const EVERYONE = [...LEADS, 'writer', 'cameraman'];
  const found = (res, data, message, status = 200) => (data ? res.status(status).json(data) : res.status(404).json({ error: message }));
  router.get('/agency/team', asAgency(async (req, res, agency) => res.json(await profiles.loadTeam(pool, agency, todayOf(req))), EVERYONE));
  // `me` is the signed-in employee.
  router.get('/agency/team/members/:id', asAgency(async (req, res, agency) => found(res, await profiles.loadMember(pool, agency, req.params.id, todayOf(req)), 'Employee not found.'), ['admin', ...ROLES]));
  router.get('/agency/team/clients/:id', asAgency(async (req, res, agency) => found(res, await profiles.loadClient(pool, agency, req.params.id, todayOf(req)), 'Client not found.'), EVERYONE));
  router.post('/agency/team/members/:id/notes', asAgency(async (req, res, agency) => found(res, await profiles.addRemark(pool, agency, req.params.id, req.body), 'Employee not found.', 201), LEADS));
  router.post('/agency/team/clients/:id/notes', asAgency(async (req, res, agency) => found(res, await profiles.addFeedback(pool, agency, req.params.id, req.body), 'Client not found.', 201), EVERYONE));
  router.patch('/agency/team/notes/:id', asAgency(async (req, res, agency) => found(res, await profiles.showRemark(pool, agency, req.params.id, req.body?.shown), 'Only the person who wrote this remark, or the admin, can change it.'), LEADS));
  router.post('/agency/team/members', asAgency(async (req, res, agency) => {
    const { values, error } = readMemberInput(req.body, true);
    return error ? res.status(400).json({ error }) : res.status(201).json(await team.createMember(pool, agency.id, values));
  }));
  router.patch('/agency/team/members/:id', asAgency(async (req, res, agency) => {
    const { values, error } = readMemberInput(req.body, false);
    if (error) return res.status(400).json({ error });
    const done = await team.updateMember(pool, agency.id, req.params.id, values);
    return done ? res.json(done) : res.status(404).json({ error: 'Employee not found.' });
  }));
  router.patch('/agency/team/clients/:id', asAgency(async (req, res, agency) => {
    const { values, error } = readClientInput(req.body);
    return error ? res.status(400).json({ error }) : found(res, await team.updateClient(pool, agency.id, req.params.id, values), 'Client not found.');
  }));

  // ----- Money: only the admin and Finance. No other address answers with an amount. -----
  const MONEY = ['admin', 'finance'];
  const NO_ENTRY = 'This entry is no longer there. Open the page again.';
  // Everything the Finance page needs to open, so it asks once.
  router.get('/agency/finance', asAgency(async (req, res, agency) => {
    const range = calendarRange(req, res);
    if (range) res.json(await finance.loadFinance(pool, agency, range.from, range.to));
  }, MONEY));
  router.get('/agency/finance/calendar', asAgency(async (req, res, agency) => {
    const range = calendarRange(req, res);
    if (range) res.json(await finance.loadMoneyCalendar(pool, agency, range.from, range.to));
  }, MONEY));
  router.get('/agency/finance/clients/:id', asAgency(async (req, res, agency) => found(res, await finance.loadClientFinance(pool, agency, req.params.id), 'Client not found.'), MONEY));
  router.get('/agency/finance/clients/:id/scripts', asAgency(async (req, res, agency) => found(res, await finance.listScriptMoney(pool, agency, req.params.id, req.query.page), 'Client not found.'), MONEY));
  router.get('/agency/finance/find', asAgency(async (req, res, agency) => (
    res.json({ scripts: await finance.findScripts(pool, agency, { q: req.query.q, userId: req.query.user, date: req.query.date }) })), MONEY));
  // By the script's id. The writes below go by the id of its payment.
  router.get('/agency/finance/scripts/:id', asAgency(async (req, res, agency) => found(res, await finance.loadScriptMoney(pool, agency, req.params.id), 'Script not found.'), MONEY));
  router.post('/agency/finance/expenses', asAgency(async (req, res, agency) => res.status(201).json(await finance.addExpense(pool, agency, req.body, todayOf(req))), MONEY));
  router.patch('/agency/finance/expenses/:id', asAgency(async (req, res, agency) => found(res, await finance.editExpense(pool, agency, req.params.id, req.body, todayOf(req)), NO_ENTRY), MONEY));
  router.delete('/agency/finance/expenses/:id', asAgency(async (req, res, agency) => found(res, await finance.removeExpense(pool, agency, req.params.id, req.body?.version), NO_ENTRY), MONEY));
  router.post('/agency/finance/months', asAgency(async (req, res, agency) => found(res, await finance.addMonth(pool, agency, req.body, todayOf(req)), 'Client not found.', 201), MONEY));
  router.patch('/agency/finance/months/:id', asAgency(async (req, res, agency) => found(res, await finance.editMonth(pool, agency, req.params.id, req.body, todayOf(req)), NO_ENTRY), MONEY));
  router.delete('/agency/finance/months/:id', asAgency(async (req, res, agency) => found(res, await finance.removeMonth(pool, agency, req.params.id, req.body?.version), NO_ENTRY), MONEY));
  router.post('/agency/finance/scripts', asAgency(async (req, res, agency) => found(res, await finance.addScriptMoney(pool, agency, req.body, todayOf(req)), 'Script not found.'), MONEY));
  router.patch('/agency/finance/scripts/:id', asAgency(async (req, res, agency) => found(res, await finance.editScriptMoney(pool, agency, req.params.id, req.body, todayOf(req)), NO_ENTRY), MONEY));
  router.delete('/agency/finance/scripts/:id', asAgency(async (req, res, agency) => found(res, await finance.removeScriptMoney(pool, agency, req.params.id, req.body?.version), NO_ENTRY), MONEY));

  // ----- Owner only (user 1) -----
  const owner = [authenticateToken, requireOwner];
  const withId = (fn) => handle(async (req, res) => {
    const result = ID.test(req.params.id) ? await fn(req, res) : null;
    if (res.headersSent) return undefined;
    return result ? res.json(result) : res.status(404).json({ error: 'Agency not found.' });
  });

  router.get('/admin/agencies', owner, handle(async (_req, res) => {
    const [list, users] = await Promise.all([agencies.listAgencies(pool), agencies.listMappableUsers(pool)]);
    return res.json({ agencies: list, users });
  }));
  router.post('/admin/agencies', owner, handle(async (req, res) => {
    const { values, error } = readAgencyInput(req.body, true);
    if (error) return res.status(400).json({ error });
    return res.status(201).json({ agency: await agencies.createAgency(pool, values) });
  }));
  router.patch('/admin/agencies/:id', owner, withId(async (req, res) => {
    const { values, error } = readAgencyInput(req.body, false);
    if (error) return res.status(400).json({ error });
    const agency = await agencies.updateAgency(pool, req.params.id, values);
    return agency && { agency };
  }));
  router.delete('/admin/agencies/:id', owner, withId(async (req) => ((await agencies.deleteAgency(pool, req.params.id)) ? { ok: true } : null)));
  router.post('/admin/agencies/:id/unmapped/:unmappedId/restore', owner, withId(async (req) => {
    const agency = ID.test(req.params.unmappedId) ? await agencies.remapAccount(pool, req.params.id, req.params.unmappedId) : null;
    return agency && { agency };
  }));
  router.put('/admin/agencies/:id/users', owner, withId(async (req, res) => {
    const ids = req.body?.user_ids;
    if (!Array.isArray(ids) || ids.length > 1000 || !ids.every((v) => ID.test(String(v)))) return res.status(400).json({ error: 'user_ids must be a list of user ids.' });
    const agency = await agencies.setAgencyUsers(pool, req.params.id, [...new Set(ids.map(String))]);
    return agency && { agency };
  }));

  return router;
}
