// Bridge between the desktop shell and the web app. Only these capabilities are exposed.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('localNotesNative', {
  platform: process.platform,
  // Menu bar commands ("new-page", "new-folder", "open-vault").
  onMenu(callback) {
    const handler = (_event, action) => callback(action);
    ipcRenderer.on('menu', handler);
    return () => ipcRenderer.removeListener('menu', handler);
  },
  // Keep the window frame in sync with the app's light/dark setting.
  setTheme: (mode) => ipcRenderer.send('set-theme', mode),
  // Keep the window above other apps (note mode's pin). Resolves to the new setting.
  setOnTop: (on) => ipcRenderer.invoke('win:on-top', !!on),
  // Native "choose folder" dialog; resolves to a path or null.
  pickFolder: () => ipcRenderer.invoke('pick-folder'),
  // Export the open page: asks where to save, then writes the PDF or HTML.
  // Resolves to { ok, path } or { ok: false, error, cancelled }.
  exportPage: (req) => ipcRenderer.invoke('export:page', req),
  revealFile: (file) => ipcRenderer.invoke('export:reveal', file),
  // Secret notes: text is encrypted/decrypted in the desktop app; opening one asks for Touch ID or
  // your password. Each call resolves to { ok, ... } or { ok: false, error, cancelled }.
  secrets: {
    encrypt: (value) => ipcRenderer.invoke('secret:encrypt', value),
    reveal: (token) => ipcRenderer.invoke('secret:reveal', token),
    lock: () => ipcRenderer.invoke('secret:lock'),
    status: () => ipcRenderer.invoke('secret:status'),
  },
  // Email inbox: emails sent to a Fastmail address are appended to a page. Settings live in the app.
  inbox: {
    get: () => ipcRenderer.invoke('inbox:get'),
    save: (patch) => ipcRenderer.invoke('inbox:save', patch),
    setToken: (token) => ipcRenderer.invoke('inbox:set-token', token),
    clearToken: () => ipcRenderer.invoke('inbox:clear-token'),
    check: () => ipcRenderer.invoke('inbox:check'),
    onStatus(callback) {
      const handler = (_event, status) => callback(status);
      ipcRenderer.on('inbox:status', handler);
      return () => ipcRenderer.removeListener('inbox:status', handler);
    },
  },
  // "Edit with AI" for highlighted text: one instruction in, the edited text back (nothing is changed
  // here; the page applies it after a preview). Resolves to { ok, text } or { ok: false, error, cancelled }.
  ai: {
    edit: (id, req) => ipcRenderer.invoke('ai:edit', id, req),
    cancel: (id) => ipcRenderer.invoke('ai:cancel', id),
  },
  // Embedded terminal: a shell in the vault folder, run by the desktop app.
  terminal: {
    start: (opts) => ipcRenderer.invoke('term:start', opts),
    write: (id, data) => ipcRenderer.send('term:write', id, data),
    resize: (id, cols, rows) => ipcRenderer.send('term:resize', id, cols, rows),
    kill: (id) => ipcRenderer.send('term:kill', id),
    onData(callback) {
      const handler = (_event, id, data) => callback(id, data);
      ipcRenderer.on('term:data', handler);
      return () => ipcRenderer.removeListener('term:data', handler);
    },
    onExit(callback) {
      const handler = (_event, id, code) => callback(id, code);
      ipcRenderer.on('term:exit', handler);
      return () => ipcRenderer.removeListener('term:exit', handler);
    },
  },
});
