/**
 * The app sends feedback as text/plain to avoid a CORS preflight.
 */
import { FEEDBACK_ENDPOINT } from '@/lib/community';
import { FEEDBACK_LIMITS, type FeedbackError, type FeedbackRequest, type FeedbackResult } from './types';

const KNOWN: FeedbackError[] = ['invalid', 'forbidden', 'rate_limited', 'unavailable'];

function errorFor(status: number, body: unknown): FeedbackError {
  const named = (body as { error?: unknown } | null)?.error;
  if (typeof named === 'string' && (KNOWN as string[]).includes(named)) return named as FeedbackError;
  if (status === 429) return 'rate_limited';
  if (status === 403) return 'forbidden';
  if (status >= 400 && status < 500) return 'invalid';
  return 'unavailable';
}

export async function sendFeedback(
  body: FeedbackRequest,
  fetchImpl: typeof fetch = fetch,
  endpoint: string = FEEDBACK_ENDPOINT,
): Promise<FeedbackResult> {
  // Older deployments silently discard fast submissions, including restored drafts.
  if (body.elapsed_ms !== undefined && body.elapsed_ms < FEEDBACK_LIMITS.minFillMs) {
    return { ok: false, error: 'too_soon' };
  }
  let res: Response;
  try {
    res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify(body),
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return { ok: false, error: 'network' };
  }
  const parsed: unknown = await res.json().catch(() => null);
  if (res.ok && (parsed as { ok?: unknown } | null)?.ok === true) return { ok: true };
  return { ok: false, error: errorFor(res.status, parsed) };
}
