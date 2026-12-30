import crypto from 'node:crypto';

/** "Deauthorize" and "delete my data" requests that Facebook and Instagram send for a person. */

const TABLE = { facebook: 'facebook_pages', instagram: 'instagram_accounts' };
// Instagram's docs don't say which of its two ids it sends, so both are matched.
const OWNER = { facebook: 'fb_user_id = $1', instagram: '(page_id = $1 OR ig_user_id = $1)' };

/** Checks and reads Meta's signed_request. Returns its payload, or null when no secret matches. */
export function parseSignedRequest(signedRequest, secrets) {
  const [signature, payload, extra] = String(signedRequest ?? '').split('.');
  if (!signature || !payload || extra !== undefined) return null;
  const given = Buffer.from(signature, 'base64url');
  const valid = secrets.some((secret) => {
    const expected = crypto.createHmac('sha256', secret).update(payload).digest();
    return given.length === expected.length && crypto.timingSafeEqual(given, expected);
  });
  if (!valid) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return String(data?.algorithm ?? '').toUpperCase() === 'HMAC-SHA256' && data.user_id ? { ...data, user_id: String(data.user_id) } : null;
  } catch {
    return null;
  }
}

/** Stops using every account this person connected. Nothing is deleted; connecting again clears the mark. */
export async function deauthorize(pool, provider, metaUserId) {
  const { rowCount } = await pool.query(`UPDATE ${TABLE[provider]} SET deauthorized_at = NOW() WHERE ${OWNER[provider]} AND deauthorized_at IS NULL`, [metaUserId]);
  return rowCount;
}

/**
 * Deletes the accounts this person connected and everything stored about them, all or nothing.
 * `deleted` counts what went, by kind. The CMS login and the posts written in the CMS stay: they are not Meta's data.
 */
export async function deleteMetaUserData(pool, provider, metaUserId) {
  const code = crypto.randomBytes(12).toString('hex');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const deleted = {};
    const run = async (label, sql, params) => {
      const { rowCount } = await client.query(sql, params);
      deleted[label] = (deleted[label] ?? 0) + rowCount;
    };
    const { rows: accounts } = await client.query(`SELECT * FROM ${TABLE[provider]} WHERE ${OWNER[provider]} FOR UPDATE`, [metaUserId]);
    if (accounts.length) {
      const ids = accounts.map((a) => a.id);
      const users = [...new Set(accounts.map((a) => a.user_id))];
      const forAccounts = [provider, ids];
      if (provider === 'instagram') {
        await run('auto_reply_activity', 'DELETE FROM automation_events WHERE account_id = ANY($1)', [ids]);
        await run('auto_reply_rules', 'DELETE FROM automation_rules WHERE account_id = ANY($1)', [ids]);
      }
      await run('daily_statistics', `DELETE FROM ${provider === 'facebook' ? 'fb_daily_metrics' : 'ig_daily_metrics'} WHERE account_id = ANY($1)`, [ids]);
      await run('post_statistics', 'DELETE FROM media_snapshots WHERE platform = $1 AND account_id = ANY($2)', forAccounts);
      await run('video_ai_reports', 'DELETE FROM video_ai_reports WHERE platform = $1 AND account_id = ANY($2)', forAccounts);
      await run('cancelled_scheduled_posts',
        `UPDATE post_targets SET status = 'failed', next_attempt_at = NULL, error_code = 410, error_message = 'The account was removed by a data deletion request.', updated_at = NOW()
          WHERE platform = $1 AND account_id = ANY($2) AND status IN ('pending', 'scheduled')`, forAccounts);
      await run('published_post_links', `UPDATE post_targets SET external_id = NULL, permalink = NULL WHERE platform = $1 AND account_id = ANY($2) AND external_id IS NOT NULL`, forAccounts);
      await run('sign_in_logs', 'DELETE FROM oauth_log WHERE platform = $1 AND user_id = ANY($2)', [provider, users]);
      await run('connected_accounts', `DELETE FROM ${TABLE[provider]} WHERE id = ANY($1)`, [ids]);

      // Alerts are stored per Page / Instagram account, so they stay while someone else still has it connected.
      const metaIds = [...new Set(accounts.flatMap((a) => [a.page_id, provider === 'instagram' ? a.ig_user_id : null]).filter(Boolean))];
      const { rows: shared } = await client.query(
        provider === 'facebook' ? 'SELECT page_id AS id FROM facebook_pages WHERE page_id = ANY($1)'
          : 'SELECT unnest(ARRAY[page_id, ig_user_id]) AS id FROM instagram_accounts WHERE page_id = ANY($1) OR ig_user_id = ANY($1)', [metaIds]);
      const gone = metaIds.filter((id) => !shared.some((s) => s.id === id));
      await run('health_alerts', 'DELETE FROM account_health_events WHERE platform = $1 AND source_id = ANY($2)', [provider, gone]);
      await run('daily_checks', 'DELETE FROM account_daily_checks WHERE platform = $1 AND source_id = ANY($2)', [provider, gone]);
      await run('agency_unmapped_accounts', 'DELETE FROM agency_unmapped_accounts WHERE platform = $1 AND source_id = ANY($2)', [provider, gone]);
      await run('policy_events', 'DELETE FROM account_policy_events WHERE source_id = ANY($1)', [gone]);
      if (provider === 'facebook') await run('page_status', 'DELETE FROM page_integrity_status WHERE page_id = ANY($1)', [gone]);
    }
    await client.query('INSERT INTO data_deletion_requests (confirmation_code, provider, status, deleted) VALUES ($1,$2,$3,$4)',
      [code, provider, accounts.length ? 'completed' : 'nothing_found', JSON.stringify(deleted)]);
    await client.query('COMMIT');
    return { code, deleted };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
