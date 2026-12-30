import express from 'express';
import ExcelJS from 'exceljs';
import { afterEach, describe, expect, it } from 'vitest';
import { createAgencyRouter } from '../routes/agency.js';
import { addScript, approveAll, assignWriter, editScript, reviewScript, importFile, importTemplate, listScripts, listUsers, loadCalendar, openPage, loadScript, loadUserLists } from '../services/agencyScripts.js';

const ADMIN = { id: '7', role: 'admin', person: 'Acme' };
const PRODUCER = { id: '7', role: 'producer', memberId: '3', person: 'Pia' };
const WRITER = { id: '7', role: 'writer', memberId: '4', producerId: '3', person: 'Wim' };

/** Agency 7 has users 12 and 15; user 99 exists but belongs to someone else. */
function fakePool(state = { approved: 'approved' }) {
  const log = [];
  const rowsFor = (sql, params) => {
    // Script 500 belongs to user 12; anything else isn't the agency's.
    if (sql.startsWith('SELECT s.user_id::text AS id')) return params[1] === '500' ? [{ id: '12', username: 'asha', approved_status: state.approved }] : [];
    if (sql.includes('LEFT JOIN script_category_links') && sql.includes('s.id = $1')) return [{ id: '500', title: 'Old', notes: 'n', reference: '', status: 'not_started', deadline: null, goal_id: null, folder_id: null, category_ids: ['1'], modified_at: new Date('2026-12-20T10:00:00Z') }];
    if (sql.includes('FROM users u WHERE u.id IN')) return [{ id: '12', username: 'asha' }, { id: '15', username: 'ravi' }];
    if (sql.startsWith('SELECT 1 FROM script_folders')) return params[0] === '4' && params[1] === '12' ? [{}] : [];
    if (sql.includes('FOR SHARE') || sql.endsWith('user_id = $2') && sql.includes('FROM agency_users')) return params.length === 1 || ['12', '15'].includes(params[1]) ? [{ user_id: params[1] }] : [];
    if (sql.includes('AS folder FROM scripts')) return [{ user_id: '12', title: 'Old reel', folder: null }];
    if (sql.includes('FROM script_categories')) return [{ user_id: '12', id: '1', name: 'Work' }, { user_id: '15', id: '2', name: 'Work' }];
    if (sql.includes('FROM script_folders')) return [{ user_id: '15', id: '40', name: 'Movie 1' }];
    if (sql.startsWith('INSERT INTO script_folders')) return [{ id: '50' }];
    if (sql.includes('INSERT INTO scripts')) return [{ id: '900' }];
    return [];
  };
  const query = async (sql, params = []) => { log.push({ sql: sql.trim(), params }); return { rows: rowsFor(sql.trim(), params) }; };
  return { log, query, connect: async () => ({ query, release() {} }), inserts: () => log.filter((q) => q.sql.startsWith('INSERT INTO')) };
}

async function sheet(rows) {
  const wb = new ExcelJS.Workbook();
  const s = wb.addWorksheet('Scripts');
  rows.forEach((r) => s.addRow(r));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('agency scripts', () => {
  it('limits every read to the agency, and leaves out completed work and private fields', async () => {
    const pool = fakePool();
    await listUsers(pool, ADMIN, '2026-12-26');
    await loadCalendar(pool, ADMIN, '2026-12-01', '2026-12-31');
    expect(pool.log).toHaveLength(4);
    for (const { sql, params } of pool.log) {
      expect(sql).toMatch(/agency_id = \$1/);
      expect(params[0]).toBe('7');
      expect(sql).not.toMatch(/email|phone|password|u\.\*/);
    }
    expect(pool.log[0].sql).toMatch(/status <> 'completed' AND deadline < \$2::date/);
    expect(pool.log[0].sql).toMatch(/NOT completed AND due_date < \$2::date/);
  });

  it('leaves scripts completed over a week ago out of the calendar and lists, but not out of the counts', async () => {
    const pool = fakePool();
    const old = "(s.status = 'completed' AND s.modified_at < NOW() - INTERVAL '7 days')";
    await listUsers(pool, ADMIN, '2026-12-26');
    await loadCalendar(pool, ADMIN, '2026-12-01', '2026-12-31');
    expect(pool.log[0].sql).toContain("FILTER (WHERE status = 'completed')::int AS completed");
    expect(pool.log[0].sql).toContain(`FILTER (WHERE ${old})::int AS archived`);
    expect(pool.log[1].sql).toContain(`AND NOT ${old}`);
    const listed = async (group) => { pool.log.length = 0; await listScripts(pool, ADMIN, { group, today: '2026-12-26' }); return pool.log.at(-1).sql; };
    expect(await listed('completed')).toContain(`AND NOT ${old}`);
    expect(await listed('archived')).toContain(`AND ${old}`);
  });

  it('lists one group for all users or one, and every group when searching', async () => {
    const pool = fakePool();
    const last = async (f) => { pool.log.length = 0; await listScripts(pool, ADMIN, { today: '2026-12-27', ...f }); expect(pool.log).toHaveLength(2); return pool.log[1]; };
    // Every value sent must be used, or Postgres refuses the query.
    const used = ({ sql, params }) => params.forEach((_, i) => expect(sql).toContain(`$${i + 1}`));
    for (const group of ['late', 'week', 'later', 'undated', 'completed', 'archived', 'constructor', undefined]) {
      for (const userId of ['', '12']) used(await last({ group, userId }));
    }
    expect((await last({ group: 'constructor' })).sql).toContain("s.status <> 'completed' AND s.deadline < $2::date");
    expect((await last({ userId: '12' })).params).toEqual(['7', '2026-12-27', '12']);
    // Not an id: finds nothing, rather than everyone's.
    expect((await last({ userId: 'x' })).params).toEqual(['7', '2026-12-27', null]);
    const search = await last({ group: 'week', q: ' 50%_ ', userId: '12', page: '3' });
    used(search);
    expect(search.params).toEqual(['7', '%50\\%\\_%', '12']);
    expect(search.sql).not.toContain('s.deadline BETWEEN');
    expect(search.sql).toContain('LIMIT 20 OFFSET 40');
  });

  it('sorts and groups with fixed SQL, and gives each user their own first scripts', async () => {
    const sent = async (f, answer) => {
      const log = [];
      const list = await listScripts({ query: async (sql, params) => { log.push(sql); expect(params[0]).toBe('7'); return { rows: answer ?? [] }; } }, ADMIN, { today: '2026-12-27', ...f });
      return { sql: log.at(-1), calls: log.length, list };
    };
    expect((await sent({ sort: 'latest' })).sql).toContain('ORDER BY s.deadline DESC NULLS LAST');
    expect((await sent({ sort: 'id; DROP TABLE scripts', by: 'x' })).sql).toContain('ORDER BY s.deadline ASC NULLS LAST');
    expect((await sent({ sort: 'title', by: 'date' })).sql).toMatch(/ORDER BY s\.deadline::date - EXTRACT\(DOW FROM s\.deadline\)::int ASC NULLS LAST, lower\(s\.title\)/);
    expect((await sent({ group: 'archived' })).sql).toContain('ORDER BY s.modified_at ASC');
    const row = (id, user_id, total, place) => ({ id, user_id, username: `u${user_id}`, title: 't', total, place, first: '2026-11-22', late7: 9, late21: 4 });
    const lanes = await sent({ by: 'user' }, [row('1', '12', 11, 1), row('2', '12', 11, 2), row('3', '15', 1, 1)]);
    expect(lanes.calls).toBe(1);
    expect(lanes.list).toMatchObject({ total: 12, lanes: [{ user_id: '12', total: 11, pages: 2, late7: 9, late21: 4, scripts: [{ id: '1' }, { id: '2' }] }, { user_id: '15', total: 1, pages: 1 }] });
    expect(lanes.list.lanes[0].scripts[0]).not.toHaveProperty('late7');
    // 5 come with the page, then 10 at a time.
    for (const [page, limit] of [['1', 'LIMIT 5 OFFSET 0'], ['2', 'LIMIT 10 OFFSET 5'], ['3', 'LIMIT 10 OFFSET 15']]) expect((await sent({ by: 'user', userId: '12', page })).sql).toContain(limit);
  });

  it('opens the page with one call', async () => {
    const pool = fakePool();
    const page = await openPage(pool, ADMIN, { today: '2026-12-27', from: '2026-11-29', to: '2027-01-02', userId: '12', group: 'week' });
    expect(page).toEqual({ users: [], calendar: { scripts: [], todos: [], shoots: [] }, list: { scripts: [], total: 0, pages: 1 } });
    for (const { sql, params } of pool.log) {
      expect(sql).toMatch(/agency_id = \$1/);
      expect(params[0]).toBe('7');
      expect(sql).not.toMatch(/s\.notes/);
    }
  });

  it('keeps every read of a producer and a writer inside their own clients and scripts', async () => {
    for (const [who, clients, own] of [[PRODUCER, 'producer_id = 3', "s.approved_status = 'approved' OR EXISTS"], [WRITER, 'producer_id = 3', 'a.writer_id = 4'], [{ ...WRITER, producerId: null }, 'AND FALSE', 'a.writer_id = 4'], [{ id: '7', role: 'cameraman', memberId: '5' }, 'AND FALSE', 's.approved_status']]) {
      const pool = fakePool();
      await openPage(pool, who, { today: '2026-12-27', from: '2026-12-01', to: '2026-12-31', by: 'user' });
      await listScripts(pool, who, { q: 'x' });
      await loadScript(pool, who, '500');
      await loadUserLists(pool, who, '12');
      await importTemplate(pool, who);
      const reads = pool.log.filter((l) => /agency_users/.test(l.sql));
      expect(reads.length).toBeGreaterThan(5);
      for (const { sql } of reads.filter((l) => !l.sql.includes('JOIN agency_members m ON m.producer_id'))) expect(sql).toContain(clients);
      for (const { sql } of reads.filter((l) => /(FROM|JOIN) scripts s/.test(l.sql))) expect(sql).toContain(own);
    }
    await expect(listUsers(fakePool(), { ...PRODUCER, memberId: '3 OR TRUE' }, '2026-12-27')).rejects.toThrow('member id');
  });

  it('moves a script through its approval, and only lets a producer or the admin decide', async () => {
    const modified_at = '2026-12-20T10:00:00.000Z';
    const step = async (approved, who, body) => {
      const pool = fakePool({ approved });
      const out = await reviewScript(pool, who, '500', body);
      return [out.status ?? 'ok', pool.log.filter((l) => l.sql.startsWith('UPDATE scripts')).length, pool.log.find((l) => l.sql.startsWith('INSERT INTO script_reviews'))?.params.slice(2)];
    };
    expect(await step('draft', WRITER, { action: 'submit' })).toEqual(['ok', 1, ['4', 'Wim', 'submitted', '']]);
    expect(await step('changes', WRITER, { action: 'submit' })).toEqual(['ok', 1, ['4', 'Wim', 'submitted', '']]);
    expect(await step('in_review', PRODUCER, { action: 'changes', comment: ' Stronger hook ', modified_at })).toEqual(['ok', 1, ['3', 'Pia', 'changes', 'Stronger hook']]);
    for (const [approved, who, body, status] of [
      ['in_review', WRITER, { action: 'approve', modified_at }, 403], ['in_review', WRITER, { action: 'changes', comment: 'x', modified_at }, 403],
      ['draft', ADMIN, { action: 'approve', modified_at }, 409], ['approved', ADMIN, { action: 'changes', comment: 'x', modified_at }, 409], ['approved', WRITER, { action: 'submit' }, 409],
      ['in_review', ADMIN, { action: 'approve' }, 409], ['in_review', ADMIN, { action: 'changes', modified_at }, 400], ['in_review', ADMIN, { action: 'publish', modified_at }, 400],
    ]) expect(await step(approved, who, body)).toEqual([status, 0, undefined]);
    expect(await approveAll(fakePool(), WRITER, { count: 0 })).toMatchObject({ status: 403 });
    expect(await approveAll(fakePool(), ADMIN, { count: 2 })).toMatchObject({ status: 409 });
    expect(await assignWriter(fakePool(), WRITER, '500', '4')).toMatchObject({ status: 403 });
    expect(await assignWriter(fakePool(), ADMIN, '500', '9')).toMatchObject({ status: 400 });
  });

  it('adds a script only for its own users, with only that user’s goals and folders', async () => {
    const pool = fakePool();
    expect(await addScript(pool, ADMIN, { user_id: '99', title: 'x' })).toMatchObject({ status: 404 });
    expect(await addScript(pool, ADMIN, { title: 'x' })).toMatchObject({ status: 400 });
    expect(await addScript(pool, ADMIN, { user_id: '12', title: ' ' })).toMatchObject({ status: 400 });
    expect(pool.inserts()).toEqual([]);
    expect(await addScript(pool, ADMIN, { user_id: 12, title: 'New', deadline: '2026-12-30', folder_id: '41' })).toEqual({ error: 'Folder not found.', status: 400 });
    expect(await addScript(pool, ADMIN, { user_id: 12, title: 'New', goal_id: '3' })).toMatchObject({ status: 400 });
    expect(pool.inserts()).toEqual([]);
    expect(await addScript(pool, ADMIN, { user_id: 12, title: 'New', deadline: '2026-12-30', folder_id: '4', category_ids: ['5'] })).toEqual({ id: '900' });
    expect(pool.inserts()[1].params).toEqual(['900', '12', ['5']]);
    expect(pool.inserts()[0].params).toEqual(['12', 'New', '', '', 'not_started', '2026-12-30', null, '4', 'draft']);
    expect(await loadUserLists(pool, ADMIN, '99')).toBeNull();
    expect(await loadUserLists(pool, ADMIN, '15')).toHaveProperty('folders');
  });

  it('edits only its own users’ scripts, only the given fields, and never over a newer version', async () => {
    const pool = fakePool();
    const updates = () => pool.log.filter((q) => q.sql.startsWith('UPDATE scripts'));
    const modified_at = '2026-12-20T10:00:00.000Z';
    expect(await loadScript(pool, ADMIN, '501')).toBeNull();
    expect(await loadScript(pool, ADMIN, '500')).toMatchObject({ user: { id: '12' }, script: { title: 'Old' } });
    expect(await editScript(pool, ADMIN, '501', { title: 'x', modified_at })).toMatchObject({ status: 404 });
    expect(await editScript(pool, ADMIN, '500', { title: 'x' })).toMatchObject({ status: 409 });
    expect(await editScript(pool, ADMIN, '500', { title: 'x', modified_at: '2026-12-20T09:00:00.000Z' })).toMatchObject({ status: 409 });
    expect(await editScript(pool, ADMIN, '500', { title: '', modified_at })).toMatchObject({ status: 400 });
    expect(await editScript(pool, ADMIN, '500', { folder_id: '41', modified_at })).toMatchObject({ status: 400 });
    expect(updates()).toEqual([]);
    expect(await editScript(pool, ADMIN, '500', { title: 'New', user_id: '15', modified_at })).toEqual({ ok: true });
    expect(updates()[0].params).toEqual(['500', '12', 'New', 'n', '', 'not_started', null, null, null]);
    expect(pool.log.some((q) => q.sql.startsWith('DELETE FROM script_category_links'))).toBe(false);
  });

  it('imports one file for several users, matching each row to its own user', async () => {
    const pool = fakePool();
    const file = await sheet([
      ['User ID', 'Folder', 'Title', 'Categories'],
      [12, '', 'Old reel', ''],
      ['15', '', 'Old reel', 'Work'],
      [12, 'Movie 1', 'Scene', 'Work'],
      [15, 'Movie 1', 'Scene', ''],
    ]);
    const check = await importFile(pool, ADMIN, file, false);
    expect(check).toMatchObject({ count: 3, imported: 0, error_count: 0, per_user: [{ id: '12', username: 'asha', count: 1 }, { id: '15', username: 'ravi', count: 2 }] });
    expect(check.warnings).toEqual(['Row 2: "Old reel" already exists for asha, skipped.', 'New folder "Movie 1" will be created for asha.']);
    expect(pool.inserts()).toEqual([]);

    expect((await importFile(pool, ADMIN, file, true)).imported).toBe(3);
    const scripts = pool.inserts().filter((q) => q.sql.includes('INTO scripts ')).map((q) => [q.params[0], q.params[1], q.params[7]]);
    expect(scripts).toEqual([['12', 'Scene', '50'], ['15', 'Old reel', null], ['15', 'Scene', '40']]);
    const links = pool.inserts().filter((q) => q.sql.includes('script_category_links')).map((q) => q.params.slice(1));
    expect(links).toEqual([['12', ['1']], ['15', ['2']]]);
  });

  it('saves nothing when a User ID is missing or belongs to someone else', async () => {
    const pool = fakePool();
    const out = await importFile(pool, ADMIN, await sheet([['User ID', 'Title'], [12, 'Fine'], ['', 'No id'], [99, 'Not mine']]), true);
    expect(out.errors).toEqual(['Row 3: User ID is empty.', 'Row 4: User ID "99" is not one of your users.']);
    expect(out.imported).toBe(0);
    expect(pool.inserts()).toEqual([]);
    expect((await importFile(pool, ADMIN, await sheet([['Title'], ['x']]), true)).errors[0]).toMatch(/User ID/);
  });

  it('gives a template that lists the users and can be imported again', async () => {
    const pool = fakePool();
    const buf = await importTemplate(pool, ADMIN);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    expect(wb.getWorksheet('Users').getRow(3).values.slice(1)).toEqual([15, 'ravi']);
    expect(await importFile(pool, ADMIN, buf, false)).toMatchObject({ error_count: 0, count: 2 });
  });
});

describe('agency script routes', () => {
  let server;
  afterEach(() => server?.close());
  it('need an agency sign-in and pass on that agency only', async () => {
    const calls = [];
    const record = (name, out) => async (_pool, ...args) => { calls.push([name, ...args.map((a) => (Buffer.isBuffer(a) ? a.toString() : a))]); return out; };
    const app = express();
    app.use(express.json());
    app.use('/api', createAgencyRouter({
      jwtSecret: 's', pool: {}, isReady: () => true, authenticateToken: (_q, r) => r.status(401).end(), requireOwner: (_q, r) => r.status(404).end(),
      agencies: { agencyFromToken: async (_p, _s, t) => ({ good: ADMIN, writer: WRITER, cam: { id: '7', role: 'cameraman', memberId: '5' } }[t] ?? null) },
      scripts: { listUsers: record('users', []), loadCalendar: record('calendar', {}), openPage: record('open', { users: [] }), loadUserLists: record('lists', {}), listScripts: record('list', {}), loadScript: record('script', {}), editScript: record('edit', { ok: true }), addScript: record('add', { id: '1' }), importTemplate: record('template', Buffer.from('x')), importFile: record('import', { error_count: 0 }) },
    }));
    server = app.listen(0);
    await new Promise((r) => { server.once('listening', r); });
    const call = (method, path, token, body) => fetch(`http://127.0.0.1:${server.address().port}/api/agency/scripts/${path}`, {
      method, body, headers: { authorization: `Bearer ${token}`, 'content-type': path.startsWith('import') ? 'application/octet-stream' : 'application/json' },
    });
    const all = [['GET', 'users?today=2026-12-26'], ['GET', 'users/12/lists'], ['GET', 'list?today=2026-12-26&group=week&user=12&by=date&sort=latest'], ['GET', 'items/5'], ['PATCH', 'items/5', '{"title":"y"}'], ['GET', 'calendar?from=2026-12-01&to=2026-12-31'], ['GET', 'open?today=2026-12-26&from=2026-12-01&to=2026-12-31&user=12&group=late'], ['POST', 'items', '{"title":"x"}'], ['GET', 'template.xlsx'], ['POST', 'import?commit=1', 'file']];
    for (const [m, p, b] of all) expect((await call(m, p, 'cms', b)).status).toBe(401);
    expect(calls).toEqual([]);
    for (const [m, p, b] of all) expect((await call(m, p, 'good', b)).ok).toBe(true);
    expect(calls).toEqual([['users', ADMIN, '2026-12-26'], ['lists', ADMIN, '12'], ['list', ADMIN, { today: '2026-12-26', group: 'week', userId: '12', by: 'date', sort: 'latest' }], ['script', ADMIN, '5'], ['edit', ADMIN, '5', { title: 'y' }], ['calendar', ADMIN, '2026-12-01', '2026-12-31'], ['open', ADMIN, { today: '2026-12-26', from: '2026-12-01', to: '2026-12-31', userId: '12', group: 'late' }], ['add', ADMIN, { title: 'x' }], ['template', ADMIN], ['import', ADMIN, 'file', true]]);
    expect((await call('GET', 'calendar?from=2026-01-01&to=2026-12-31', 'good')).status).toBe(400);
    const before = calls.length;
    for (const [m, p, b] of all) expect((await call(m, p, 'cam', b)).status).toBe(403);
    for (const [m, p, b] of [['GET', 'template.xlsx'], ['POST', 'import?commit=1', 'file'], ['POST', 'approve-all', '{}'], ['POST', 'items/5/writer', '{}']]) expect((await call(m, p, 'writer', b)).status).toBe(403);
    expect(calls).toHaveLength(before);
    expect((await call('GET', 'items/5', 'writer')).status).toBe(200);
    expect((await call('POST', 'import', 'good', Buffer.alloc(5 * 1024 * 1024 + 1))).status).toBe(413);
  });
});
