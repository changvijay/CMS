/**
 * Which build of the web app this tab runs, and whether the server has a newer one.
 * The number is written into the HTML page when the app is built (vite.config.ts), and the server names its own in
 * `X-App-Version` on every API answer. It is not in the scripts: they would get new names on every build and be downloaded again.
 */
export const APP_BUILD = (typeof document === 'undefined' ? null : document.querySelector<HTMLMetaElement>('meta[name="app-build"]')?.content) ?? 'dev';

/** Builds are numbered by their time. During a deploy, answers from the old server are not "newer"; a dev build never is behind. */
export const isNewer = (theirs: string | null, mine: string) => /^\d+$/.test(theirs ?? '') && /^\d+$/.test(mine) && Number(theirs) > Number(mine);

let latest: string | null = null;
let writes = 0;
const listeners = new Set<() => void>();

export const newerBuild = () => latest;
export function onNewerBuild(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
/** True while something is being saved, so a reload doesn't cut it off. */
export const isSaving = () => writes > 0;

/** Counts as saving until `work` is done. */
export async function whileSaving<T>(work: Promise<T>): Promise<T> {
  writes += 1;
  try {
    return await work;
  } finally {
    writes -= 1;
  }
}

/** `fetch` for the API: also notices a newer build, and counts what is being saved. */
export async function versionedFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const sent = fetch(input, init);
  const res = await ((init.method ?? 'GET') === 'GET' ? sent : whileSaving(sent));
  const theirs = res.headers?.get('X-App-Version') ?? null;
  if (isNewer(theirs, latest ?? APP_BUILD)) {
    latest = theirs;
    for (const l of listeners) l();
  }
  return res;
}

/** True the first time it is asked for `what` in this tab, so an automatic reload can never loop. */
export function firstTime(key: string, what: string): boolean {
  try {
    if (sessionStorage.getItem(key) === what) return false;
    sessionStorage.setItem(key, what);
    return true;
  } catch {
    return false; // storage blocked: only reload when asked
  }
}
