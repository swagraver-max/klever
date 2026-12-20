'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('kleverPerm', {
  state: () => ipcRenderer.invoke('perm:state'),
  decide: (payload) => ipcRenderer.invoke('perm:decide', payload)
});
