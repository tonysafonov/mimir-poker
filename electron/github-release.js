// A manual check returns only a version and plain text. Never trust an asset URL from a release.
const MAX_REDIRECTS = 3;
const MAX_BYTES = 1024 * 1024;

function isReleaseEndpoint(url) {
  return url.origin === 'https://api.github.com' && !url.username && !url.password
    && !url.search && !url.hash
    && /^\/(?:repos\/[\w.-]+\/[\w.-]+|repositories\/\d+)\/releases\/latest$/.test(url.pathname);
}

async function readRelease(response) {
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > MAX_BYTES) throw new Error('Release metadata is too large');
    chunks.push(chunk);
  }
  const release = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (typeof release?.tag_name !== 'string' || !/^v\d{1,9}\.\d{1,9}\.\d{1,9}$/.test(release.tag_name)) {
    throw new Error('Invalid release tag');
  }
  return {
    version: release.tag_name.slice(1),
    releaseNotes: typeof release.body === 'string' ? release.body : null,
  };
}

/** GitHub can redirect after a repo rename. Validate each hop before making the request. */
async function checkForUpdates(endpoint, currentVersion, fetchImpl = fetch) {
  const signal = AbortSignal.timeout(15000);
  let url = new URL(endpoint);
  for (let hop = 0; hop <= MAX_REDIRECTS && isReleaseEndpoint(url); hop++) {
    const response = await fetchImpl(url, {
      headers: { 'User-Agent': 'mimir-poker', Accept: 'application/vnd.github+json' },
      redirect: 'manual',
      signal,
    });
    if (response.status === 200) {
      const info = await readRelease(response);
      const current = currentVersion.split('.').map(Number);
      const latest = info.version.split('.').map(Number);
      const diff = latest.findIndex((part, i) => part !== current[i]);
      return diff !== -1 && latest[diff] > current[diff] ? info : null;
    }
    await response.body?.cancel();
    const target = response.headers.get('location');
    if (!target || ![301, 302, 303, 307, 308].includes(response.status)) break;
    url = new URL(target, url);
  }
  throw new Error('Could not check for updates');
}

module.exports = { checkForUpdates };
