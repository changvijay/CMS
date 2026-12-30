/**
 * How many automatic DMs each Instagram account sent, month by month (India time).
 * The numbers come from the detailed log (automation_events), which is kept for 90 days; every night they are saved in
 * auto_dm_months, which is kept for 12 months. So the current numbers are always live and old ones survive the log.
 */
export const LOG_DAYS = 90;
export const KEEP_MONTHS = 12;

const THIS_MONTH = "date_trunc('month', NOW() AT TIME ZONE 'Asia/Kolkata')";
const OLDEST_MONTH = `(${THIS_MONTH} - INTERVAL '${KEEP_MONTHS - 1} months')::date`;
/** A rule with DMs switched off only answers in public; that is not a DM. */
const PUBLIC_ONLY = '(message_id IS NULL AND message_text IS NULL AND public_reply_text IS NOT NULL)';

const FROM_LOG = `
  SELECT account_id, date_trunc('month', created_at AT TIME ZONE 'Asia/Kolkata')::date AS month,
         COUNT(*) FILTER (WHERE status = 'sent' AND NOT ${PUBLIC_ONLY})::int AS sent,
         COUNT(*) FILTER (WHERE status = 'failed')::int AS failed
    FROM automation_events WHERE status IN ('sent', 'failed') GROUP BY 1, 2`;

/** Saved and live numbers together. The larger one wins: a month half out of the log would otherwise shrink. */
const COUNTS = `
  SELECT account_id, month, MAX(sent)::int AS sent, MAX(failed)::int AS failed
    FROM (SELECT account_id, month, sent, failed FROM auto_dm_months UNION ALL ${FROM_LOG}) both_
   WHERE month >= ${OLDEST_MONTH} GROUP BY 1, 2`;

/** The 12 months shown, oldest first, as YYYY-MM. */
async function monthList(db) {
  const { rows } = await db.query(`SELECT to_char(${THIS_MONTH} - n * INTERVAL '1 month', 'YYYY-MM') AS m FROM generate_series(${KEEP_MONTHS - 1}, 0, -1) n`);
  return rows.map((r) => r.m);
}

async function accountCounts(db, userId) {
  const { rows } = await db.query(
    `SELECT a.id, a.user_id, a.page_name AS name, u.username,
            COALESCE(json_object_agg(to_char(c.month, 'YYYY-MM'), json_build_object('sent', c.sent, 'failed', c.failed)) FILTER (WHERE c.month IS NOT NULL), '{}') AS months
       FROM instagram_accounts a JOIN users u ON u.id = a.user_id LEFT JOIN (${COUNTS}) c ON c.account_id = a.id
      WHERE $1::bigint IS NULL OR a.user_id = $1 GROUP BY a.id, u.username ORDER BY u.username, a.page_name, a.id`, [userId]);
  return rows;
}

const shape = ({ id, name, months }) => ({ id: String(id), name, months });

export async function countsForUser(db, userId) {
  const months = await monthList(db);
  return { months, accounts: (await accountCounts(db, userId)).map(shape) };
}

/** Every user who has an Instagram account, with their accounts. For the owner only. */
export async function countsForAllUsers(db) {
  const months = await monthList(db);
  const users = new Map();
  for (const row of await accountCounts(db, null)) {
    const id = String(row.user_id);
    if (!users.has(id)) users.set(id, { id, name: row.username, accounts: [] });
    users.get(id).accounts.push(shape(row));
  }
  return { months, users: [...users.values()] };
}

/** Nightly: saves the months, then drops log rows over 90 days old and months over 12 months old. All or nothing. */
export async function tidyAutoDms(pool) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO auto_dm_months (account_id, month, sent, failed) ${FROM_LOG}
       ON CONFLICT (account_id, month) DO UPDATE SET sent = GREATEST(auto_dm_months.sent, EXCLUDED.sent),
         failed = GREATEST(auto_dm_months.failed, EXCLUDED.failed), updated_at = NOW()`);
    const log = await client.query(`DELETE FROM automation_events WHERE created_at < NOW() - INTERVAL '${LOG_DAYS} days'`);
    const months = await client.query(`DELETE FROM auto_dm_months WHERE month < ${OLDEST_MONTH}`);
    await client.query('COMMIT');
    if (log.rowCount || months.rowCount) console.log(`Auto DMs: removed ${log.rowCount} old log rows and ${months.rowCount} old months.`);
    return { log: log.rowCount, months: months.rowCount };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
