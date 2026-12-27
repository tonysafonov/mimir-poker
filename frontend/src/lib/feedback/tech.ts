/**
 * The feedback form's technical info, pure: what is attached when the person ticks the box,
 * built from values the caller reads (version, platform, hand counts, the screen, the error log).
 * The form shows the result before sending, field by field, so what is sent is what is seen.
 */
import { cleanTech, type ErrorCode } from './diagnostics';
import { FEEDBACK_LIMITS, type FeedbackRequest, type FeedbackSource, type FeedbackTech } from './types';

/** "macOS" / "Windows" / "Linux" from Electron's `process.platform` or, in a browser, the user agent. */
export function osName(platform: string | null | undefined, userAgent = ''): string | undefined {
  const p = (platform ?? '').toLowerCase();
  if (p === 'darwin' || /mac os x|macintosh/i.test(userAgent)) return 'macOS';
  if (p === 'win32' || /windows/i.test(userAgent)) return 'Windows';
  if (p === 'linux' || /linux/i.test(userAgent)) return 'Linux';
  return undefined;
}

export interface TechInput {
  appVersion?: string | null;
  /** Electron's process.platform; null in a browser. */
  platform?: string | null;
  arch?: string | null;
  /** False in a plain browser (the dev server, the landing's demo). */
  isElectron: boolean;
  userAgent?: string;
  language?: string;
  hands?: number | null;
  tournamentHands?: number | null;
  databases?: number | null;
  pathname?: string | null;
  errors?: readonly ErrorCode[];
}

export function buildTech(i: TechInput): FeedbackTech {
  const os = osName(i.platform, i.userAgent);
  return cleanTech({
    app_version: i.appVersion,
    os: os && !i.isElectron ? `${os}, browser` : os,
    arch: i.arch,
    language: i.language,
    hands: i.hands,
    tournament_hands: i.tournamentHands,
    databases: i.databases,
    screen: i.pathname,
    errors: i.errors,
  }) ?? {};
}

/** Which rule a draft breaks, checked before sending (the function checks the same). */
export type DraftProblem = 'message_short' | 'message_long' | 'email';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function draftProblem(message: string, email: string): DraftProblem | null {
  const m = message.trim();
  if (m.length < FEEDBACK_LIMITS.messageMin) return 'message_short';
  if (m.length > FEEDBACK_LIMITS.messageMax) return 'message_long';
  const e = email.trim();
  if (e && (e.length > FEEDBACK_LIMITS.emailMax || !EMAIL.test(e))) return 'email';
  return null;
}

export interface Draft {
  message: string;
  email: string;
  /** "Attach technical info" ticked. */
  attach: boolean;
  /** The honeypot's value (empty for people). */
  website: string;
}

/** The request body for a draft. `tech` is sent only when the box is ticked. */
export function feedbackBody(
  draft: Draft, source: FeedbackSource, lang: 'en' | 'ru', tech: FeedbackTech | null, elapsedMs: number,
): FeedbackRequest {
  const body: FeedbackRequest = { message: draft.message.trim(), source, lang, elapsed_ms: Math.round(elapsedMs) };
  const email = draft.email.trim();
  if (email) body.email = email;
  const attachment = source === 'app' && draft.attach && cleanTech(tech);
  if (attachment) body.tech = attachment;
  if (draft.website) body.website = draft.website;
  return body;
}
