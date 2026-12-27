/**
 * POST /api/feedback forwards messages from the app to the project's Telegram chat.
 * See ./_feedback.ts for the request contract and validation rules.
 *
 * Environment (Vercel project settings, never in the repository):
 *   TELEGRAM_BOT_TOKEN      the bot's token from @BotFather
 *   TELEGRAM_CHAT_ID        the chat the bot writes to (the bot must be a member)
 *   FEEDBACK_EXTRA_ORIGINS  optional, comma-separated origins also allowed (e.g. a preview deployment)
 * Without the first two every request is answered 503 `unavailable` and the form says so.
 *
 * The app sends its body as text/plain, so the browser makes no preflight; OPTIONS is answered anyway.
 */
import type { VercelRequest, VercelResponse } from './_vercel.js';
import { RateLimiter, allowedOrigin, parseFeedback, senderLabel, telegramText, type FeedbackResponse } from './_feedback.js';

const limiter = new RateLimiter();

function header(req: VercelRequest, name: string): string | undefined {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
}

function reply(res: VercelResponse, status: number, body: FeedbackResponse): void {
  res.status(status).json(body);
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  const origin = header(req, 'origin');
  const allowed = allowedOrigin(origin, process.env.FEEDBACK_EXTRA_ORIGINS ?? '');
  if (allowed && origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    if (allowed) {
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Access-Control-Max-Age', '86400');
    }
    res.status(allowed ? 204 : 403).end();
    return;
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS');
    reply(res, 405, { ok: false, error: 'invalid' });
    return;
  }
  if (!allowed) {
    reply(res, 403, { ok: false, error: 'forbidden' });
    return;
  }

  const parsed = parseFeedback(req.body);
  if (parsed.kind === 'spam') {
    reply(res, 200, { ok: true });
    return;
  }
  if (parsed.kind === 'too_soon') {
    reply(res, 429, { ok: false, error: 'rate_limited' });
    return;
  }
  if (parsed.kind === 'invalid') {
    reply(res, 400, { ok: false, error: 'invalid' });
    return;
  }

  const ip = (header(req, 'x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
  if (!limiter.allow(ip, Date.now())) {
    reply(res, 429, { ok: false, error: 'rate_limited' });
    return;
  }

  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    console.error('feedback: TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID is not set');
    reply(res, 503, { ok: false, error: 'unavailable' });
    return;
  }

  try {
    const sent = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: telegramText(parsed.feedback, senderLabel(parsed.feedback.source, origin)),
        link_preview_options: { is_disabled: true },
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!sent.ok) {
      console.error(`feedback: Telegram answered ${sent.status}`);
      reply(res, 503, { ok: false, error: 'unavailable' });
      return;
    }
  } catch {
    console.error('feedback: Telegram request failed');
    reply(res, 503, { ok: false, error: 'unavailable' });
    return;
  }
  reply(res, 200, { ok: true });
}
