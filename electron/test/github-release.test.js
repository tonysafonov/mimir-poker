const test = require('node:test');
const assert = require('node:assert/strict');
const { checkForUpdates } = require('../github-release');

const endpoint = 'https://api.github.com/repos/owner/project/releases/latest';
const redirect = (location) => new Response(null, { status: 301, headers: { location } });

test('a renamed repo can redirect to the GitHub release API, returning only metadata', async () => {
  const calls = [];
  const result = await checkForUpdates(endpoint, '0.9.3', async (url, init) => {
    calls.push(url.href);
    assert.equal(init.redirect, 'manual');
    if (calls.length === 1) return redirect('/repositories/123/releases/latest');
    return Response.json({
      tag_name: 'v0.10.0', body: '<b>notes</b>',
      assets: [{ browser_download_url: 'https://example.test/setup.exe' }],
    });
  });
  assert.deepEqual(calls, [endpoint, 'https://api.github.com/repositories/123/releases/latest']);
  assert.deepEqual(result, { version: '0.10.0', releaseNotes: '<b>notes</b>' });
});

test('untrusted initial endpoints and redirect targets are never requested', async () => {
  for (const target of [
    'http://api.github.com/repos/owner/project/releases/latest',
    'https://api.github.com.example.test/repos/owner/project/releases/latest',
    'https://api.github.com:8443/repos/owner/project/releases/latest',
    'https://other@api.github.com/repos/owner/project/releases/latest',
    'https://api.github.com/repos/owner/project/releases/assets/1',
    'file:///repos/owner/project/releases/latest',
    'https://[',
  ]) {
    const calls = [];
    const request = async (url) => {
      calls.push(url.href);
      return redirect(target);
    };
    await assert.rejects(checkForUpdates(target, '0.1.0', request));
    await assert.rejects(checkForUpdates(endpoint, '0.1.0', request));
    assert.deepEqual(calls, [endpoint], target);
  }
});

test('the checker limits redirects and rejects failed or invalid responses', async () => {
  let calls = 0;
  await assert.rejects(checkForUpdates(endpoint, '0.1.0', async () => {
    calls++;
    return redirect(endpoint);
  }));
  assert.equal(calls, 4);
  for (const request of [
    () => new Response(null, { status: 404 }),
    () => new Response('bad JSON'),
    () => Response.json({}),
    () => Response.json({ tag_name: 'v1.2.3/../download' }),
    () => Response.json({ tag_name: 'v1.2.3', body: 'x'.repeat(1024 * 1024) }),
    () => { throw new Error('network unavailable'); },
  ]) {
    await assert.rejects(checkForUpdates(endpoint, '0.1.0', request));
  }
});

test('only a newer version is announced and non-text notes are omitted', async () => {
  const request = () => Response.json({ tag_name: 'v0.1.1', body: { html: 'notes' } });
  assert.equal(await checkForUpdates(endpoint, '0.1.1', request), null);
  assert.equal(await checkForUpdates(endpoint, '1.0.0', request), null);
  assert.deepEqual(await checkForUpdates(endpoint, '0.1.0', request), { version: '0.1.1', releaseNotes: null });
});
