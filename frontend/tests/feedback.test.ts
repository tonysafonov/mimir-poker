/**
 * The feedback form: the app's model (lib/feedback/), the venue list (lib/community.ts) and
 * the landing function's rules (api/_feedback.ts), including that a body the form builds is one the
 * function accepts.
 */
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import FeedbackForm, { type FeedbackCopy } from '../src/components/feedback/FeedbackForm';
import { screenPath } from '../src/lib/feedback/diagnostics.ts';
import { clearErrors, recentErrors, recordError } from '../src/lib/feedback/errors.ts';
import { buildTech, draftProblem, feedbackBody, osName, type Draft } from '../src/lib/feedback/tech.ts';
import { FEEDBACK_LIMITS } from '../src/lib/feedback/types.ts';
import { sendFeedback } from '../src/lib/feedback/client.ts';
import handleFeedback from '../api/feedback.ts';
import type { VercelRequest, VercelResponse } from '../api/_vercel.js';
import { communityLinks, FEEDBACK_ENDPOINT, ISSUES_URL, statMismatchUrl } from '../src/lib/community.ts';
import {
  LIMITS, RateLimiter, allowedOrigin, cleanTech, parseFeedback, senderLabel, telegramText,
} from '../api/_feedback.ts';

beforeEach(() => clearErrors());

const DRAFT: Draft = { message: '  VPIP on BTN looks 2% high  ', email: ' me@example.com ', attach: true, website: '' };

// ── Privacy ──────────────────────────────────────────────────────────────────

test('the feedback form opens with technical info unchecked even when diagnostics are available', () => {
  // The test runner uses the classic JSX runtime.
  (globalThis as { React?: typeof React }).React = React;
  const copy = { attach: 'Attach technical info' } as FeedbackCopy;
  const html = renderToStaticMarkup(React.createElement(FeedbackForm, {
    copy, source: 'app', lang: 'en', tech: { errors: ['import'] },
  }));
  assert.match(html, /Attach technical info/);
  assert.match(html, /aria-checked="false"/);
  assert.doesNotMatch(html, /aria-checked="true"/);
});

test('the screen keeps its path only: a query can name a player', () => {
  assert.equal(screenPath('/field?view=names&player=42'), '/field');
  assert.equal(screenPath('/explore/spots#x'), '/explore/spots');
  assert.equal(screenPath(''), '/');
  assert.equal(screenPath('/players/private-name'), undefined);
});

test('OS from Electron platform or the user agent', () => {
  assert.equal(osName('darwin'), 'macOS');
  assert.equal(osName('win32'), 'Windows');
  assert.equal(osName('linux'), 'Linux');
  assert.equal(osName(null, 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'), 'macOS');
  assert.equal(osName(null, 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'), 'Windows');
  assert.equal(osName(null, ''), undefined);
});

// ── Error log ────────────────────────────────────────────────────────────────

test('error log: only codes, oldest first, repeats folded and bounded', () => {
  recordError('request');
  recordError('request');
  assert.deepEqual(recentErrors(), ['request']);
  for (let i = 0; i < 12; i++) recordError(i % 2 ? 'import' : 'uncaught');
  assert.equal(recentErrors().length, FEEDBACK_LIMITS.techErrorsMax);
  assert.deepEqual(recentErrors().slice(-2), ['uncaught', 'import']);
});

test('free text and unknown fields are excluded before sending and again in the relay', () => {
  const privateLine = '10:00:05 import: cannot read /Users/pat/PrivateName/hh.zip';
  const tech = {
    app_version: 'PrivateName', arch: 'PrivateName', os: 'PrivateName', screen: '/players/PrivateName',
    language: 'PrivateName', errors: [privateLine, 'import', 'request PrivateName'], extra: 'PrivateName',
  };
  const body = feedbackBody(DRAFT, 'app', 'en', tech, 5000);
  assert.deepEqual(body.tech, { errors: ['import'] });
  const parsed = parseFeedback({ ...body, tech });
  assert.equal(parsed.kind, 'ok');
  if (parsed.kind === 'ok') assert.deepEqual(parsed.feedback.tech, body.tech);
  assert.doesNotMatch(telegramText({ ...body, tech }, 'app'), /PrivateName/);
});

// ── Technical info and the body ──────────────────────────────────────────────

test('technical info keeps known fields and bounds the list of recent codes', () => {
  const errors = Array.from({ length: 15 }, () => 'request' as const);
  const tech = buildTech({
    appVersion: '0.1.0', platform: 'darwin', arch: 'arm64', isElectron: true, language: 'ru',
    hands: 75849, tournamentHands: 0, databases: 2, pathname: '/field?player=7', errors,
  });
  assert.deepEqual(Object.keys(tech), ['app_version', 'os', 'arch', 'language', 'hands', 'tournament_hands', 'databases', 'screen', 'errors']);
  assert.equal(tech.os, 'macOS');
  assert.equal(tech.screen, '/field');
  assert.equal(tech.errors?.length, FEEDBACK_LIMITS.techErrorsMax);
  assert.equal(tech.errors?.at(-1), 'request');

  const browser = buildTech({ isElectron: false, userAgent: 'Windows NT 10.0', hands: null });
  assert.deepEqual(browser, { os: 'Windows, browser' });
});

test('draft rules: a few words, at most 4,000 characters, an email only if it looks like one', () => {
  assert.equal(draftProblem('  hi ', ''), 'message_short');
  assert.equal(draftProblem('x'.repeat(FEEDBACK_LIMITS.messageMax + 1), ''), 'message_long');
  assert.equal(draftProblem('fine message', 'not-an-email'), 'email');
  assert.equal(draftProblem('fine message', ''), null);
  assert.equal(draftProblem('fine message', 'a@b.co'), null);
});

test('the body: trimmed, technical info only when ticked, the honeypot passed on', () => {
  const tech = { app_version: '0.1.0' };
  const body = feedbackBody(DRAFT, 'app', 'ru', tech, 12_345.6);
  assert.deepEqual(body, { message: 'VPIP on BTN looks 2% high', email: 'me@example.com', source: 'app', lang: 'ru', elapsed_ms: 12346, tech });
  assert.equal(feedbackBody({ ...DRAFT, attach: false }, 'app', 'en', tech, 5000).tech, undefined);
  assert.equal(feedbackBody({ ...DRAFT, email: '' }, 'site', 'en', null, 5000).email, undefined);
  assert.equal(feedbackBody({ ...DRAFT, website: 'http://spam' }, 'site', 'en', null, 5000).website, 'http://spam');
});

// ── Client ───────────────────────────────────────────────────────────────────

function fakeFetch(status: number, body: unknown, seen?: { init?: RequestInit; url?: string }): typeof fetch {
  return (async (url: string, init?: RequestInit) => {
    if (seen) Object.assign(seen, { url, init });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  }) as typeof fetch;
}

test('client: text/plain POST to the landing; answers mapped to the form states', async () => {
  const body = feedbackBody(DRAFT, 'app', 'en', null, 5000);
  const seen: { init?: RequestInit; url?: string } = {};
  assert.deepEqual(await sendFeedback(body, fakeFetch(200, { ok: true }, seen)), { ok: true });
  assert.equal(seen.url, FEEDBACK_ENDPOINT);
  assert.equal(seen.url, 'https://mimirpoker.com/api/feedback');
  assert.equal(seen.init?.method, 'POST');
  assert.match(String((seen.init?.headers as Record<string, string>)['Content-Type']), /^text\/plain/);
  assert.deepEqual(JSON.parse(String(seen.init?.body)), body);

  assert.deepEqual(await sendFeedback(body, fakeFetch(429, { ok: false, error: 'rate_limited' })), { ok: false, error: 'rate_limited' });
  assert.deepEqual(await sendFeedback(body, fakeFetch(503, { ok: false, error: 'unavailable' })), { ok: false, error: 'unavailable' });
  assert.deepEqual(await sendFeedback(body, fakeFetch(502, '<html>bad gateway</html>')), { ok: false, error: 'unavailable' });
  assert.deepEqual(await sendFeedback(body, fakeFetch(400, 'nope')), { ok: false, error: 'invalid' });
  const offline = (async () => { throw new TypeError('Failed to fetch'); }) as typeof fetch;
  assert.deepEqual(await sendFeedback(body, offline), { ok: false, error: 'network' });
});

// ── Venues ───────────────────────────────────────────────────────────────────

test('venues: the ones that exist, Telegram first; never an empty link', () => {
  assert.deepEqual(communityLinks().map((l) => l.id).at(-1), 'issues');
  assert.equal(communityLinks().find((l) => l.id === 'issues')?.url, ISSUES_URL);
  assert.deepEqual(
    communityLinks({ telegramChannel: 'https://t.me/c', telegramChat: '', discussions: null, issues: 'https://g/i' }).map((l) => l.id),
    ['telegram-channel', 'issues'],
  );
  for (const l of communityLinks()) assert.match(l.url, /^https:\/\//);
});

test('the stat mismatch form opens with the known fields filled', () => {
  const url = new URL(statMismatchUrl({ version: '0.1.0', where: 'Stats tab › 3Bet', ourValue: '8.9% (13/146)' }));
  assert.equal(url.pathname, '/tonysafonov/mimir-poker/issues/new');
  assert.equal(url.searchParams.get('template'), '2-stat-mismatch.yml');
  assert.equal(url.searchParams.get('where'), 'Stats tab › 3Bet');
  assert.equal(url.searchParams.get('our-value'), '8.9% (13/146)');
  assert.equal(new URL(statMismatchUrl({})).searchParams.has('version'), false);
});

// ── The function's rules ─────────────────────────────────────────────────────

test('the form and the function agree on the limits', () => {
  for (const k of Object.keys(FEEDBACK_LIMITS) as (keyof typeof FEEDBACK_LIMITS)[]) assert.equal(FEEDBACK_LIMITS[k], LIMITS[k], k);
});

test('a body the form builds is accepted as sent (text/plain string or parsed JSON)', () => {
  const tech = buildTech({ appVersion: '0.1.0', platform: 'win32', isElectron: true, hands: 10, pathname: '/home', errors: [] });
  const body = feedbackBody(DRAFT, 'app', 'ru', tech, 9000);
  for (const raw of [JSON.stringify(body), body]) {
    const r = parseFeedback(raw);
    assert.equal(r.kind, 'ok');
    if (r.kind === 'ok') {
      assert.equal(r.feedback.message, 'VPIP on BTN looks 2% high');
      assert.equal(r.feedback.email, 'me@example.com');
      assert.deepEqual(r.feedback.tech, tech);
    }
  }
});

test('only a filled honeypot triggers a silent discard, even on an immediate submission', () => {
  assert.equal(parseFeedback(feedbackBody({ ...DRAFT, website: 'x' }, 'site', 'en', null, 0)).kind, 'spam');
});

test('the API tells older clients to retry a fast submission instead of confirming delivery', async (t) => {
  const relay = t.mock.method(globalThis, 'fetch', fakeFetch(200, { ok: true }));
  const req = {
    method: 'POST', headers: { origin: 'app://ohm' },
    body: JSON.stringify(feedbackBody(DRAFT, 'app', 'en', null, 1)),
  } as VercelRequest;
  const reply: { status?: number; body?: unknown } = {};
  const res = {
    setHeader() { return this; },
    status(code: number) { reply.status = code; return this; },
    json(body: unknown) { reply.body = body; return this; },
  };
  await handleFeedback(req, res as unknown as VercelResponse);
  assert.deepEqual(reply, { status: 429, body: { ok: false, error: 'rate_limited' } });
  assert.equal(relay.mock.callCount(), 0);
});

test('a restored draft submitted immediately stays unsent and can be retried at the threshold', async () => {
  const draft = { ...DRAFT, attach: false };
  const seen: { init?: RequestInit } = {};
  const legacyServer = fakeFetch(200, { ok: true }, seen);
  for (const elapsed of [0, LIMITS.minFillMs - 1]) {
    const early = feedbackBody(draft, 'app', 'en', null, elapsed);
    assert.equal(parseFeedback(JSON.stringify(early)).kind, 'too_soon');
    assert.deepEqual(await sendFeedback(early, legacyServer), { ok: false, error: 'too_soon' });
    assert.equal(seen.init, undefined);
  }
  const retry = feedbackBody(draft, 'app', 'en', null, LIMITS.minFillMs);
  assert.deepEqual(await sendFeedback(retry, legacyServer), { ok: true });
  const parsed = parseFeedback(seen.init?.body);
  assert.equal(parsed.kind, 'ok');
  if (parsed.kind === 'ok') assert.equal(parsed.feedback.message, draft.message.trim());
});

test('invalid bodies are refused', () => {
  const ok = feedbackBody(DRAFT, 'site', 'en', null, 9000);
  assert.equal(parseFeedback('not json').kind, 'invalid');
  assert.equal(parseFeedback(null).kind, 'invalid');
  assert.equal(parseFeedback('x'.repeat(LIMITS.bodyMax + 1)).kind, 'invalid');
  assert.equal(parseFeedback({ ...ok, message: 'hi' }).kind, 'invalid');
  assert.equal(parseFeedback({ ...ok, message: 'x'.repeat(LIMITS.messageMax + 1) }).kind, 'invalid');
  assert.equal(parseFeedback({ ...ok, email: 'nope' }).kind, 'invalid');
  assert.equal(parseFeedback({ ...ok, source: 'cli' }).kind, 'invalid');
});

test('technical info on the server: unknown fields dropped, codes capped, the screen without its query', () => {
  const tech = cleanTech({
    app_version: '0.1.0', hands: -5, databases: 2.7, screen: '/field?player=9', extra: 'nope',
    errors: [...Array.from({ length: 20 }, () => 'import'), 'request', 'a', 42, 'x'.repeat(1000)],
  });
  assert.deepEqual(Object.keys(tech ?? {}).sort(), ['app_version', 'databases', 'errors', 'screen']);
  assert.equal(tech?.databases, 2);
  assert.equal(tech?.screen, '/field');
  assert.equal(tech?.errors?.length, LIMITS.techErrorsMax);
  assert.equal(tech?.errors?.at(-1), 'request');
  assert.equal(cleanTech({ nothing: 1 }), null);
  assert.equal(cleanTech('x'), null);
});

test('origins: the site, the packaged app, local hosts, and configured extras only', () => {
  assert.ok(allowedOrigin('https://mimirpoker.com'));
  assert.ok(allowedOrigin('app://ohm'));
  assert.ok(allowedOrigin('http://localhost:4242'));
  assert.ok(allowedOrigin('http://127.0.0.1:51234'));
  assert.ok(allowedOrigin('https://preview.vercel.app', 'https://preview.vercel.app, https://other'));
  assert.ok(!allowedOrigin(undefined));
  assert.ok(!allowedOrigin('null'));
  assert.ok(!allowedOrigin('https://evil.example'));
  assert.ok(!allowedOrigin('https://mimirpoker.com.evil.example'));
  assert.ok(!allowedOrigin('http://localhost.evil.example'));
  assert.equal(senderLabel('app', 'https://mimirpoker.com'), 'demo');
  assert.equal(senderLabel('app', 'app://ohm'), 'app');
  assert.equal(senderLabel('site', 'https://mimirpoker.com'), 'site');
});

test('rate limit: per sender and for everyone, within a sliding window', () => {
  const rl = new RateLimiter(2, 3, 1000);
  assert.ok(rl.allow('a', 0));
  assert.ok(rl.allow('a', 1));
  assert.ok(!rl.allow('a', 2));
  assert.ok(rl.allow('b', 3));
  assert.ok(!rl.allow('c', 4), 'everyone: 3 in the window');
  assert.ok(rl.allow('a', 1001.5), 'the first hits left the window');
});

test('the Telegram message: sender, message, reply address, technical info; within 4096 characters', () => {
  const tech = { app_version: '0.1.0', os: 'macOS', arch: 'arm64', hands: 100, tournament_hands: 5, databases: 1, screen: '/home', errors: ['import'] };
  const text = telegramText({ message: 'Hello', email: 'me@example.com', source: 'app', lang: 'ru', tech }, 'app');
  assert.equal(text.split('\n')[0], 'Feedback · app · 0.1.0 · ru');
  assert.ok(text.includes('\nHello\n'));
  assert.ok(text.includes('Reply to: me@example.com'));
  assert.ok(text.includes('OS: macOS, arm64'));
  assert.ok(text.includes('Hands: 100 cash, 5 tournament · 1 databases'));
  assert.ok(text.includes('• import'));
  const noTech = telegramText({ message: 'Hi there', source: 'site', lang: 'en' }, 'site');
  assert.ok(noTech.includes('No reply address'));
  assert.ok(!noTech.includes('Technical info'));
  const long = telegramText({ message: 'x'.repeat(5000), source: 'site', lang: 'en' }, 'site');
  assert.equal(long.length, 4096);
});

test('site feedback never includes diagnostics, even if supplied by a modified client', () => {
  const tech = { app_version: '0.1.0', hands: 1234 };
  const body = feedbackBody({ ...DRAFT, email: '' }, 'site', 'ru', tech, 6000);
  assert.equal(body.tech, undefined);
  assert.equal(body.email, undefined);
  const result = parseFeedback({ ...body, tech });
  assert.equal(result.kind, 'ok');
  if (result.kind === 'ok') assert.deepEqual(result.feedback, { message: DRAFT.message.trim(), source: 'site', lang: 'ru' });
});

test('the feedback relay reports a missing configuration or failed delivery and accepts a successful response', async (t) => {
  const seen: { init?: RequestInit } = {};
  const relay = t.mock.method(globalThis, 'fetch', fakeFetch(200, { ok: true }, seen));
  const env = process.env;
  t.after(() => { process.env = env; });
  process.env = { ...env };
  delete process.env.TELEGRAM_CHAT_ID;
  delete process.env.TELEGRAM_BOT_TOKEN;
  t.mock.method(console, 'error', () => {});
  const req = {
    method: 'POST', headers: { origin: 'https://mimirpoker.com' },
    body: JSON.stringify(feedbackBody({ ...DRAFT, email: '' }, 'site', 'ru', null, 6000)),
  } as VercelRequest;
  let status = 0;
  const res = {
    setHeader() { return this; },
    status(code: number) { status = code; return this; },
    json() { return this; },
  } as unknown as VercelResponse;
  await handleFeedback(req, res);
  assert.equal(status, 503);
  assert.equal(relay.mock.callCount(), 0);
  process.env.TELEGRAM_BOT_TOKEN = 'test';
  process.env.TELEGRAM_CHAT_ID = 'synthetic';
  await handleFeedback(req, res);
  assert.equal(status, 200);
  const payload = JSON.parse(String(seen.init?.body));
  assert.equal(payload.chat_id, 'synthetic');
  assert.ok(payload.text.includes(DRAFT.message.trim()));
  assert.equal(payload.link_preview_options.is_disabled, true);
  relay.mock.mockImplementation(fakeFetch(403, { ok: false }));
  await handleFeedback(req, res);
  assert.equal(status, 503);
});
