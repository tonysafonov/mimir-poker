import assert from 'node:assert/strict';
import { test } from 'node:test';
import { counter, demoActions, outbound } from '../landing/analytics.ts';
import { RELEASES_URL } from '../src/lib/electron.ts';

const SITE = 'https://mimirpoker.com';
const HOST = 'https://stats.example.org';
const ID = '12345678-1234-4321-9876-abcdef123456';

function visit(path: string, lang = 'en', host = HOST, id = ID) {
  const requests: Request[] = [];
  const page = new URL(path, SITE);
  const count = counter(page, 'https://github.com/private?name=Pat', lang, host, id, async (input, init) => {
    requests.push(new Request(input, init));
    throw new Error('Blocked by browser');
  });
  return { count, requests };
}

test('no analytics on the hand viewer, previews, unknown routes or an incomplete configuration', () => {
  for (const path of ['/hand?d=Pat', '/hand#d=Pat', '/hand/', '/privacy.html', '/other', 'https://preview.example.org/']) {
    assert.equal(visit(path).requests.length, 0, path);
  }
  for (const host of ['', 'not a URL', SITE, 'http://stats.example.org', HOST + '/private', HOST + '?d=Pat', 'https://Pat@stats.example.org']) {
    assert.equal(visit('/', 'en', host).requests.length, 0, host);
  }
  for (const id of ['', 'Pat']) assert.equal(visit('/', 'en', HOST, id).requests.length, 0);
});

test('Umami receives only fixed fields, even with sensitive input and a blocked request', async () => {
  const { count, requests } = visit('/ru?email=pat@example.org#d=Pat', 'ru');
  assert.ok(count);
  count('click_github');
  count('Pat' as never); // Untrusted postMessage value
  assert.equal(requests.length, 2);
  for (const [i, request] of requests.entries()) {
    assert.equal(request.url, HOST + '/api/send');
    assert.equal(request.method, 'POST');
    assert.equal(request.referrerPolicy, 'no-referrer');
    assert.equal(request.credentials, 'omit');
    assert.equal(request.redirect, 'error');
    assert.deepEqual(await request.json(), {
      type: 'event',
      payload: {
        website: ID, hostname: 'mimirpoker.com', url: '/ru', language: 'ru', tag: 'github',
        ...(i ? { name: 'click_github' } : {}),
      },
    });
  }
});

const click = { type: 'click', isTrusted: true } as MouseEvent;
const names = (requests: Request[]) => Promise.all(requests.map(async r => (await r.json()).payload.name));

test('lazy iframe loads, scrolls and remounts never inflate the demo funnel', async () => {
  const { requests, count } = visit('/');
  assert.ok(count);
  const frame = demoActions(count, true);
  frame.route('/home');
  frame.route('/explore/stats');
  for (const event of [{ type: 'click', isTrusted: false }, { type: 'scroll', isTrusted: true }, { type: 'keydown', key: 'PageDown', isTrusted: true }]) {
    assert.equal(frame.activate(event as MouseEvent | KeyboardEvent), false);
  }
  assert.equal(requests.length, 1);
  assert.equal(frame.activate(click), true);
  frame.route('/players/private');
  frame.route('/explore/spots');
  assert.equal(frame.activate(click), false);
  const nextFrame = demoActions(count, true);
  nextFrame.route('/explore/spots');
  nextFrame.activate(click);
  count('demo_replayer');
  count('demo_replayer');
  assert.deepEqual(await names(requests), [undefined, 'demo_open', 'demo_first_action', 'demo_stats', 'demo_spots', 'demo_replayer']);
});

test('standalone demo opens separately from the first action in either language', async () => {
  for (const lang of ['en', 'ru']) {
    const { requests, count } = visit('/demo.html?screen=/private&lang=' + lang, lang);
    assert.ok(count);
    const demo = demoActions(count, false);
    demo.route('/explore/stats');
    assert.equal(requests.length, 3);
    const { payload } = await requests[0].clone().json();
    assert.equal(payload.url, '/demo.html');
    assert.equal(payload.language, lang);
    demo.activate({ type: 'keydown', key: 'Enter', isTrusted: true } as KeyboardEvent);
    assert.deepEqual(await names(requests), [undefined, 'demo_open', 'demo_stats', 'demo_first_action']);
  }
});

test('count outbound clicks by destination and distinguish release assets from repository links', () => {
  assert.equal(outbound('https://github.com/org/repo/issues?draft=Pat'), 'click_github');
  assert.equal(outbound('https://t.me/private'), 'click_telegram');
  assert.equal(outbound('https://t.me.example.org'), undefined);
  assert.equal(outbound(SITE + '/hand?d=Pat'), undefined);
  for (const name of ['Mimir-Poker-Setup.exe', 'Mimir-Poker-arm64.dmg', 'Mimir-Poker-x64.zip', 'Mimir-Poker.AppImage']) {
    assert.equal(outbound(`${RELEASES_URL}/latest/download/${name}`), 'click_download');
    assert.equal(outbound(`${RELEASES_URL}/download/v0.1.0/${name}`), 'click_download');
  }
  for (const name of ['latest.yml', 'Mimir-Poker-Setup.exe.blockmap', 'SHA256SUMS.txt']) {
    assert.equal(outbound(`${RELEASES_URL}/latest/download/${name}`), 'click_github');
  }
});
