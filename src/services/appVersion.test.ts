import { afterEach, expect, it, vi } from 'vitest';
import { menuOf } from '../components/menuOf';
import { isNewer, isSaving, newerBuild, versionedFetch } from './appVersion';
import { splitByBuild, type PersistedEntry } from './persistCache';

afterEach(() => vi.unstubAllGlobals());

it('knows a newer build from an older, equal, missing or dev one', () => {
  expect(isNewer('200', '100')).toBe(true);
  for (const [theirs, mine] of [['100', '200'], ['100', '100'], [null, '100'], ['200', 'dev'], ['200', 'dev-1'], ['', '1']] as const) expect(isNewer(theirs, mine)).toBe(false);
});

it('uses saved data of this build only', () => {
  const entry = (key: string, build?: string) => ({ id: key, key, owner: '1', data: {}, at: 1, build }) as PersistedEntry;
  const { mine, others } = splitByBuild([entry('a', '1'), entry('b', '2'), entry('c')], '2');
  expect(mine.map((e) => e.key)).toEqual(['b']);
  expect(others.map((e) => e.key)).toEqual(['a', 'c']);
});

it('is saving while a write runs, also when it fails, and not for a read', async () => {
  let fail!: (e: Error) => void;
  vi.stubGlobal('fetch', vi.fn(() => new Promise((_, reject) => { fail = reject; })));
  const save = versionedFetch('/api/x', { method: 'POST' });
  expect(isSaving()).toBe(true);
  fail(new Error('offline'));
  await expect(save).rejects.toThrow('offline');
  expect(isSaving()).toBe(false);
  void versionedFetch('/api/x').catch(() => {});
  expect(isSaving()).toBe(false);
  fail(new Error('offline'));
  expect(newerBuild()).toBeNull();
});

it('tells which menu a page is in', () => {
  expect([menuOf('/publish'), menuOf('/publish/7'), menuOf('/agency/team/clients/1'), menuOf('/agency/scripts'), menuOf('/')]).toEqual(['publish', 'publish', 'agency/team', 'agency/scripts', '']);
});
