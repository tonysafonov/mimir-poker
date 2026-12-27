/** Feedback keeps only recent error codes in memory. Exceptions and query keys can contain private data. */
import type { ErrorCode } from './diagnostics';
import { FEEDBACK_LIMITS } from './types';

const log: ErrorCode[] = [];

export function recordError(code: ErrorCode): void {
  if (log.at(-1) === code) return;
  log.push(code);
  if (log.length > FEEDBACK_LIMITS.techErrorsMax) log.shift();
}

/** Oldest first. */
export function recentErrors(): readonly ErrorCode[] {
  return log.slice();
}

export function clearErrors(): void {
  log.length = 0;
}

let installed = false;

export function installErrorLog(target: Pick<Window, 'addEventListener'> = window): void {
  if (installed) return;
  installed = true;
  target.addEventListener('error', () => recordError('uncaught'));
  target.addEventListener('unhandledrejection', () => recordError('unhandled_rejection'));
}
