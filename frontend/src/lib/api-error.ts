/** Error helpers shared by the typed API clients. */
import { t } from '@/lib/i18n';

/** `what: detail` from a FastAPI error body (`{detail: string}`), else `what: status statusText`. */
export async function responseError(res: Response, what: string): Promise<Error> {
  try {
    const body = await res.json();
    if (body && typeof body.detail === 'string') return new Error(`${what}: ${body.detail}`);
  } catch {
    // not JSON
  }
  return new Error(`${what}: ${res.status} ${res.statusText}`);
}

/**
 * The backend answered 404 "Player not found" or "Alias not found" (a stored player id that is gone
 * from this database, or a deleted alias): the screen falls back to the hero.
 */
export function isPlayerNotFound(e: unknown): boolean {
  return e instanceof Error && /(player|alias) not found/i.test(e.message);
}

export const PLAYER_GONE_MESSAGE = t('That player or alias is no longer in this database');
