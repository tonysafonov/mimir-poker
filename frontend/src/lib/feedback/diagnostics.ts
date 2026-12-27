/** Shared by the app preview, the request builder and the Telegram relay. */
import { FEEDBACK_LIMITS, type FeedbackTech } from './types.js';

const SCREENS = new Set([
  '/', '/home', '/focus', '/training/spot', '/review', '/field', '/money', '/databases', '/configuration',
  '/explore/spots', '/explore/hands', '/explore/results', '/explore/stats',
  '/extras/stats', '/extras/compare', '/extras/cash-drop', '/extras/population', '/extras/players',
]);

/** Dynamic paths, queries and fragments can include names, ids and searches. */
export function screenPath(pathname: string): string | undefined {
  const path = pathname.split(/[?#]/)[0] || '/';
  return SCREENS.has(path) ? path : undefined;
}

const CODES = ['request', 'import', 'rebuild', 'uncaught', 'unhandled_rejection'] as const;
export type ErrorCode = typeof CODES[number];

function isErrorCode(value: unknown): value is ErrorCode {
  return CODES.some((code) => code === value);
}

function count(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : undefined;
}

/** Drop unknown values, including the free-text error lines sent by older app versions. */
export function cleanTech(raw: unknown): FeedbackTech | null {
  if (!raw || typeof raw !== 'object') return null;
  const t = raw as Record<string, unknown>;
  const errors = Array.isArray(t.errors) ? t.errors.filter(isErrorCode).slice(-FEEDBACK_LIMITS.techErrorsMax) : [];
  const tech: FeedbackTech = {
    app_version: typeof t.app_version === 'string' && /^\d{1,8}\.\d{1,8}\.\d{1,8}$/.test(t.app_version) ? t.app_version : undefined,
    os: typeof t.os === 'string' && /^(macOS|Windows|Linux)(, browser)?$/.test(t.os) ? t.os : undefined,
    arch: typeof t.arch === 'string' && ['arm64', 'arm', 'x64', 'ia32'].includes(t.arch) ? t.arch : undefined,
    language: t.language === 'en' || t.language === 'ru' ? t.language : undefined,
    hands: count(t.hands),
    tournament_hands: count(t.tournament_hands),
    databases: count(t.databases),
    screen: typeof t.screen === 'string' ? screenPath(t.screen) : undefined,
    errors: errors.length ? errors : undefined,
  };
  for (const k of Object.keys(tech) as (keyof FeedbackTech)[]) if (tech[k] === undefined) delete tech[k];
  return Object.keys(tech).length ? tech : null;
}
