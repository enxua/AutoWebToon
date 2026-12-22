const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  getConfig: () => ipcRenderer.invoke('config:get'),
  setConfig: (patch) => ipcRenderer.invoke('config:set', patch),
  pickRoot: () => ipcRenderer.invoke('root:pick'),
  listEpisodes: () => ipcRenderer.invoke('episode:list'),
  loadEpisode: (n) => ipcRenderer.invoke('episode:load', n),
  upload: (payload) => ipcRenderer.invoke('upload:start', payload),
  diagnose: () => ipcRenderer.invoke('diagnose'),
  onLog: (fn) => ipcRenderer.on('log', (_e, entry) => fn(entry))
});
