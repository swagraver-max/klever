'use strict';
const { contextBridge, ipcRenderer } = require('electron');

function on(channel, cb) {
  const allowed = ['tabs:update', 'win:state', 'ui:focus-omnibox', 'toast', 'bookmarks:update', 'theme:update', 'background:update', 'downloads:update', 'suggest:pick'];
  if (!allowed.includes(channel)) return () => {};
  const handler = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

contextBridge.exposeInMainWorld('klever', {
  tabs: {
    create: (url, background) => ipcRenderer.send('tabs:create', url, !!background),
    close: (id) => ipcRenderer.send('tabs:close', id),
    activate: (id) => ipcRenderer.send('tabs:activate', id)
  },
  nav: {
    go: (input) => ipcRenderer.send('nav:go', input),
    action: (action) => ipcRenderer.send('nav:action', action),
    focusPage: () => ipcRenderer.send('nav:focus-page')
  },
  chromeHeight: (h) => ipcRenderer.send('ui:chrome-height', h),
  ui: {
    ready: () => ipcRenderer.send('ui:ready')
  },
  win: {
    minimize: () => ipcRenderer.send('win:minimize'),
    maximize: () => ipcRenderer.send('win:maximize'),
    close: () => ipcRenderer.send('win:close')
  },
  menu: {
    toggle: () => ipcRenderer.send('menu:toggle')
  },
  ext: {
    popup: (anchor) => ipcRenderer.send('ext:popup', anchor)
  },
  downloads: {
    popup: (anchor) => ipcRenderer.send('dl:popup', anchor)
  },
  suggest: {
    query: (q) => ipcRenderer.invoke('suggest:query', String(q || '')),
    show: (payload) => ipcRenderer.send('suggest:show', payload),
    hide: () => ipcRenderer.send('suggest:hide'),
    highlight: (index) => ipcRenderer.send('suggest:highlight', index)
  },
  app: {
    quit: () => ipcRenderer.send('app:quit'),
    devtools: () => ipcRenderer.send('app:devtools'),
    openExternal: (url) => ipcRenderer.send('app:open-external', url)
  },
  on
});
