// The helper can ask for analytics operations only. It never receives an HTTP URL or either
// backend credential. A connection, not a caller-supplied ID, owns the grant.
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const INPUT_LIMIT = 16 * 1024;
const OUTPUT_LIMIT = 64 * 1024;
const failure = (code = 'access_ended') => ({ error: { code, message: 'Reconnect in Mimir Poker.' } });

// A Linux AppImage mounts a temporary copy on each launch. A saved command
// must never point at that directory after the desktop process exits.
function studyCommand(resources, platform = process.platform, env = process.env) {
  if (platform === 'linux' && env.APPIMAGE) return { reason: 'appimage' };
  return path.join(resources, 'backend', platform === 'win32' ? 'ohm-backend.exe' : 'ohm-backend');
}

function backendRequest(port, session, broker) {
  return (operation, body, signal) => new Promise(resolve => {
    const req = http.request({
      method: 'POST', host: '127.0.0.1', port, path: '/api/platform/v1/' + operation, signal,
      headers: { 'Content-Type': 'application/json', 'X-OHM-Session': session, 'X-Mimir-Broker': broker },
      agent: false,
    }, res => {
      let response = '';
      res.setEncoding('utf8');
      res.on('data', chunk => {
        response += chunk;
        if (response.length > OUTPUT_LIMIT) res.destroy();
      });
      res.on('error', () => resolve(failure()));
      res.on('end', () => {
        try {
          if (res.statusCode === 200 && Buffer.byteLength(response) <= OUTPUT_LIMIT)
            return resolve(JSON.parse(response));
        } catch { /* Never forward server diagnostics. */ }
        resolve(failure());
      });
    });
    req.on('error', () => resolve(failure()));
    req.setTimeout(operation === 'call' ? 60000 : 5000, () => { resolve(failure('timeout')); req.destroy(); });
    req.end(JSON.stringify(body));
  });
}

// Per-user rendezvous. The single-use process secret also gates Windows named pipes, whose
// default ACLs may allow another user to connect. No direct socket access implies approval.
function startBroker(request, home = os.homedir(), showReplay) {
  const dir = path.join(home, '.mimir-poker');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const info = fs.lstatSync(dir);
  if (!info.isDirectory() || (process.platform !== 'win32' &&
    (info.uid !== process.getuid() || (info.mode & 0o077)))) throw Error('Unsafe study directory');
  const addressFile = path.join(dir, 'study.json');
  const id = crypto.randomBytes(12).toString('hex');
  const secret = crypto.randomBytes(32).toString('hex');
  const endpoint = process.platform === 'win32' ? '\\\\.\\pipe\\mimir-' + id : path.join(dir, id + '.sock');
  if (process.platform !== 'win32' && Buffer.byteLength(endpoint) > 100) throw Error('Study socket path too long');
  const connections = new Set();
  const server = net.createServer(socket => {
    connections.add(socket);
    const channel = crypto.randomBytes(16).toString('hex');
    let pending = false, connected = false, buffer = '';
    const controller = new AbortController();
    socket.on('error', () => socket.destroy());
    socket.on('close', () => {
      connections.delete(socket);
      controller.abort();
      if (connected) void request('disconnect', { channel }).catch(() => {});
    });
    socket.setTimeout(10000, () => socket.destroy());
    socket.setEncoding('utf8');
    socket.on('data', async chunk => {
      buffer += chunk;
      if (pending || Buffer.byteLength(buffer) > INPUT_LIMIT + 1) return socket.destroy();
      if (!buffer.includes('\n')) return;
      // Each request waits for the previous reply. Extra framing is a protocol error.
      if (buffer.indexOf('\n') !== buffer.length - 1) return socket.destroy();
      pending = true;
      try {
        const msg = JSON.parse(buffer);
        buffer = '';
        let answer;
        if (!connected) {
          if (typeof msg.secret !== 'string' || !/^[a-f0-9]{64}$/.test(msg.secret) ||
              !crypto.timingSafeEqual(Buffer.from(secret), Buffer.from(msg.secret))) return socket.destroy();
          answer = await request('connect', { channel });
          if (answer.result) {
            connected = true;
            if (socket.destroyed) return void request('disconnect', { channel }).catch(() => {});
            socket.setTimeout(0);
          }
        } else {
          const { method, params } = msg;
          if (typeof method !== 'string' || !params || Array.isArray(params) ||
            typeof params !== 'object') return socket.destroy();
          answer = await request('call', { channel, method, params }, controller.signal);
          // Clients can keep an old helper alive across a desktop update. It would
          // serialize every field as model text instead of moving the timeline into _meta.
          if (method === 'show' && msg.inlineReplay !== true && answer.result?._inline) {
            delete answer.result._inline;
          }
          // Never forward a local replay reference over stdio.
          if (method === 'show' && answer.result?._desktop) {
            const { _desktop, ...frame } = answer.result;
            answer = !socket.destroyed && showReplay?.(_desktop) ? { result: frame } : failure('desktop_unavailable');
          }
          if (answer.error?.code === 'access_ended') return socket.end(JSON.stringify(answer) + '\n');
        }
        const line = JSON.stringify(answer) + '\n';
        if (connected) socket.write(line);
        else socket.end(line);
      } catch { socket.destroy(); }
      finally { pending = false; }
    });
  });
  server.maxConnections = 64;
  let closed = false;
  const close = () => {
    closed = true;
    for (const socket of connections) socket.destroy();
    server.close();
    try {
      if (JSON.parse(fs.readFileSync(addressFile, 'utf8')).endpoint === endpoint) fs.unlinkSync(addressFile);
    } catch { /* Another instance may already have closed. */ }
  };
  return new Promise((resolve, reject) => {
    server.on('error', err => { if (!closed) close(); reject(err); });
    server.listen(endpoint, () => {
      try {
        if (process.platform !== 'win32') fs.chmodSync(endpoint, 0o600);
        const tmp = path.join(dir, id + '.tmp');
        fs.writeFileSync(tmp, JSON.stringify({ endpoint, secret }), { mode: 0o600, flag: 'wx' });
        fs.renameSync(tmp, addressFile);
        resolve(close);
      } catch (err) { close(); reject(err); }
    });
  });
}

module.exports = { studyCommand, startBroker, backendRequest };
