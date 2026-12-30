import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

// The real schema on a real Postgres (in memory): the triggers are half of the feature.
const pg = new PGlite();
let turn = Promise.resolve();
const run = async (sql, params) => {
  if (params?.length) { const r = await pg.query(sql, params); return { rows: r.rows, rowCount: r.affectedRows || r.rows.length }; }
  const all = await pg.exec(sql); const r = all.at(-1); return { rows: r?.rows ?? [], rowCount: r?.affectedRows ?? 0 };
};
const pool = {
  query: run,
  connect: async () => { // one connection only: transactions take turns
    const before = turn; let release; turn = new Promise((r) => { release = r; }); await before;
    return { query: run, release };
  },
};
vi.mock('../db.js', () => ({ pool: { query: (...a) => pool.query(...a), connect: () => pool.connect() }, isDbReady: () => true }));
const { hasNewChanges, olderScripts, pruneScriptSync, syncScripts } = await import('../services/scripts/sync.js');
const { createScript, updateScript } = await import('../services/scripts/store.js');

const ME = 1; const OTHER = 2; const PHONE = 'phone-aaaa'; const PHONE2 = 'phone-bbbb';
const one = async (sql, params = []) => (await run(sql, params)).rows[0];
const sync = (cursor, changes = [], device = PHONE, user = ME) => syncScripts(user, { cursor, device, changes });
const script = (key, data = {}, extra = {}) => ({ kind: 'script', key, data: { title: key, notes: '', reference: '', status: 'not_started', deadline: null, goal_id: null, folder_id: null, category_ids: [], ...data }, ...extra });

beforeAll(async () => {
  const schema = fs.readFileSync(new URL('../schema.sql', import.meta.url), 'utf8');
  await pg.exec(schema);
  await pg.exec(schema); // it runs again on every start
}, 60_000);
beforeEach(async () => {
  await pg.exec("DELETE FROM users; INSERT INTO users (id, username, password_hash, email_address) VALUES (1,'me','x','me@x.co'),(2,'other','x','o@x.co')");
});
afterAll(() => pg.close());

describe('ScriptVault sync', () => {
  it('uploads what a phone made, with folders, categories and goals made in the same sync', async () => {
    const r = await sync(0, [
      script('s1', { title: 'Diwali Reel', folder_id: 'key:f1', goal_id: 'key:g1', category_ids: ['key:c1'] }),
      { kind: 'folder', key: 'f1', data: { name: 'Festivals', color: '#EF4444' } },
      { kind: 'category', key: 'c1', data: { name: 'Work', color: '#3b82f6' } },
      { kind: 'goal', key: 'g1', data: { title: 'Ten reels', target_value: 10, progress_added: 2 } },
      { kind: 'todo', key: 't1', data: { text: 'Buy a mic', priority: 'high' } },
    ]);
    expect(r.rejected).toEqual([]);
    const id = Object.fromEntries(r.ids.map((i) => [i.key, i.id]));
    expect(r.items.script[0]).toMatchObject({ title: 'Diwali Reel', folder_id: Number(id.f1), goal_id: Number(id.g1), category_ids: [id.c1] });
    expect(r.items.goal[0].current_progress).toBe(3); // two by hand and the linked script
  });

  it('brings only what changed since last time, and never the phone its own script again', async () => {
    await createScript(ME, { title: 'A' });
    const b = (await createScript(ME, { title: 'B' })).script;
    const first = await sync(0);
    expect(first.items.script).toHaveLength(2);
    expect((await sync(first.cursor)).items.script).toEqual([]);
    await updateScript(ME, String(b.id), { title: 'B2' });
    const next = await sync(first.cursor, [script('mine')]);
    expect(next.items.script.map((s) => s.title)).toEqual(['B2']);
    expect((await sync(next.cursor)).items.script).toEqual([]);
  });

  it('marks new changes for every other phone, not for the one that made them', async () => {
    const a = await sync(0); const b = await sync(0, [], PHONE2);
    await sync(a.cursor, [script('x')]);
    expect(await hasNewChanges(ME, a.cursor, PHONE)).toBe(false);
    expect(await hasNewChanges(ME, b.cursor, PHONE2)).toBe(true);
    await sync(a.cursor);
    expect(await hasNewChanges(ME, b.cursor, PHONE2)).toBe(true); // syncing one phone doesn't hide it from the other
  });

  it('adds nothing twice when an answer is lost and the phone sends again', async () => {
    const changes = [{ kind: 'goal', key: 'g', data: { title: 'G', target_value: 9, progress_added: 1 } }, script('s', { goal_id: 'key:g' }), { kind: 'todo', key: 't', data: { text: 'T' } }];
    const { cursor } = await sync(0);
    await sync(cursor, changes);
    changes[0].data.progress_added = 2; // one more +1 meanwhile
    const again = await sync(cursor, changes);
    expect(again.conflicts).toEqual([]);
    expect((await one('SELECT COUNT(*)::int AS n FROM scripts')).n).toBe(1);
    expect((await one('SELECT COUNT(*)::int AS n FROM script_todos')).n).toBe(1);
    expect((await one('SELECT current_progress AS n FROM script_goals')).n).toBe(3);
  });

  it('keeps the CMS text when both changed it, and still takes a status', async () => {
    const id = String((await createScript(ME, { title: 'T', notes: 'old' })).script.id);
    const { cursor } = await sync(0);
    await updateScript(ME, id, { notes: 'from the web' });
    const both = await sync(cursor, [script('s', { title: 'T', notes: 'from the phone' }, { id, fields: ['notes'] })]);
    expect(both.conflicts).toEqual([{ key: 's', id }]);
    expect(both.items.script[0].notes).toBe('from the web');
    const status = await sync(cursor, [script('s', { title: 'T', notes: 'old', status: 'in_progress' }, { id, fields: ['status'] })]);
    expect(status.conflicts).toEqual([]);
    expect(status.items.script[0]).toMatchObject({ notes: 'from the web', status: 'in_progress' });
  });

  it('passes deletions both ways, but not over someone else’s newer work', async () => {
    const a = String((await createScript(ME, { title: 'A' })).script.id); const b = String((await createScript(ME, { title: 'B' })).script.id);
    const { cursor } = await sync(0);
    await run('DELETE FROM scripts WHERE id = $1', [a]);
    await updateScript(ME, b, { notes: 'new' });
    const r = await sync(cursor, [{ kind: 'script', key: 'b', id: b, deleted: true }]);
    expect(r.deleted).toEqual([{ kind: 'script', id: a }]);
    expect(r.items.script.map((s) => s.notes)).toEqual(['new']);
    const again = await sync(r.cursor, [{ kind: 'script', key: 'b', id: b, deleted: true }]);
    expect(again.deleted).toEqual([{ kind: 'script', id: b }]);
  });

  it('writes a script again that was deleted in the CMS while the phone worked on it', async () => {
    const id = String((await createScript(ME, { title: 'A' })).script.id);
    const { cursor } = await sync(0);
    await run('DELETE FROM scripts WHERE id = $1', [id]);
    const r = await sync(cursor, [script('a', { title: 'A', notes: 'hours of work' }, { id, fields: ['notes'] })]);
    expect((await one('SELECT notes FROM scripts WHERE id = $1', [r.ids[0].id])).notes).toBe('hours of work');
  });

  it('leaves out sleeping scripts, counts them, and gives them when asked', async () => {
    const old = (d) => new Date(Date.now() - d * 86400000).toISOString();
    const r = await sync(0, [script('new'), ...Array.from({ length: 23 }, (_, i) => script(`old${i}`, { status: 'completed', modified_at: old(40 + i), created_at: old(90) }))]);
    expect(r.older).toBe(23);
    expect((await sync(0, [], PHONE2)).items.script.map((s) => s.title)).toEqual(['new']);
    const p1 = await olderScripts(ME); const p2 = await olderScripts(ME, { before: p1.scripts.at(-1).id });
    expect([p1.scripts.length, p1.more, p2.scripts.length, p2.more]).toEqual([20, true, 3, false]);
    expect(new Set([...p1.scripts, ...p2.scripts].map((s) => s.id)).size).toBe(23);
    const { cursor } = await sync(0, [], PHONE2);
    await updateScript(ME, String(p1.scripts[0].id), { notes: 'woken up' });
    expect((await sync(cursor, [], PHONE2)).items.script.map((s) => s.notes)).toEqual(['woken up']);
  });

  it('tells a phone that was away over a month what still exists', async () => {
    const a = String((await createScript(ME, { title: 'A' })).script.id); const b = String((await createScript(ME, { title: 'B' })).script.id);
    const { cursor } = await sync(0);
    await run('DELETE FROM scripts WHERE id = $1', [a]);
    await run("UPDATE script_changes SET changed_at = NOW() - INTERVAL '31 days'");
    await pruneScriptSync(pool);
    const r = await sync(cursor);
    expect(r.deleted).toEqual([]);
    expect(r.existing.script).toEqual([b]);
    expect((await sync(r.cursor)).existing).toBeNull();
  });

  it('never shows an agency’s script before it is approved', async () => {
    const { cursor } = await sync(0);
    const { id } = await one("INSERT INTO scripts (user_id, title, approved_status) VALUES (1, 'Secret', 'draft') RETURNING id");
    expect(await hasNewChanges(ME, cursor, PHONE)).toBe(false);
    expect((await sync(0)).items.script).toEqual([]);
    await run("UPDATE scripts SET approved_status = 'approved' WHERE id = $1", [id]);
    expect((await sync(cursor)).items.script.map((s) => s.title)).toEqual(['Secret']);
  });

  it('never touches another user’s items', async () => {
    const id = String((await createScript(OTHER, { title: 'Theirs' })).script.id);
    const f = String((await one("INSERT INTO script_folders (user_id, name) VALUES (2, 'F') RETURNING id")).id);
    const r = await sync(0, [{ kind: 'script', key: 'x', id, deleted: true }, { kind: 'folder', key: 'f', id: f, data: { name: 'Mine now' } }, script('y', { title: 'Y', folder_id: f }, { id })]);
    expect(r.items.script).toEqual([expect.objectContaining({ title: 'Y', folder_id: null })]);
    expect((await one('SELECT title FROM scripts WHERE id = $1', [id])).title).toBe('Theirs');
    expect((await one('SELECT name FROM script_folders WHERE id = $1', [f])).name).toBe('F');
  });

  it('uses a folder with the same name, and one bad item does not stop the others', async () => {
    const f = String((await one("INSERT INTO script_folders (user_id, name) VALUES (1, 'Movies') RETURNING id")).id);
    const r = await sync(0, [{ kind: 'folder', key: 'f', data: { name: 'movies' } }, script('bad', { title: '' }), script('good', { folder_id: 'key:f' })]);
    expect(r.ids.find((i) => i.key === 'f').id).toBe(f);
    expect(r.rejected).toEqual([{ kind: 'script', key: 'bad', error: 'Title is required.' }]);
    expect(r.items.script.map((s) => s.title)).toEqual(['good']);
  });

  it('sends one change for a deleted category, and lets a whole user be deleted', async () => {
    const c = String((await one("INSERT INTO script_categories (user_id, name, color) VALUES (1, 'C', '#3B82F6') RETURNING id")).id);
    for (const title of ['a', 'b', 'c']) await createScript(ME, { title, category_ids: [c] });
    const { cursor } = await sync(0);
    await run('DELETE FROM script_categories WHERE id = $1', [c]);
    const r = await sync(cursor);
    expect(r.deleted).toEqual([{ kind: 'category', id: c }]);
    expect(r.items.script).toEqual([]);
    await run('DELETE FROM users WHERE id = 1');
    expect((await one('SELECT COUNT(*)::int AS n FROM script_changes WHERE user_id = 1')).n).toBe(0);
  });

  it('recognises a script it already has during a first upload, and only then', async () => {
    const id = String((await createScript(ME, { title: 'A', notes: 'n' })).script.id);
    const r = await sync(0, [script('a', { title: 'A', notes: 'n' }, { match: true }), script('b', { title: 'A', notes: 'n' })]);
    expect(r.ids.find((i) => i.key === 'a').id).toBe(id);
    expect(r.items.script).toHaveLength(2);
  });

  it('refuses a request it cannot read', async () => {
    await expect(sync(-1)).rejects.toMatchObject({ status: 400 });
    await expect(sync(0, [{ kind: 'users', key: 'x' }])).rejects.toMatchObject({ status: 400 });
    await expect(syncScripts(ME, { cursor: 0, device: 'x' })).rejects.toMatchObject({ status: 400 });
  });
});
