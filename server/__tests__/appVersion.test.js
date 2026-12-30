import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { readAppVersion } from '../utils/appVersion.js';

it('reads the build number, and has none without a build or with a broken file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cms-version-'));
  try {
    expect(readAppVersion(dir)).toBeNull();
    fs.writeFileSync(path.join(dir, 'version.json'), '{"build":"1798560000000"}');
    expect(readAppVersion(dir)).toBe('1798560000000');
    fs.writeFileSync(path.join(dir, 'version.json'), '{"build":"x\\r\\ny"}');
    expect(readAppVersion(dir)).toBeNull();
    fs.writeFileSync(path.join(dir, 'version.json'), 'oops');
    expect(readAppVersion(dir)).toBeNull();
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});
