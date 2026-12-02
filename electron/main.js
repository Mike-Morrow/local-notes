// Local Notes desktop app (Electron main process).
//
// Starts the same server the browser version uses, on a private port, and shows the app in
// native windows. ⌘-click / "Open in new tab" opens a native macOS window tab; ⇧-click /
// "Open in new window" opens a separate window. Web links open in your default browser.

import { app, BrowserWindow, Menu, dialog, ipcMain, nativeTheme, screen, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server/app.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isMac = process.platform === 'darwin';
const REPO_URL = 'https://github.com/Mike-Morrow/local-notes';

let server = null;
let baseUrl = null;

// One copy of the app at a time; launching it again just focuses the existing window.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (!win) return createWindow();
    if (win.isMinimized()) win.restore();
    win.focus();
  });
}

// ---- window size/position memory ----
const stateFile = () => path.join(app.getPath('userData'), 'window-state.json');
function loadState() {
  try {
    return JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
  } catch {
    return {};
  }
}
function saveState(win) {
  if (win.isDestroyed() || win.isFullScreen()) return;
  try {
    fs.writeFileSync(stateFile(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() }));
  } catch {}
}
const onScreen = (b) =>
  screen.getAllDisplays().some(({ workArea: a }) => b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y >= a.y - 10 && b.y < a.y + a.height - 80);

const isAppUrl = (u) => {
  try {
    return new URL(u).origin === new URL(baseUrl).origin;
  } catch {
    return false;
  }
};
const isExternal = (u) => /^(https?|mailto):/i.test(u);

// ---- windows ----
/**
 * @param {object} o
 * @param {string} [o.hash]        route to open, e.g. "#/Work/Plan.md"
 * @param {BrowserWindow} [o.tabOf] open as a native tab of this window (macOS)
 * @param {boolean} [o.background] keep the current tab focused
 * @param {boolean} [o.cascade]    offset a new window from the current one
 */
function createWindow({ hash = '', tabOf = null, background = false, cascade = false } = {}) {
  const state = loadState();
  const opts = {
    width: state.width || 1280,
    height: state.height || 860,
    minWidth: 640,
    minHeight: 420,
    title: 'Local Notes',
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#191919' : '#ffffff',
    tabbingIdentifier: 'local-notes',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      spellcheck: true,
    },
  };
  const from = BrowserWindow.getFocusedWindow();
  if (cascade && from) {
    const [x, y] = from.getPosition();
    Object.assign(opts, { x: x + 28, y: y + 28 });
  } else if (!tabOf && state.x != null && onScreen(state)) {
    Object.assign(opts, { x: state.x, y: state.y });
  }

  const win = new BrowserWindow(opts);
  if (tabOf && isMac && !tabOf.isDestroyed()) tabOf.addTabbedWindow(win);
  win.once('ready-to-show', () => {
    if (state.maximized && !tabOf && !cascade) win.maximize();
    if (background && tabOf && !tabOf.isDestroyed()) {
      win.showInactive();
      tabOf.focus();
    } else win.show();
  });

  // Links that want a new tab/window: our pages open in the app, web links in the browser.
  win.webContents.setWindowOpenHandler(({ url, disposition, features }) => {
    // Attachments (PDFs, documents…) open in their default Mac app, e.g. Preview.
    if (isAppUrl(url) && new URL(url).pathname.startsWith('/vault-file/') && server?.vault()) {
      const root = server.vault();
      const file = path.resolve(root, decodeURIComponent(new URL(url).pathname.slice('/vault-file/'.length)));
      if (file.startsWith(root + path.sep)) shell.openPath(file);
      return { action: 'deny' };
    }
    if (isAppUrl(url)) {
      const target = new URL(url).hash;
      if (disposition === 'new-window' || /popup/.test(features || '')) createWindow({ hash: target, cascade: true });
      else createWindow({ hash: target, tabOf: win, background: disposition === 'background-tab' });
    } else if (isExternal(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (isAppUrl(url)) return;
    e.preventDefault();
    if (isExternal(url)) shell.openExternal(url);
  });

  for (const ev of ['resized', 'moved', 'close']) win.on(ev, () => saveState(win));
  win.loadURL(`${baseUrl}/${hash}`);
  return win;
}

const currentHash = (win) => {
  try {
    return new URL(win.webContents.getURL()).hash;
  } catch {
    return '';
  }
};
const send = (action) => BrowserWindow.getFocusedWindow()?.webContents.send('menu', action);

// ---- menu ----
function buildMenu() {
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'New Page', accelerator: 'CmdOrCtrl+N', click: () => send('new-page') },
        { label: 'New Folder', accelerator: 'Alt+CmdOrCtrl+N', click: () => send('new-folder') },
        { type: 'separator' },
        {
          label: 'New Tab',
          accelerator: 'CmdOrCtrl+T',
          click: () => {
            const from = BrowserWindow.getFocusedWindow();
            createWindow({ hash: from ? currentHash(from) : '', tabOf: from });
          },
        },
        {
          label: 'New Window',
          accelerator: 'Shift+CmdOrCtrl+N',
          click: () => {
            const from = BrowserWindow.getFocusedWindow();
            createWindow({ hash: from ? currentHash(from) : '', cascade: true });
          },
        },
        { type: 'separator' },
        { label: 'Search…', accelerator: 'CmdOrCtrl+P', click: () => send('search') },
        { type: 'separator' },
        { label: 'Open Vault…', accelerator: 'CmdOrCtrl+O', click: () => send('open-vault') },
        {
          label: 'Show Vault in Finder',
          click: () => server?.vault() && shell.openPath(server.vault()),
        },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        {
          label: 'Back',
          accelerator: 'CmdOrCtrl+[',
          click: () => {
            const h = BrowserWindow.getFocusedWindow()?.webContents.navigationHistory;
            if (h?.canGoBack()) h.goBack();
          },
        },
        {
          label: 'Forward',
          accelerator: 'CmdOrCtrl+]',
          click: () => {
            const h = BrowserWindow.getFocusedWindow()?.webContents.navigationHistory;
            if (h?.canGoForward()) h.goForward();
          },
        },
        { type: 'separator' },
        { label: 'Toggle Sidebar', accelerator: 'CmdOrCtrl+\\', click: () => send('toggle-sidebar') },
        { label: 'Toggle Dark Mode', accelerator: 'Shift+CmdOrCtrl+D', click: () => send('toggle-theme') },
        { type: 'separator' },
        { role: 'reload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [{ label: 'Local Notes on GitHub', click: () => shell.openExternal(REPO_URL) }],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// The app's light/dark/system setting also drives the native window frame.
ipcMain.on('set-theme', (_e, mode) => {
  if (['system', 'light', 'dark'].includes(mode)) nativeTheme.themeSource = mode;
});

// Native folder picker for the "Open vault" dialog.
ipcMain.handle('pick-folder', async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showOpenDialog(win, {
    title: 'Choose a folder to use as your vault',
    buttonLabel: 'Open as Vault',
    properties: ['openDirectory', 'createDirectory'],
  });
  return r.canceled ? null : r.filePaths[0];
});

// ---- lifecycle ----
app.whenReady().then(async () => {
  try {
    server = await startServer({ port: 0, hosts: ['127.0.0.1'], dist: path.join(app.getAppPath(), 'dist') });
  } catch (e) {
    dialog.showErrorBox('Local Notes could not start', String(e?.message || e));
    app.quit();
    return;
  }
  baseUrl = `http://127.0.0.1:${server.port}`;
  buildMenu();
  createWindow();
  app.on('activate', () => {
    if (!BrowserWindow.getAllWindows().length) createWindow();
  });
});

// macOS apps keep running with no windows open; elsewhere, closing the last window quits.
app.on('window-all-closed', () => {
  if (!isMac) app.quit();
});

let closing = false;
app.on('before-quit', (e) => {
  if (closing || !server) return;
  e.preventDefault();
  closing = true;
  // Give open pages a moment to save, then stop the server.
  Promise.all(
    BrowserWindow.getAllWindows().map((w) => w.webContents.executeJavaScript('window.__flushNotes?.()', true).catch(() => {})),
  )
    .catch(() => {})
    .finally(() => server.close().finally(() => app.quit()));
});
