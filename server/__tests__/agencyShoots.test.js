import { describe, expect, it } from 'vitest';
import { addShoot, editShoot, listShoots, readShootInput, scriptsToShoot } from '../services/agencyShoots.js';

const PRODUCER = { id: '7', role: 'producer', memberId: '3', person: 'Pia' };
const WRITER = { id: '7', role: 'writer', memberId: '4', producerId: '3', person: 'Wim' };
const CAMERA = { id: '7', role: 'cameraman', memberId: '5', producerId: '3', person: 'Cam' };

function fakePool(status = 'scheduled') {
  const log = [];
  const query = async (sql, params = []) => {
    log.push({ sql: sql.trim(), params });
    return { rows: sql.includes('FOR UPDATE OF sh') ? [{ user_id: '12', cameraman_id: '5', status }] : [] };
  };
  return { log, query, connect: async () => ({ query, release() {} }) };
}

describe('agency shoots', () => {
  it('checks the plan and the report', () => {
    const read = (body, isNew) => readShootInput(body, ['shoot_date', 'start_time', 'footage_links', 'status', 'script_ids'], isNew);
    expect(read({}, true).error).toMatch(/date/);
    expect(read({ shoot_date: '2026-02-30' }).error).toMatch(/date/);
    expect(read({ start_time: '25:00' }).error).toMatch(/time/);
    expect(read({ status: 'lost' }).error).toMatch(/status/);
    expect(read({ script_ids: ['1; DROP'] }).error).toMatch(/scripts/);
    for (const bad of ['javascript:alert(1)', 'drive.google.com/x', 'file:///etc']) expect(read({ footage_links: [bad] }).error).toMatch(/https/);
    expect(read({ footage_links: [' https://a.b/1 ', '', 'https://a.b/1'] }).values).toEqual({ footage_links: ['https://a.b/1'] });
  });

  it('shows a cameraman only their own shoots, and a writer none', async () => {
    const pool = fakePool();
    await listShoots(pool, CAMERA, { today: '2026-12-28' });
    for (const { sql, params } of pool.log) {
      expect(sql).toContain('sh.cameraman_id = $2');
      expect(params.slice(0, 2)).toEqual(['7', '5']);
    }
    const other = fakePool();
    await listShoots(other, WRITER, { today: '2026-12-28' });
    for (const { sql } of other.log) expect(sql).toContain('sh.agency_id = $1 AND FALSE');
  });

  it('lets a cameraman report, but not plan or cancel', async () => {
    expect((await addShoot(fakePool(), CAMERA, { user_id: '12', shoot_date: '2026-12-30' })).status).toBe(403);
    expect(await scriptsToShoot(fakePool(), CAMERA, '12')).toBeNull();
    expect((await editShoot(fakePool(), CAMERA, '9', { place: 'x', cameraman_id: '6' })).error).toBe('Nothing to change.');
    expect((await editShoot(fakePool(), CAMERA, '9', { status: 'cancelled' })).status).toBe(403);
    expect((await editShoot(fakePool('cancelled'), CAMERA, '9', { status: 'completed' })).status).toBe(409);
    const pool = fakePool();
    expect(await editShoot(pool, CAMERA, '9', { remarks: 'done', place: 'x' })).toEqual({ ok: true });
    expect(pool.log.find((q) => q.sql.startsWith('UPDATE agency_shoots')).sql).not.toContain('place');
  });

  it('refuses a cameraman of another team', async () => {
    expect((await editShoot(fakePool(), PRODUCER, '9', { cameraman_id: '6' })).status).toBe(400);
  });
});
