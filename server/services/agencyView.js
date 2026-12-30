/**
 * Turns account health into plain sentences for an agency. Only what is written here leaves the server:
 * no Meta codes, error texts, ids of CMS users or tokens.
 */

const RECENT_MS = 30 * 24 * 60 * 60 * 1000;
const humanize = (code) => {
  const text = String(code ?? '').replace(/[_-]+/g, ' ').trim().toLowerCase();
  return text ? text[0].toUpperCase() + text.slice(1) : '';
};
const httpsOnly = (url) => (/^https:\/\//i.test(String(url ?? '')) ? String(url) : null);
const iso = (v) => { const d = v ? new Date(v) : null; return d && !Number.isNaN(d.getTime()) ? d.toISOString() : null; };

const OPEN_QUALITY = 'Open the Page on Facebook, go to Page quality, and follow the steps or ask for a review.';
/** type -> [what is wrong, what to do next] */
const PROBLEMS = {
  page_publish: ['The Page can’t publish posts', OPEN_QUALITY],
  page_read_only: ['The Page is read-only, so nothing can be posted or changed', OPEN_QUALITY],
  page_messaging: ['The Page can’t send messages', OPEN_QUALITY],
  page_messaging_api: ['The Page can’t send messages from connected apps', `Reply from the Facebook inbox for now. ${OPEN_QUALITY}`],
  suspended: ['Facebook suspended this Page', OPEN_QUALITY],
  restriction: ['Facebook restricted a feature of this Page', OPEN_QUALITY],
  messenger_warning: ['Facebook sent a warning about the Page’s messages', 'Check recent automatic replies and stop any that look like spam.'],
  messenger_blocked: ['Facebook blocked the Page from sending messages', `Pause automatic replies. ${OPEN_QUALITY}`],
  account_restricted: ['Instagram refused to publish because the account is restricted or needs a check', 'Open the Instagram app and follow any steps it shows.'],
  spam_suspected: ['Instagram refused to publish because it suspected spam', 'Wait a day before posting again. If it is a mistake, report it in the Instagram app.'],
  post_missing: ['A post is no longer on Instagram', 'Ask the account owner if they deleted or archived it. If not, check Account Status in the Instagram app.'],
  copyright_match: ['A video may contain content that belongs to someone else', 'Check the music and clips in the video. Replace them if you don’t have the rights.'],
  content_removed: ['A post was removed from the Page', 'Ask the Page owner if they removed it. If not, check Page quality on Facebook.'],
  content_hidden: ['A post was hidden on the Page', 'Ask the Page owner if they hid it. If not, check Page quality on Facebook.'],
  video_blocked: ['Facebook blocked a video', 'Open the video on Facebook to see why, and ask for a review if it is a mistake.'],
  video_muted: ['Facebook muted a video', 'The sound may belong to someone else. Replace the music or ask for a review.'],
};
const HISTORY = {
  restriction_lifted: 'A restriction on the Page was lifted',
  content_unhidden: 'A hidden post is visible again',
  video_unblocked: 'Facebook unblocked a video',
  status: 'Facebook updated the Page’s status',
  warning: PROBLEMS.messenger_warning[0],
  block: PROBLEMS.messenger_blocked[0],
  unblock: 'The Page can send messages again',
};
/** Reasons that carry Meta's own explanation; the text of every other message is ours and already covered above. */
const META_WORDS = new Set(['page_publish', 'page_read_only', 'page_messaging', 'page_messaging_api', 'restriction', 'messenger_warning', 'messenger_blocked']);

function problem(reason, isViolation) {
  const known = PROBLEMS[reason.type];
  const [title, next] = known ?? (isViolation
    ? [`Facebook says the Page broke a rule: ${humanize(reason.type) || 'not named'}`, OPEN_QUALITY]
    : [`Facebook restricted: ${humanize(String(reason.type).replace(/^page_/, '')) || 'a feature'}`, OPEN_QUALITY]);
  return {
    title, next,
    meta_says: (!known || META_WORDS.has(reason.type)) && reason.message ? String(reason.message).slice(0, 500) : null,
    // The link of a missing post only opens an error page.
    link: reason.type === 'post_missing' ? null : httpsOnly(reason.permalink),
    post: reason.content_title ? String(reason.content_title).slice(0, 120) : null, rule_link: httpsOnly(reason.url), since: iso(reason.since),
  };
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** Fewer posts than on an earlier day. Left out when the missing post is already named by an alert. */
function removedPosts(numbers, problems) {
  const fewer = (numbers.posts_before ?? 0) - (numbers.posts ?? Infinity);
  if (!(fewer > 0) || problems.some((p) => p.title === PROBLEMS.post_missing[0])) return [];
  return [{
    title: `${plural(fewer, 'post', 'posts')} fewer than at the last check`,
    next: 'Ask the account owner if they deleted or archived anything. If not, check Account Status in the Instagram app.',
    meta_says: null, link: null, post: null, rule_link: null, since: null,
  }];
}

function recommendations(platform, numbers, why) {
  const flag = { id: 'recommendations', label: 'Recommendations', problems: [] };
  if (platform === 'facebook') return { ...flag, status: 'not_applicable', text: 'This check is only for Instagram accounts.' };
  if (why) return { ...flag, status: 'unchecked', text: why };
  const reached = numbers.new_people ?? null;
  if (reached === null) return { ...flag, status: 'unchecked', text: 'Instagram didn’t say how many new people were reached.' };
  if (reached > 0) return { ...flag, status: 'clear', text: `Reached ${reached.toLocaleString('en-US')} ${reached === 1 ? 'person who doesn’t' : 'people who don’t'} follow the account in the last 7 days.` };
  if (!numbers.judged_post) return { ...flag, status: 'unchecked', text: 'Nothing to judge yet: no post from the last 7 days that is at least a day old.' };
  return {
    ...flag, status: 'attention', text: '1 problem found.',
    problems: [{
      title: 'Posted in the last 7 days, but reached no new people',
      next: 'Instagram may not be recommending this account. Open the Instagram app, go to Account Status, and check Recommendations.',
      meta_says: null, link: null, post: null, rule_link: null, since: null,
    }],
  };
}

/**
 * The three flags. `health` is the answer of loadPageHealth or loadInstagramHealth, `numbers` what the last check read,
 * `why` the reason nothing could be read (or null). A saved alert counts even when the check failed.
 */
export function plainFlags(platform, health, numbers, why) {
  const shown = new Set();
  const flag = (id, label, item, clearText, more = () => []) => {
    const found = item.status === 'issue' ? item.reasons.map((r) => problem(r, id === 'removed_content')) : [];
    // A messaging restriction is reported under features and messages; say it once unless it is all there is to say here.
    const fresh = found.filter((p) => !shown.has(p.title));
    const problems = [...(fresh.length ? fresh : found), ...(why ? [] : more(found))];
    problems.forEach((p) => shown.add(p.title));
    if (problems.length) return { id, label, status: 'attention', text: `${plural(problems.length, 'problem', 'problems')} found.`, problems };
    return why ? { id, label, status: 'unchecked', text: why, problems } : { id, label, status: 'clear', text: clearText, problems };
  };
  const facebook = platform === 'facebook';
  return [
    flag('features', 'Features', health.items.features, facebook ? 'Facebook reports no restriction.' : 'Publishing has not been refused.'),
    flag('removed_content', 'Removed content', health.items.content_and_messages,
      facebook ? 'Facebook reports no broken rule, removed post or message block.' : 'No missing post or copyright match noticed.',
      facebook ? undefined : (found) => removedPosts(numbers, found)),
    recommendations(platform, numbers, why),
  ];
}

const DAY_MS = 86400000;
/** Fewer people than this in the earlier week, and a drop says nothing. */
const MIN_REACH = 100;
const DROP = -30;

/**
 * Reach of the last 7 days against the 7 days before. A drop of 30% or more is `slow` when the account posted in the last
 * 7 days, and `expected` when it didn't: without posts, reach falls by itself. Null when there is nothing to compare.
 */
export function reachTrend(n, checkedAt) {
  const { reach_week: week, reach_week_before: before, last_post_at: last } = n ?? {};
  if (typeof week !== 'number' || typeof before !== 'number' || before < MIN_REACH) return null;
  const change = Math.round(((week - before) / before) * 100);
  const posted = last ? checkedAt - new Date(last).getTime() <= 7 * DAY_MS : null;
  // Without a post date nobody can say which kind of drop it is.
  return { week, before, change, state: change > DROP || posted === null ? 'steady' : posted ? 'slow' : 'expected' };
}

/** The numbers of the last check, without the ones only the rules need. */
export function plainNumbers(platform, n) {
  if (!n) return null;
  const pick = (...keys) => Object.fromEntries(keys.map((k) => [k, n[k] ?? null]));
  return {
    ...pick('followers', 'last_post_at', 'recent_posts', 'recent_likes', 'recent_comments'), last_post_link: httpsOnly(n.last_post_link),
    ...(platform === 'instagram' ? pick('posts', 'reach', 'views', 'engaged', 'interactions', 'reach_week', 'reach_week_before', 'new_people', 'quota_used', 'quota_total') : {}),
  };
}

/** Worth knowing, but not a problem. */
export function plainNotes(n, now = Date.now()) {
  const notes = [];
  if (n?.quota_total && n.quota_used >= n.quota_total) notes.push(`Instagram’s limit of ${n.quota_total} posts in 24 hours is used up. Posting works again as the oldest ones pass 24 hours.`);
  const days = n?.last_post_at ? Math.floor((now - new Date(n.last_post_at).getTime()) / 86400000) : 0;
  if (days > 30) notes.push(`No post in ${days} days.`);
  return notes;
}

function historyTitle(e) {
  if (e.event_type === 'action') {
    const what = /APPEAL/i.test(e.details?.type ?? '') ? 'A review was requested' : humanize(e.details?.type) || 'The Page owner took a step';
    return e.details?.status ? `${what} (${humanize(e.details.status).toLowerCase()})` : what;
  }
  if (e.event_type === 'violation') return `Facebook says the Page broke a rule: ${humanize(e.details?.type) || 'not named'}`;
  if (e.event_type === 'restriction') return problem({ type: e.details?.feature ?? 'restriction' }, false).title;
  return HISTORY[e.event_type] ?? PROBLEMS[e.event_type]?.[0] ?? 'Account update';
}

/** Alerts and Messenger policy events, newest first. state: open | solved | past | info. */
export function plainHistory(alerts, policyEvents = [], now = Date.now()) {
  const state = (e) => {
    if (e.status === 'resolved') return 'solved';
    if (e.status !== 'open') return 'info';
    const ended = e.details?.expiration_time && new Date(e.details.expiration_time).getTime() <= now;
    return ended || now - new Date(e.event_time).getTime() >= RECENT_MS ? 'past' : 'open';
  };
  return [
    ...alerts.map((e) => ({ id: `a${e.id}`, title: historyTitle(e), state: state(e), at: iso(e.event_time), solved_at: iso(e.resolved_at), link: e.event_type === 'post_missing' && e.status !== 'resolved' ? null : httpsOnly(e.permalink), note: e.source === 'missing_media' && e.details?.title ? String(e.details.title).slice(0, 120) : null })),
    ...policyEvents.map((e) => ({ id: `p${e.id}`, title: HISTORY[e.action] ?? 'Facebook sent an update about the Page’s messages', state: 'info', at: iso(e.event_time), solved_at: null, link: null, note: null })),
  ].sort((a, b) => String(b.at).localeCompare(String(a.at)));
}

/** attention | clear | unchecked, with one sentence for the list. */
export function summarize(flags, whyUnchecked) {
  const titles = [...new Set(flags.flatMap((i) => i.problems.map((p) => p.title)))];
  if (titles.length) return { status: 'attention', summary: titles.length > 1 ? `${titles[0]}, and ${titles.length - 1} more` : titles[0] };
  if (whyUnchecked) return { status: 'unchecked', summary: whyUnchecked };
  return { status: 'clear', summary: 'No problem noticed' };
}
