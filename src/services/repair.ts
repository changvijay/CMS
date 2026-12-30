import { APP_BUILD, firstTime } from './appVersion';
import { clearAll } from './persistCache';
import { saveAgencyProfile } from './agency';

const KEY = 'repairedBuild';

/** Whether the automatic repair hasn't been used yet in this tab, for this build. */
export function canRepair(): boolean {
  try { return sessionStorage.getItem(KEY) !== APP_BUILD; } catch { return false; }
}

/** Deletes the saved copies of server data and loads the app again. The sign-in and personal choices stay. */
export async function repairAndReload() {
  firstTime(KEY, APP_BUILD);
  saveAgencyProfile(null); // asked again from the server
  // A browser that never answers must not keep the user on a broken page.
  await Promise.race([clearAll(), new Promise((r) => setTimeout(r, 2000))]);
  window.location.reload();
}
