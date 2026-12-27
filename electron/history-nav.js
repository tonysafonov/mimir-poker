// Back / Forward from the mouse's side buttons and the trackpad, for the window's page history
// (the frontend makes every screen and filter step a history entry: frontend/src/lib/modern/nav-history.ts).
// Windows and Linux send the side buttons as 'app-command'; a Mac sends a three-finger swipe as
// 'swipe' when the trackpad is set to swipe between pages with three fingers (two-finger swipes
// are not reported to the app). A Mac's side buttons reach the page, which handles them itself.

/** -1 = back, 1 = forward, null = not a history command. */
function historyStep(event, value) {
  if (event === 'app-command') {
    if (value === 'browser-backward') return -1;
    if (value === 'browser-forward') return 1;
  }
  // Swiping left goes back, as in the Mac's browsers. Not checked on a trackpad: chosen from
  // Electron's direction names
  if (event === 'swipe') {
    if (value === 'left') return -1;
    if (value === 'right') return 1;
  }
  return null;
}

/** Wires the window's app-command and swipe events to its page history. */
function attachHistoryNavigation(win) {
  const step = (event) => (_e, value) => {
    const dir = historyStep(event, value);
    const history = win.webContents.navigationHistory;
    if (dir === -1 && history.canGoBack()) history.goBack();
    if (dir === 1 && history.canGoForward()) history.goForward();
  };
  win.on('app-command', step('app-command'));
  win.on('swipe', step('swipe'));
}

module.exports = { historyStep, attachHistoryNavigation };
