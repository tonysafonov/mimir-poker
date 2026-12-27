/**
 * The feedback form's server side, pure: request contract, validation, spam rules, the
 * allowed origins and the Telegram message. `feedback.ts` is the Vercel function around it. The `_`
 * prefix keeps Vercel from deploying this file as a function.
 *
 * The app preview and the function use the same diagnostic allowlist.
 */
import { cleanTech } from '../src/lib/feedback/diagnostics.js';
import { FEEDBACK_LIMITS, type FeedbackRequest, type FeedbackSource } from '../src/lib/feedback/types.js';

export { cleanTech };
export type { FeedbackRequest, FeedbackSource };

export const LIMITS = {
  ...FEEDBACK_LIMITS,
  /** Bytes of the raw body. */
  bodyMax: 32_000,
} as const;

export type FeedbackError = 'invalid' | 'forbidden' | 'rate_limited' | 'unavailable';
export type FeedbackResponse = { ok: true } | { ok: false; error: FeedbackError };

export type Parsed =
  | { kind: 'ok'; feedback: FeedbackRequest }
  /** Only the hidden honeypot field triggers a silent discard. */
  | { kind: 'spam' }
  | { kind: 'too_soon' }
  | { kind: 'invalid'; reason: string };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Reads a request body (already JSON-decoded, or the raw text the client sends as text/plain). */
export function parseFeedback(body: unknown): Parsed {
  let raw = body;
  if (typeof raw === 'string') {
    if (raw.length > LIMITS.bodyMax) return { kind: 'invalid', reason: 'too large' };
    try {
      raw = JSON.parse(raw);
    } catch {
      return { kind: 'invalid', reason: 'not JSON' };
    }
  }
  if (!raw || typeof raw !== 'object') return { kind: 'invalid', reason: 'not an object' };
  const b = raw as Record<string, unknown>;

  if (typeof b.website === 'string' && b.website.trim() !== '') return { kind: 'spam' };
  if (typeof b.elapsed_ms === 'number' && b.elapsed_ms < LIMITS.minFillMs) return { kind: 'too_soon' };

  const message = typeof b.message === 'string' ? b.message.trim() : '';
  if (message.length < LIMITS.messageMin) return { kind: 'invalid', reason: 'message too short' };
  if (message.length > LIMITS.messageMax) return { kind: 'invalid', reason: 'message too long' };

  const email = typeof b.email === 'string' ? b.email.trim() : '';
  if (email && (email.length > LIMITS.emailMax || !EMAIL.test(email))) return { kind: 'invalid', reason: 'email' };

  if (b.source !== 'app' && b.source !== 'site') return { kind: 'invalid', reason: 'source' };
  const lang = b.lang === 'ru' ? 'ru' : 'en';

  const feedback: FeedbackRequest = { message, source: b.source, lang };
  if (email) feedback.email = email;
  const tech = b.source === 'app' ? cleanTech(b.tech) : null;
  if (tech) feedback.tech = tech;
  return { kind: 'ok', feedback };
}

const PRODUCTION = 'https://mimirpoker.com';

/**
 * Origins allowed to send: the landing, the packaged app (`app://ohm`), and local development or a
 * plain browser on the packaged backend (localhost / 127.0.0.1 on any port). `extra` is
 * FEEDBACK_EXTRA_ORIGINS (comma-separated, e.g. a preview deployment). A request without an Origin
 * is refused: browsers always send one on a cross-origin POST.
 */
export function allowedOrigin(origin: string | undefined, extra = ''): boolean {
  if (!origin) return false;
  if (origin === PRODUCTION || origin === 'app://ohm') return true;
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(origin)) return true;
  return extra.split(',').map((s) => s.trim()).filter(Boolean).includes(origin);
}

/** Retain the demo label for app requests from the site origin. The current demo blocks them. */
export function senderLabel(source: FeedbackSource, origin: string | undefined): string {
  return source === 'app' && origin === PRODUCTION ? 'demo' : source;
}

/**
 * Sliding-window limit per key (the sender's IP) plus one for everyone. In memory, so per function
 * instance: it slows a flood, it does not count exactly.
 */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  private all: number[] = [];

  constructor(
    private perKey = 5,
    private total = 60,
    private windowMs = 10 * 60_000,
  ) {}

  allow(key: string, now: number): boolean {
    const since = now - this.windowMs;
    this.all = this.all.filter((t) => t > since);
    const mine = (this.hits.get(key) ?? []).filter((t) => t > since);
    if (mine.length >= this.perKey || this.all.length >= this.total) {
      this.hits.set(key, mine);
      return false;
    }
    mine.push(now);
    this.all.push(now);
    this.hits.set(key, mine);
    if (this.hits.size > 1000) {
      for (const [k, v] of this.hits) if (!v.some((t) => t > since)) this.hits.delete(k);
    }
    return true;
  }
}

/** Telegram refuses longer texts. */
const TELEGRAM_MAX = 4096;

/** The plain-text message sent to the project's Telegram chat (no parse mode: nothing to escape). */
export function telegramText(f: FeedbackRequest, sender: string): string {
  const t = cleanTech(f.tech);
  const head = [`Feedback · ${sender}`, t?.app_version, f.lang].filter(Boolean).join(' · ');
  const lines = [head, '', f.message, ''];
  lines.push(f.email ? `Reply to: ${f.email}` : 'No reply address');
  if (t) {
    lines.push('', '— Technical info');
    if (t.os || t.arch) lines.push(`OS: ${[t.os, t.arch].filter(Boolean).join(', ')}`);
    if (t.language) lines.push(`Language: ${t.language}`);
    if (t.hands !== undefined || t.tournament_hands !== undefined) {
      const parts = [`${t.hands ?? 0} cash`, `${t.tournament_hands ?? 0} tournament`];
      lines.push(`Hands: ${parts.join(', ')}${t.databases !== undefined ? ` · ${t.databases} databases` : ''}`);
    }
    if (t.screen) lines.push(`Screen: ${t.screen}`);
    if (t.errors?.length) {
      lines.push(`Recent errors (${t.errors.length}):`);
      for (const e of t.errors) lines.push(`• ${e}`);
    }
  }
  const text = lines.join('\n');
  return text.length > TELEGRAM_MAX ? `${text.slice(0, TELEGRAM_MAX - 1)}…` : text;
}
