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
