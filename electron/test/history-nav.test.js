const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const { attachHistoryNavigation, historyStep } = require('../history-nav');

test('the side buttons and the swipes map to back and forward', () => {
  assert.strictEqual(historyStep('app-command', 'browser-backward'), -1);
  assert.strictEqual(historyStep('app-command', 'browser-forward'), 1);
  assert.strictEqual(historyStep('app-command', 'media-play-pause'), null);
  assert.strictEqual(historyStep('swipe', 'left'), -1);
  assert.strictEqual(historyStep('swipe', 'right'), 1);
  assert.strictEqual(historyStep('swipe', 'up'), null);
});

function fakeWindow({ back, forward }) {
  const win = new EventEmitter();
  const calls = [];
  win.webContents = {
    navigationHistory: {
      canGoBack: () => back,
      canGoForward: () => forward,
      goBack: () => calls.push('back'),
      goForward: () => calls.push('forward'),
    },
  };
  return { win, calls };
}

test('a command moves the page history when there is somewhere to go', () => {
  const { win, calls } = fakeWindow({ back: true, forward: true });
  attachHistoryNavigation(win);
  win.emit('app-command', {}, 'browser-backward');
  win.emit('swipe', {}, 'right');
  win.emit('app-command', {}, 'browser-refresh');
  assert.deepStrictEqual(calls, ['back', 'forward']);
});

test('nothing happens at either end of the history', () => {
  const { win, calls } = fakeWindow({ back: false, forward: false });
  attachHistoryNavigation(win);
  win.emit('app-command', {}, 'browser-backward');
  win.emit('swipe', {}, 'right');
  assert.deepStrictEqual(calls, []);
});
