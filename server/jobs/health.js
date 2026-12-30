import { getAllFacebookPages, getAllInstagramAccounts, isDbReady, pool } from '../db.js';
import { CHECK_DAYS } from '../services/accountChecks.js';
import { checkCopyright, checkMissingMedia } from '../services/instagramHealth.js';
import { refreshPageIntegrity } from '../services/pageIntegrity.js';

const ORPHAN_DAYS = 30;

/** Alerts of accounts nobody has connected any more are dropped after a while (they have no foreign key). */
export async function pruneHealth(db = pool) {
  const orphan = (id) => `created_at < NOW() - INTERVAL '${ORPHAN_DAYS} days'
    AND NOT EXISTS (SELECT 1 FROM facebook_pages p WHERE p.page_id = ${id})
    AND NOT EXISTS (SELECT 1 FROM instagram_accounts a WHERE a.page_id = ${id} OR a.ig_user_id = ${id})`;
  await db.query(`DELETE FROM account_health_events e WHERE ${orphan('e.source_id')}`);
  await db.query(`DELETE FROM account_policy_events e WHERE ${orphan('e.source_id')}`);
  await db.query('DELETE FROM account_daily_checks WHERE check_date < CURRENT_DATE - $1::int', [CHECK_DAYS]);
  await db.query('DELETE FROM page_integrity_status s WHERE NOT EXISTS (SELECT 1 FROM facebook_pages p WHERE p.page_id = s.page_id)');
}

/** Nightly: every Page's integrity status, then missing posts and copyright matches of every Instagram account. */
export async function runHealthJob(today) {
  if (!isDbReady()) return;
  for (const page of await getAllFacebookPages()) {
    try {
      const r = await refreshPageIntegrity(pool, page);
      console.log(`Health facebook#${page.id}: ${r.status ?? r.error}`);
    } catch (err) {
      console.warn(`Health facebook#${page.id} failed: ${err.message}`);
    }
  }
  for (const account of await getAllInstagramAccounts()) {
    try {
      const missing = await checkMissingMedia(pool, account, { today });
      const copyright = await checkCopyright(pool, account);
      console.log(`Health instagram#${account.id}: missing ${JSON.stringify(missing)}, copyright ${JSON.stringify(copyright)}`);
    } catch (err) {
      console.warn(`Health instagram#${account.id} failed: ${err.message}`);
    }
  }
  await pruneHealth();
}
