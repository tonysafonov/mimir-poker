/**
 * The application menu: Electron's standard menus (by role, so the OS names and shortcuts stay) plus
 * a Help menu of our own: Send Feedback… opens the app's feedback window, the other items
 * open the website and the issue tracker in the browser. Pure: main.js passes the actions in.
 * Menu labels are English; the roles' menus are named by the OS.
 */

const WEBSITE_URL = 'https://mimirpoker.com';

/**
 * @param {{ isMac: boolean, repoUrl: string, openFeedback: () => void, openUrl: (url: string) => void }} o
 * @returns {Electron.MenuItemConstructorOptions[]}
 */
function menuTemplate({ isMac, repoUrl, openFeedback, openUrl }) {
  const help = {
    role: 'help',
    submenu: [
      { label: 'Send Feedback…', click: () => openFeedback() },
      { type: 'separator' },
      { label: 'Mimir Poker Website', click: () => openUrl(WEBSITE_URL) },
      { label: 'Report a Bug on GitHub', click: () => openUrl(`${repoUrl}/issues/new/choose`) },
      { label: 'Release Notes', click: () => openUrl(`${repoUrl}/releases`) },
    ],
  };
  return [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    { role: 'fileMenu' },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
    help,
  ];
}

module.exports = { menuTemplate, WEBSITE_URL };
