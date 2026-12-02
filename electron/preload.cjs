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
  // Native "choose folder" dialog; resolves to a path or null.
  pickFolder: () => ipcRenderer.invoke('pick-folder'),
});
