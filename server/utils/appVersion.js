import fs from 'node:fs';
import path from 'node:path';

/** The number of the web build in `dist` (written by vite.config.ts), or null when there is none. */
export function readAppVersion(distPath) {
  try {
    const { build } = JSON.parse(fs.readFileSync(path.join(distPath, 'version.json'), 'utf8'));
    return /^\d+$/.test(build) ? build : null;
  } catch {
    return null;
  }
}
