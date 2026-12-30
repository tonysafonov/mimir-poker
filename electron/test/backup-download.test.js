const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { watchBackupDownloads } = require('../backup-download');

const filename = 'ohm-backup-20261229-123456.duckdb';

function setup(isDev = false) {
  const messages = [];
  const session = new EventEmitter();
  const origin = isDev ? 'http://localhost:4242' : 'app://ohm';
  const mainFrame = { url: origin + '/databases', isDestroyed: () => false };
  const contents = { session, mainFrame, isDestroyed: () => false, send: (...args) => messages.push(args) };
  const win = Object.assign(new EventEmitter(), { webContents: contents, isDestroyed: () => false });
  watchBackupDownloads(win, isDev);
  function start({ name = filename, url = 'blob:' + origin + '/id', sender = contents, bytes = 1024 } = {}) {
    const item = Object.assign(new EventEmitter(), {
      getURL: () => url, getFilename: () => name, getReceivedBytes: () => bytes,
      getTotalBytes: () => 1024, getSavePath: () => '/private/folder/renamed.duckdb',
    });
    session.emit('will-download', {}, item, sender);
    return state => item.emit('done', {}, state);
  }
  return { messages, start, mainFrame, win, session };
}

test('only a completed backup updates the record, including after leaving Data', () => {
  for (const dev of [true, false]) {
    const { messages, start, mainFrame } = setup(dev);
    const finish = start();
    assert.deepEqual(messages, []);
    mainFrame.url = mainFrame.url.replace('/databases', '/home');
    finish('completed');
    start()('cancelled');
    assert.deepEqual(messages, [['backup-saved', { file: 'renamed.duckdb', bytes: 1024 }]]);
  }
});

test('cancel, interruption, short write, unrelated downloads and other windows cannot confirm a backup', () => {
  const { messages, start, mainFrame, win, session } = setup();
  start()('cancelled');
  start()('interrupted');
  start({ bytes: 512 })('completed');
  start({ name: 'mimir-chart.json' })('completed');
  start({ url: 'blob:app://ohm.example/id' })('completed');
  start({ sender: {} })('completed');
  const finish = start();
  mainFrame.url = 'https://example.test/';
  finish('completed');
  win.emit('closed');
  assert.equal(session.listenerCount('will-download'), 0);
  assert.deepEqual(messages, []);
});
