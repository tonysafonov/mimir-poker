import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import type { VercelRequest, VercelResponse } from '../api/_vercel.js';
import image from '../api/og-image.ts';
import preview from '../api/og.ts';
import { encodeHand } from '../src/lib/hand-codec.ts';
import type { HandDetail } from '../src/lib/api.ts';

// Use the app's encoder so this exercises a real legacy link with fictional data.
const d = encodeHand({
  stakes: 'NL10', bb_amount: 0.10, table_size: 2,
  board: { flop: [], turn: [], river: [] },
  players: [
    { seat: 1, position: 'SB', username: 'Hero', stack_bb: 100, card1: 'As', card2: 'Kh', won_bb: 1, is_hero: true },
    { seat: 2, position: 'BB', username: 'Player', stack_bb: 100, card1: null, card2: null, won_bb: -1, is_hero: false },
  ],
  actions: [
    { street: 'preflop', player: 'Hero', action: 'post_sb', amount_bb: 0.5 },
    { street: 'preflop', player: 'Player', action: 'post_bb', amount_bb: 1 },
    { street: 'preflop', player: 'Hero', action: 'raise', amount_bb: 3 },
    { street: 'preflop', player: 'Player', action: 'fold', amount_bb: null },
  ],
} as HandDetail);

async function invoke(handler: typeof preview | typeof image, data?: string) {
  const result = { status: 0, headers: new Headers(), body: Buffer.alloc(0) };
  const response = {
    setHeader(key: string, value: string) { result.headers.set(key, value); },
    status(code: number) { result.status = code; return this; },
    json() {},
    send(body: Buffer | string) { result.body = Buffer.from(body); },
    end() {},
  };
  await handler({ query: { d: data }, headers: { host: 'mimirpoker.com' } } as VercelRequest,
    response as unknown as VercelResponse);
  return result;
}

test('a fragment sends no hand to the server and bad image requests fail before rendering', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected fetch'); });
  assert.match((await invoke(preview)).body.toString(), /content="https:\/\/mimirpoker.com\/og.png"/);
  for (const data of [undefined, 'broken']) {
    assert.equal((await invoke(image, data)).status, 400);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('a renderer outage falls back temporarily without logging the hand', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }));
  const log = t.mock.method(console, 'error', () => {});
  const result = await invoke(image, d);
  assert.equal(result.status, 302);
  assert.equal(result.headers.get('location'), '/og.png');
  assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.deepEqual(log.mock.calls[0].arguments, ['Hand preview unavailable during', 'font']);
});

test('a valid legacy hand renders a 1200x630 PNG offline using the native renderer', async (t) => {
  // The locked HarfBuzz package ships an OFL font fixture. Only replace the remote font.
  const require = createRequire(import.meta.url);
  const font = await readFile(require.resolve('harfbuzzjs/test/fonts/noto/NotoSans-Regular.ttf'));
  t.mock.method(globalThis, 'fetch', async () => new Response(font));
  const html = (await invoke(preview, d)).body.toString();
  assert.ok(html.includes('NL10 | A♠ K♥'));
  assert.ok(html.includes('https://mimirpoker.com/api/og-image?d=' + d));
  const result = await invoke(image, d);
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('content-type'), 'image/png');
  assert.equal(result.body.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(result.body.readUInt32BE(16), 1200);
  assert.equal(result.body.readUInt32BE(20), 630);
  assert.ok(result.body.length > 1000 && result.body.length < 4_000_000);
});
