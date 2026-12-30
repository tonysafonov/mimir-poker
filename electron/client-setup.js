// Paths and commands are chosen by the desktop, never by the renderer.
const clients = new Set(['codex', 'claude-desktop', 'claude-code', 'cursor']);

function clientSetup({ request }) {
  let busy = false;
  return async client => {
    if (!clients.has(client)) return 'invalid_request';
    if (busy) return 'busy';
    busy = true;
    try {
      const answer = await request('setup-client', { client });
      return answer.result?.configured ? 'configured' : answer.error?.code || 'storage_error';
    } catch {
      return 'storage_error';
    } finally {
      busy = false;
    }
  };
}

module.exports = { clientSetup };
