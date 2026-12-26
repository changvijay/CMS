import { igGet } from './instagramApi.js';
import { resolveHealthEvents, saveHealthEvent } from './healthEvents.js';

/** Instagram has no health webhook, so these are our own checks: missing posts, copyright matches and publishing refusals. */

const MAX_LOOKUPS = 25;
const COPYRIGHT_DAYS = 7;
const igId = (account) => String(account.ig_user_id || account.page_id);

/** "Object does not exist": the only answer that means a post is gone. Token, limit and outage errors have other codes. */
export const isGone = (error) => Number(error?.code) === 100 && Number(error?.subcode) === 33;

/**
 * Compares saved posts with what Instagram lists now. A post is reported once it was missing on two different nights.
 * Instagram does not say why: deleted, archived and removed by Meta can look the same.
 */
export async function checkMissingMedia(pool, account, { today, get = igGet }) {
  const live = await get(account, 'me/media', { fields: 'id,timestamp', limit: 100 });
  if (live.error || !Array.isArray(live.data?.data)) return { skipped: live.error?.message || 'no list' };
  const liveIds = new Set(live.data.data.map((m) => String(m.id)));
  // With more posts than one list holds, only posts as new as the oldest listed one can be judged.
  const oldest = live.data.paging?.next ? Math.min(...live.data.data.map((m) => new Date(m.timestamp).getTime()).filter(Number.isFinite)) : -Infinity;

  const sourceId = igId(account);
  const { rows: saved } = await pool.query(
    `SELECT DISTINCT ON (media_id) media_id, title, media_type, permalink, published_at, captured_on::text AS last_seen
       FROM media_snapshots WHERE platform = 'instagram' AND account_id = $1 AND media_type IS DISTINCT FROM 'STORY'
      ORDER BY media_id, captured_on DESC`, [account.id]);
  const { rows: known } = await pool.query(
    `SELECT id, event_key, status, details->>'first_missing' AS first_missing FROM account_health_events WHERE source = 'missing_media' AND source_id = $1`, [sourceId]);
  const event = new Map(known.map((k) => [k.event_key, k]));
  const isBack = async (id) => {
    const e = event.get(id);
    if (e?.status === 'pending') await pool.query('DELETE FROM account_health_events WHERE id = $1', [e.id]);
    else if (e?.status === 'open') await resolveHealthEvents(pool, { source: 'missing_media', sourceId, contentId: id });
  };

  for (const id of liveIds) await isBack(id);
  const candidates = saved
    .filter((m) => !liveIds.has(m.media_id) && event.get(m.media_id)?.status !== 'open' && new Date(m.published_at ?? 0).getTime() >= oldest)
    .sort((a, b) => new Date(b.published_at ?? 0) - new Date(a.published_at ?? 0))
    .slice(0, MAX_LOOKUPS);

  let reported = 0;
  for (const m of candidates) {
    const direct = await get(account, m.media_id, { fields: 'id' });
    if (!direct.error) { await isBack(m.media_id); continue; }
    if (!isGone(direct.error)) continue;
    const e = event.get(m.media_id);
    if (!e) {
      await saveHealthEvent(pool, {
        source: 'missing_media', platform: 'instagram', sourceId, igUserId: sourceId, key: m.media_id, type: 'post_missing', status: 'pending',
        message: 'This post is no longer available on Instagram. It may have been deleted, archived or removed by Instagram.',
        contentId: m.media_id, permalink: m.permalink,
        details: { first_missing: today, last_seen: m.last_seen, title: (m.title || '').slice(0, 200), media_type: m.media_type },
      });
    } else if (e.status === 'resolved') { // it came back once and is gone again: start counting nights afresh
      await pool.query(`UPDATE account_health_events SET status = 'pending', resolved_at = NULL, event_time = NOW(), details = details || $2::jsonb WHERE id = $1`,
        [e.id, JSON.stringify({ first_missing: today, last_seen: m.last_seen })]);
    } else if (e.first_missing < today) {
      await pool.query(`UPDATE account_health_events SET status = 'open' WHERE id = $1`, [e.id]);
      reported += 1;
    }
  }
  return { checked: candidates.length, reported };
}

/** The answer of a copyright check, or null while there is none. Instagram nests it differently on containers and posts. */
export function copyrightMatch(info) {
  const check = info?.status && typeof info.status === 'object' ? info.status : info;
  if (!check || check.matches_found === undefined) return null;
  return { matched: check.matches_found === true, matches: (Array.isArray(info.copyright_matches) ? info.copyright_matches : []).slice(0, 10) };
}

export function saveCopyrightAlert(pool, account, { mediaId, permalink = null, matches = [] }) {
  const sourceId = igId(account);
  return saveHealthEvent(pool, {
    source: 'copyright', platform: 'instagram', sourceId, igUserId: sourceId, key: String(mediaId), type: 'copyright_match',
    message: 'Instagram found content in this video that may belong to someone else.', contentId: String(mediaId), permalink, details: { matches },
  });
}

/** Asks Instagram about the videos of the last week. Stops at the first refusal: then the account type does not support it. */
export async function checkCopyright(pool, account, { get = igGet } = {}) {
  const { rows } = await pool.query(
    `SELECT DISTINCT ON (media_id) media_id, permalink FROM media_snapshots
      WHERE platform = 'instagram' AND account_id = $1 AND media_type IN ('REEL', 'VIDEO') AND published_at > NOW() - ($2 || ' days')::interval
      ORDER BY media_id, captured_on DESC`, [account.id, String(COPYRIGHT_DAYS)]);
  let found = 0;
  for (const m of rows) {
    const r = await get(account, m.media_id, { fields: 'copyright_check_information' });
    if (r.error && isGone(r.error)) continue;
    if (r.error) return { found, skipped: r.error.message };
    const result = copyrightMatch(r.data?.copyright_check_information);
    if (result?.matched && (await saveCopyrightAlert(pool, account, { mediaId: m.media_id, permalink: m.permalink, matches: result.matches }))) found += 1;
  }
  return { found };
}

const REFUSALS = {
  2207050: { type: 'account_restricted', message: 'Instagram refused to publish because the account is restricted, inactive or needs a check. Open the Instagram app and follow its steps.' },
  2207051: { type: 'spam_suspected', message: 'Instagram refused to publish because it suspects spam. If this is a mistake, report it in the Instagram app.' },
};

/** Which account problem a failed publish points to, or null for ordinary failures. */
export function publishRefusal(err) {
  // A container that failed processing only mentions the subcode in its text.
  const subcode = REFUSALS[err?.subcode] ? err.subcode : String(err?.message ?? '').match(/\b220705[01]\b/)?.[0];
  return REFUSALS[subcode] ? { ...REFUSALS[subcode], subcode: Number(subcode) } : Number(err?.code) === 25 ? { ...REFUSALS[2207050], subcode: null } : null;
}

/** Records what publishing one target says about the account's health. Never throws: publishing must not depend on it. */
export async function notePublishResult(pool, target, account, { error = null, result = null } = {}) {
  if (target.platform !== 'instagram' || !account) return;
  try {
    const sourceId = igId(account);
    if (error) {
      const refusal = publishRefusal(error);
      if (!refusal) return;
      await saveHealthEvent(pool, {
        source: 'publish_error', platform: 'instagram', sourceId, igUserId: sourceId, key: `${refusal.type}:${target.id}:${target.attempts}`,
        type: refusal.type, message: refusal.message, details: { code: Number(error.code) || null, subcode: refusal.subcode, error: error.message, post_target_id: target.id },
      });
      return;
    }
    await resolveHealthEvents(pool, { source: 'publish_error', sourceId }); // it published, so the refusal is over
    if (result?.copyright?.matched) await saveCopyrightAlert(pool, account, { mediaId: result.externalId, permalink: result.permalink, matches: result.copyright.matches });
  } catch (err) {
    console.warn(`Health note for post target ${target.id} failed: ${err.message}`);
  }
}
