/**
 * The app posts feedback to /api/feedback (frontend/api/feedback.ts).
 * tests/feedback.test.ts checks the request against frontend/api/_feedback.ts.
 *
 * What may be sent: the message, an optional reply address, and, only when the person ticks
 * "attach technical info", the fields of FeedbackTech. Never hands, player names or file contents.
 */

export const FEEDBACK_LIMITS = {
  messageMin: 3,
  messageMax: 4000,
  emailMax: 254,
  techErrorsMax: 10,
  minFillMs: 2_500,
} as const;

export type FeedbackSource = 'app' | 'site';

export interface FeedbackTech {
  app_version?: string;
  /** "macOS", "Windows", "Linux", with ", browser" outside the desktop app. */
  os?: string;
  arch?: string;
  /** Interface language: en / ru. */
  language?: string;
  /** Hands of the open database: cash, tournaments. */
  hands?: number;
  tournament_hands?: number;
  /** Databases (workspaces) in the app. */
  databases?: number;
  /** A known screen path without parameters. */
  screen?: string;
  /** Recent error codes, newest last. */
  errors?: string[];
}

export interface FeedbackRequest {
  message: string;
  email?: string;
  source: FeedbackSource;
  lang: 'en' | 'ru';
  tech?: FeedbackTech | null;
  /** Honeypot: hidden from people, left empty. */
  website?: string;
  /** Milliseconds between opening the form and sending it. */
  elapsed_ms?: number;
}

/**
 * The function's answer. `invalid`: the body broke a rule (the form checks first, so a bug);
 * `forbidden`: an origin it does not serve; `rate_limited`: too many from this address lately;
 * `unavailable`: the function cannot deliver (not configured, Telegram down). `network`: no answer
 * at all (offline, blocked). The client reports `too_soon` before attempting an early submission.
 */
export type FeedbackError = 'invalid' | 'forbidden' | 'rate_limited' | 'unavailable' | 'network' | 'too_soon';
export type FeedbackResult = { ok: true } | { ok: false; error: FeedbackError };
