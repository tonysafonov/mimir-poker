/**
 * Project links for the app and the website.
 *
 * Only project venues are listed, never a personal handle or address. A venue that does not exist yet
 * is `null` and every place that draws the list skips it. GitHub's issue forms and README name
 * the venues in their own files: update `.github/ISSUE_TEMPLATE/config.yml` and README's
 * "Help and feedback" when one is added here.
 */
import { REPO_URL } from './electron';
import { LANDING_ORIGIN } from './hand-codec';

/** The announcement channel (releases, what a number means). */
export const TELEGRAM_CHANNEL_URL: string | null = 'https://t.me/mimirpoker';
/** Public invite for the project's discussion chat. The feedback bot only delivers form submissions. */
export const TELEGRAM_CHAT_URL: string | null = 'https://t.me/+Qa8bvxyCk2VkMWY6';
/** GitHub Discussions (Q&A, ideas). Null until Discussions are turned on for the repo. */
export const DISCUSSIONS_URL: string | null = null;

export const ISSUES_URL = `${REPO_URL}/issues`;
/** The bug report form (.github/ISSUE_TEMPLATE/1-bug.yml). */
export const BUG_REPORT_URL = `${REPO_URL}/issues/new?template=1-bug.yml`;

/** The website's community links (CommunitySection, `#feedback`). */
export const FEEDBACK_PAGE_URL = `${LANDING_ORIGIN}/#feedback`;

/**
 * The app calls the Vercel function (frontend/api/feedback.ts) across origins.
 * The website links to the community. The demo intercepts feedback requests locally.
 */
export const FEEDBACK_ENDPOINT = `${LANDING_ORIGIN}/api/feedback`;

export type CommunityLinkId = 'telegram-channel' | 'telegram-chat' | 'discussions' | 'issues';

export interface CommunityLink {
  id: CommunityLinkId;
  url: string;
}

/**
 * The venues that exist, in the order they are drawn: Telegram first (the first community is
 * Russian-speaking and lives there), then GitHub. Labels are the caller's (the app and the landing
 * translate differently).
 */
export function communityLinks(venues: {
  telegramChannel?: string | null;
  telegramChat?: string | null;
  discussions?: string | null;
  issues?: string | null;
} = {
  telegramChannel: TELEGRAM_CHANNEL_URL,
  telegramChat: TELEGRAM_CHAT_URL,
  discussions: DISCUSSIONS_URL,
  issues: ISSUES_URL,
}): CommunityLink[] {
  const all: [CommunityLinkId, string | null | undefined][] = [
    ['telegram-channel', venues.telegramChannel],
    ['telegram-chat', venues.telegramChat],
    ['discussions', venues.discussions],
    ['issues', venues.issues],
  ];
  return all.filter((e): e is [CommunityLinkId, string] => typeof e[1] === 'string' && e[1] !== '')
    .map(([id, url]) => ({ id, url }));
}

/**
 * The "Number differs from Hand2Note" issue form (.github/ISSUE_TEMPLATE/2-stat-mismatch.yml), with
 * the fields the app knows filled in: GitHub fills an issue form's field from the query parameter
 * named by its id (`version`, `where`, `our-value`). The person adds what Hand2Note shows.
 */
export function statMismatchUrl(fields: { version?: string | null; where?: string | null; ourValue?: string | null }): string {
  const q = new URLSearchParams({ template: '2-stat-mismatch.yml' });
  if (fields.version) q.set('version', fields.version);
  if (fields.where) q.set('where', fields.where);
  if (fields.ourValue) q.set('our-value', fields.ourValue);
  return `${REPO_URL}/issues/new?${q}`;
}
