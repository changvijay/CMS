import { beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetAgencyData, loadRemembered, rememberAgencyData } from './useAgencyData';

beforeEach(forgetAgencyData);

describe('agency data kept in memory', () => {
  it('asks once per key until it is forgotten', async () => {
    const load = vi.fn(async () => 'x');
    await Promise.all([loadRemembered('a', load), loadRemembered('a', load)]);
    await loadRemembered('a', load);
    expect(load).toHaveBeenCalledTimes(1);
    forgetAgencyData();
    await loadRemembered('a', load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('uses what came along with another answer, and tries again after a failure', async () => {
    const load = vi.fn(async () => 'x');
    rememberAgencyData('b', 'seeded');
    expect(await loadRemembered('b', load)).toBe('seeded');
    expect(load).not.toHaveBeenCalled();
    await expect(loadRemembered('c', () => Promise.reject(new Error('no')))).rejects.toThrow('no');
    expect(await loadRemembered('c', load)).toBe('x');
  });
});
