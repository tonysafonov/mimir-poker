const path = require('node:path');
const { APP_ORIGIN, DEV_ORIGIN, trustedContents } = require('./window-security');

// The renderer can start a download, but only Electron knows how it ended.
function watchBackupDownloads(win, isDev) {
  const { session } = win.webContents;
  const prefix = 'blob:' + (isDev ? DEV_ORIGIN : APP_ORIGIN) + '/';
  const watch = (_event, item, sender) => {
    if (!sender || sender !== trustedContents(win, isDev) || !item.getURL().startsWith(prefix)) return;
    const name = item.getFilename();
    if (!/^ohm-backup(?:-\d{8}-\d{6})?\.duckdb$/.test(name)) return;
    item.once('done', (_event, state) => {
      if (state !== 'completed' || sender !== trustedContents(win, isDev)) return;
      const bytes = item.getReceivedBytes();
      if (bytes <= 0 || (item.getTotalBytes() > 0 && bytes !== item.getTotalBytes())) return;
      sender.send('backup-saved', { file: path.basename(item.getSavePath()) || name, bytes });
    });
  };
  session.on('will-download', watch);
  win.once('closed', () => session.removeListener('will-download', watch));
}

module.exports = { watchBackupDownloads };
