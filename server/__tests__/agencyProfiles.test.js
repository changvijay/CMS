import { describe, expect, it } from 'vitest';
import { readClientInput, readMemberInput } from '../routes/agency.js';
import { addFeedback, addRemark, clientsOf, loadMember, showRemark } from '../services/agencyProfiles.js';

const ADMIN = { id: '7', role: 'admin', person: 'Acme' };
const PRODUCER = { id: '7', role: 'producer', memberId: '3', person: 'Pia' };
const WRITER = { id: '7', role: 'writer', memberId: '4', producerId: '3', person: 'Wim' };
const CAMERA = { id: '7', role: 'cameraman', memberId: '5', producerId: '3', person: 'Cam' };

/** One employee: Wim (4), in the team of producer 3. */
function fakePool() {
  const log = [];
  return { log, query: async (sql, params = []) => {
    log.push({ sql, params });
    if (sql.startsWith('SELECT id::text AS id, full_name, role')) return { rows: String(params[1]) === '4' ? [{ id: '4', full_name: 'Wim', role: 'writer', producer_id: '3' }] : String(params[1]) === '3' ? [{ id: '3', full_name: 'Pia', role: 'producer', producer_id: null }] : [] };
    return { rows: sql.startsWith('INSERT') ? [{ id: '1' }] : [] };
  } };
}

describe('employee remarks', () => {
  it('are written by the admin and the employee’s producer only', async () => {
    expect(await addRemark(fakePool(), ADMIN, '4', { text: ' good ' })).toEqual({ id: '1' });
    expect(await addRemark(fakePool(), PRODUCER, '4', { text: 'good' })).toEqual({ id: '1' });
    expect(await addRemark(fakePool(), { ...PRODUCER, memberId: '9' }, '4', { text: 'x' })).toBeNull();
    await expect(addRemark(fakePool(), WRITER, '4', { text: 'x' })).rejects.toMatchObject({ status: 403 });
    await expect(addRemark(fakePool(), PRODUCER, '3', { text: 'x' })).rejects.toMatchObject({ status: 403 });
    await expect(addRemark(fakePool(), ADMIN, '4', { text: '  ' })).rejects.toMatchObject({ status: 400 });
  });

  it('reach the employee only once they are shown', async () => {
    const notes = async (who, id) => { const pool = fakePool(); await loadMember(pool, who, id, '2026-12-28'); return pool.log.find((q) => q.sql.includes('FROM agency_notes')).sql; };
    expect(await notes(WRITER, 'me')).toContain('AND shown');
    expect(await notes(PRODUCER, 'me')).toContain('AND shown');
    expect(await notes(PRODUCER, '4')).not.toContain('AND shown');
    expect(await loadMember(fakePool(), CAMERA, '4', '2026-12-28')).toBeNull();
    expect(await loadMember(fakePool(), ADMIN, 'me', '2026-12-28')).toBeNull();
  });

  it('are shown by their writer or the admin', async () => {
    const pool = fakePool();
    await showRemark(pool, PRODUCER, '1', true);
    expect(pool.log[0].sql).toContain('n.author_id = 3');
    await showRemark(pool, ADMIN, '1', true);
    expect(pool.log[1].sql).not.toContain('author_id');
    expect(await showRemark(pool, WRITER, '1', true)).toBeNull();
    expect(pool.log).toHaveLength(2);
    await expect(showRemark(pool, ADMIN, '1', 'yes')).rejects.toMatchObject({ status: 400 });
  });
});

describe('client feedback', () => {
  it('is open to everyone who works with the client', async () => {
    expect(clientsOf(ADMIN)).not.toContain('AND');
    expect(clientsOf(WRITER)).toContain('c.producer_id = 3');
    expect(clientsOf(CAMERA)).toContain('x.cameraman_id = 5');
    expect(clientsOf({ ...WRITER, producerId: null })).toContain('AND FALSE');
    expect(clientsOf({ id: '7', role: 'guest' })).toContain('AND FALSE');
    for (const who of [ADMIN, PRODUCER, WRITER, CAMERA]) expect(await addFeedback(fakePool(), who, '12', { text: 'ok' })).toEqual({ id: '1' });
  });
});

it('takes only female or male as a picture', () => {
  expect(readMemberInput({ gender: 'female' }, false).values).toEqual({ gender: 'female' });
  expect(readClientInput({ gender: 'male', producer_id: '' }).values).toEqual({ gender: 'male', producer_id: null });
  expect(readClientInput({ see_health: true, see_changes: false }).values).toEqual({ see_health: true, see_changes: false });
  for (const wrong of [{ gender: 'x' }, { producer_id: '1 OR 1' }, { see_health: 'true' }, { see_changes: 1 }, {}]) expect(readClientInput(wrong).error).toBeTruthy();
});
