// Local Notes desktop app (Electron main process).
//
// Starts the same server the browser version uses, on a private port, and shows the app in
// native windows. ⌘-click / "Open in new tab" opens a native macOS window tab; ⇧-click /
// "Open in new window" opens a separate window. Web links open in your default browser.

import { app, BrowserWindow, Menu, clipboard, dialog, ipcMain, nativeTheme, screen, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server/app.js';
import { setupSecrets } from './secrets.js';
import { setupInbox, stopInbox } from './inbox.js';
import { cancelAllAi, setupAi } from './ai.js';
import { killAllTerminals, setupTerminal, terminalCount } from './terminal.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isMac = process.platform === 'darwin';
const REPO_URL = 'https://github.com/Mike-Morrow/local-notes';
const APP_PORT = 47474; // the desktop app's own port (the browser version uses 4747)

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
  // A window shrunk to note size isn't remembered, so new windows still open at a normal size.
  const b = win.getNormalBounds();
  if (b.width < NOTE_W || b.height < NOTE_H) return;
  try {
    fs.writeFileSync(stateFile(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() }));
  } catch {}
}
const NOTE_W = 600; // window sizes below these are note mode (see src/App.jsx)
const NOTE_H = 400;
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
    // Small enough for note mode: below about 600×400 the app shows just the page, like a sticky note.
    minWidth: 260,
    minHeight: 180,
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

  win.webContents.on('context-menu', (_e, params) => {
    const template = contextMenuTemplate(win, params);
    if (template.length) Menu.buildFromTemplate(template).popup({ window: win });
  });

  for (const ev of ['resized', 'moved', 'close']) win.on(ev, () => saveState(win));
  win.loadURL(`${baseUrl}/${hash}`);
  return win;
}

// Right-click menu for text: spelling suggestions, Add to Dictionary, cut/copy/paste, and web
// links. (Electron shows no menu unless the app builds one. The sidebar has its own menus,
// which stop this one from appearing.)
function contextMenuTemplate(win, params) {
  const wc = win.webContents;
  const items = [];
  const sep = () => items.length && items[items.length - 1].type !== 'separator' && items.push({ type: 'separator' });
  if (params.misspelledWord) {
    const suggestions = (params.dictionarySuggestions || []).slice(0, 6);
    // The app swaps the word in itself (reliable in the rich-text editor, and undoable).
    const replace = (word) => wc.send('menu', { type: 'replace-word', misspelled: params.misspelledWord, word, x: params.x, y: params.y });
    if (suggestions.length) for (const word of suggestions) items.push({ label: word, click: () => replace(word) });
    else items.push({ label: 'No Guesses Found', enabled: false });
    sep();
    items.push({ label: 'Add to Dictionary', click: () => wc.session.addWordToSpellCheckerDictionary(params.misspelledWord) });
    sep();
  }
  if (params.linkURL && isExternal(params.linkURL)) {
    items.push({ label: 'Open Link in Browser', click: () => shell.openExternal(params.linkURL) });
    items.push({ label: 'Copy Link', click: () => clipboard.writeText(params.linkURL) });
    sep();
  }
  const f = params.editFlags || {};
  // Highlighted text in a page: a quick AI edit of just that text (the page decides if it applies).
  if (params.isEditable && params.selectionText?.trim()) {
    items.push({ label: 'Edit with AI…', click: () => wc.send('menu', { type: 'ai-edit', x: params.x, y: params.y }) });
    items.push({ label: 'Comment', accelerator: 'Shift+CmdOrCtrl+M', click: () => wc.send('menu', { type: 'comment', x: params.x, y: params.y }) });
    sep();
  }
  if (params.isEditable) {
    items.push(
      { role: 'cut', enabled: !!f.canCut },
      { role: 'copy', enabled: !!f.canCopy },
      { role: 'paste', enabled: !!f.canPaste },
      { role: 'pasteAndMatchStyle', enabled: !!f.canPaste },
      { type: 'separator' },
      { role: 'selectAll', enabled: !!f.canSelectAll },
    );
  } else if (params.selectionText?.trim()) {
    items.push({ role: 'copy' });
  }
  while (items.length && items[items.length - 1].type === 'separator') items.pop();
  return items;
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
        { label: 'New Secret Note', accelerator: 'Shift+CmdOrCtrl+L', click: () => send('new-secret-note') },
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
    {
      // Undo/Redo go through the app: with a note selected in the sidebar, Undo restores the
      // last deleted note; while typing, it undoes text as usual.
      label: 'Edit',
      submenu: [
        { label: 'Undo', accelerator: 'CmdOrCtrl+Z', click: () => send('undo') },
        { label: 'Redo', accelerator: 'Shift+CmdOrCtrl+Z', click: () => send('redo') },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'pasteAndMatchStyle' },
        { role: 'delete' },
        { role: 'selectAll' },
      ],
    },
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
        { label: 'Hide / Show Page List', accelerator: 'Alt+CmdOrCtrl+\\', click: () => send('toggle-lists') },
        { label: 'Toggle Dark Mode', accelerator: 'Shift+CmdOrCtrl+D', click: () => send('toggle-theme') },
        { label: 'Toggle Terminal', accelerator: 'Ctrl+`', click: () => send('toggle-terminal') },
        { label: 'Toggle Formatting Toolbar', accelerator: 'Alt+CmdOrCtrl+F', click: () => send('toggle-toolbar') },
        { label: 'Page History…', accelerator: 'Shift+CmdOrCtrl+H', click: () => send('page-history') },
        { label: 'Show / Hide Secret Notes', accelerator: 'Shift+CmdOrCtrl+K', click: () => send('toggle-secret-notes') },
        { label: 'Email Inbox…', click: () => send('email-inbox') },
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
// Note mode's pin: keep this window above other apps' windows. Returns the current setting.
ipcMain.handle('win:on-top', (e, on) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (!win || !isAppUrl(e.senderFrame?.url || e.sender.getURL())) return false;
  if (typeof on === 'boolean') win.setAlwaysOnTop(on, 'floating');
  return win.isAlwaysOnTop();
});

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

// For automated tests: the right-click menu that would appear for given params (labels only).
global.__terminalCount = () => terminalCount();
global.__contextMenuLabels = (params) =>
  contextMenuTemplate(BrowserWindow.getAllWindows()[0], params).map((i) => i.label || i.role || i.type);
global.__contextMenuClick = (params, label) =>
  contextMenuTemplate(BrowserWindow.getAllWindows()[0], params).find((i) => i.label === label)?.click?.();

// ---- lifecycle ----
app.whenReady().then(async () => {
  try {
    // A fixed port keeps the app's address the same between launches, so things it remembers
    // in the window (sidebar state, expanded folders, appearance) stick. Fall back to any port.
    const dist = path.join(app.getAppPath(), 'dist');
    try {
      server = await startServer({ port: APP_PORT, hosts: ['127.0.0.1'], dist });
    } catch {
      server = await startServer({ port: 0, hosts: ['127.0.0.1'], dist });
    }
  } catch (e) {
    dialog.showErrorBox('Local Notes could not start', String(e?.message || e));
    app.quit();
    return;
  }
  baseUrl = `http://127.0.0.1:${server.port}`;
  setupTerminal({ getVault: () => server?.vault(), isAppUrl, getBaseUrl: () => baseUrl });
  setupSecrets({ isAppUrl });
  setupAi({ isAppUrl });
  await setupInbox({ isAppUrl, getVault: () => server?.vault() }).catch((e) => console.warn('[local-notes] email inbox not started:', e.message));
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
  killAllTerminals();
  stopInbox();
  cancelAllAi();
  // Give open pages a moment to save, then stop the server.
  Promise.all(
    BrowserWindow.getAllWindows().map((w) => w.webContents.executeJavaScript('window.__flushNotes?.()', true).catch(() => {})),
  )
    .catch(() => {})
    .finally(() => server.close().finally(() => app.quit()));
});
