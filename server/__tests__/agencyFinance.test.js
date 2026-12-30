import { describe, expect, it } from 'vitest';
import { readMemberInput } from '../routes/agency.js';
import { editScriptMoney, readExpense, readMoney } from '../services/agencyFinance.js';
import { mine, seen } from '../services/agencyScripts.js';

const FIN = { id: '7', role: 'finance', memberId: '9', producerId: null, person: 'Fay' };
const TODAY = '2026-12-28';
const refused = (body, kind = 'month') => { try { readMoney(body, kind, TODAY); return false; } catch (err) { return err.status === 400; } };

describe('the finance role', () => {
  it('can be given, and reads every client’s scripts', () => {
    expect(readMemberInput({ role: 'finance' }, false).values).toEqual({ role: 'finance' });
    expect(mine(FIN)).toBe(mine({ id: '7', role: 'admin' }));
    expect(seen(FIN)).toBe(seen({ id: '7', role: 'admin' }));
  });
});

describe('amounts', () => {
  it('are whole rupees with a real date', () => {
    expect(readMoney({ month: '2026-11', amount: 20000, received: [{ amount: 8000, date: '2026-12-20' }, { amount: 12000, date: '2026-12-03' }] }, 'month', TODAY))
      .toEqual({ month: '2026-11-01', amount: 20000, received: [{ amount: 12000, date: '2026-12-03' }, { amount: 8000, date: '2026-12-20' }] });
    expect(readMoney({ amount: null }, 'script', TODAY)).toEqual({ amount: null });
    for (const amount of [null, 0, -1, 1.5, '5', 1e9]) expect(refused({ amount })).toBe(true);
    for (const r of [{ amount: 5 }, { amount: 5, date: '2026-12-29' }, { amount: 0, date: TODAY }, null]) expect(refused({ received: [r] })).toBe(true);
    for (const month of ['2026-13', '2026-1', 'x', null]) expect(refused({ month })).toBe(true);
  });

  it('of an expense need a kind and a day up to today; client and script are optional', () => {
    expect(readExpense({ amount: 1500, what: 'travel', spent_on: TODAY, note: ' fuel ', user_id: null, script_id: '7' }, TODAY)).toEqual({ amount: 1500, what: 'travel', spent_on: TODAY, note: 'fuel', user_id: null, script_id: '7' });
    for (const bad of [{ amount: null }, { amount: 0 }, { amount: '5' }, { what: 'gold' }, { spent_on: '2026-12-29' }, { spent_on: null }, { note: 'x'.repeat(501) }, { user_id: 'x' }]) expect(() => readExpense(bad, TODAY)).toThrow();
  });

  it('are never overwritten when someone else saved first, or received beyond what is due', async () => {
    const row = { id: '1', updated_at: new Date('2026-12-28T10:00:00Z'), amount: 6000, received: [{ amount: 2500, date: TODAY }] };
    const writes = [];
    const db = { query: async (sql) => { if (/^(UPDATE|DELETE)/.test(sql.trim())) writes.push(sql); return { rows: sql.startsWith('SELECT') ? [row] : [] }; }, release() {} };
    const pool = { connect: async () => db };
    await expect(editScriptMoney(pool, FIN, '1', { amount: 7000, version: '2026-12-28T09:00:00Z' }, TODAY)).rejects.toMatchObject({ status: 409 });
    await expect(editScriptMoney(pool, FIN, '1', { amount: 2000, version: '2026-12-28T10:00:00Z' }, TODAY)).rejects.toMatchObject({ status: 400 });
    await expect(editScriptMoney(pool, FIN, '1', { amount: null, version: '2026-12-28T10:00:00Z' }, TODAY)).rejects.toMatchObject({ status: 400 });
    expect(writes).toHaveLength(0);
    await editScriptMoney(pool, FIN, '1', { amount: 7000, version: '2026-12-28T10:00:00Z' }, TODAY);
    expect(writes).toHaveLength(1);
  });
});
