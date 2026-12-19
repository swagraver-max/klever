'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('kleverSuggest', {
  onRender: (cb) => { ipcRenderer.on('suggest:render', (_e, p) => cb(p)); },
  onHighlight: (cb) => { ipcRenderer.on('suggest:highlight', (_e, i) => cb(i)); },
  pick: (index) => ipcRenderer.send('suggest:pick', index),
  size: (h) => ipcRenderer.send('suggest:size', h)
});

contextBridge.exposeInMainWorld('kleverTheme', {
  get: () => ipcRenderer.invoke('theme:current'),
  on: (cb) => { ipcRenderer.on('theme:update', (_e, id) => cb(id)); }
});
