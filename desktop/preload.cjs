// The only thing the page can ask of the desktop app: its updates (desktop/updater.mjs).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('LumenDesktop', {
  manualUpdate: process.platform === 'darwin',
  appVersion: () => ipcRenderer.sendSync('update:version'),
  updateState: () => ipcRenderer.sendSync('update:state'),
  autoUpdate: () => ipcRenderer.sendSync('update:auto'),
  setAutoUpdate: (on) => ipcRenderer.send('update:set-auto', on),
  checkUpdate: () => ipcRenderer.send('update:check'),
  installUpdate: () => ipcRenderer.send('update:install'),
});
