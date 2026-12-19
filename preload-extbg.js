'use strict';
const { contextBridge, ipcRenderer, webFrame } = require('electron');
const { buildChromeApi } = require('./ext-api-preload.js');

function argValue(name) {
  const prefix = '--' + name + '=';
  const hit = process.argv.find((a) => typeof a === 'string' && a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : '';
}

let info = null;
try { info = ipcRenderer.sendSync('extrt:init', argValue('klever-ext-id')); } catch { info = null; }

if (info) {
  const api = buildChromeApi(info);
  try { contextBridge.exposeInMainWorld('__kleverExtApi', api); } catch (e) { console.error('[klever ext] expose', e); }
  try {
    webFrame.executeJavaScript('try{Object.defineProperty(globalThis,"chrome",{value:globalThis.__kleverExtApi,configurable:true,writable:true});Object.defineProperty(globalThis,"browser",{value:globalThis.__kleverExtApi,configurable:true,writable:true});}catch(e){console.error(e);}');
  } catch { /* ignore */ }

  // importScripts для классических service worker'ов: синхронная загрузка из пакета расширения
  const importScripts = (...urls) => {
    for (const raw of urls) {
      try {
        let rel = String(raw == null ? '' : raw);
        let abs;
        if (/^[a-z][a-z0-9+.-]*:\/\//i.test(rel)) abs = rel;
        else if (rel.startsWith('/')) abs = 'klever-ext://' + encodeURIComponent(info.runtimeId) + rel;
        else {
          const parts = (location.pathname || '/').split('/').slice(0, -1).join('/');
          abs = 'klever-ext://' + encodeURIComponent(info.runtimeId) + parts + '/' + rel;
        }
        abs = abs.replace(/\/\.\//g, '/');
        const xhr = new XMLHttpRequest();
        xhr.open('GET', abs, false);
        xhr.send(null);
        if (xhr.status >= 200 && xhr.status < 300) {
          // eslint-disable-next-line no-eval
          (0, eval)(xhr.responseText + '\n//# sourceURL=' + abs);
        }
      } catch (e) { console.error('[klever ext] importScripts', raw, e); }
    }
  };
  try { contextBridge.exposeInMainWorld('importScripts', importScripts); } catch { /* ignore */ }
  try { contextBridge.exposeInMainWorld('skipWaiting', () => Promise.resolve()); } catch { /* ignore */ }
  try {
    contextBridge.exposeInMainWorld('clients', {
      claim: () => Promise.resolve(),
      matchAll: () => Promise.resolve([]),
      get: () => Promise.resolve(null),
      openWindow: () => Promise.resolve(null)
    });
  } catch { /* ignore */ }
  try { contextBridge.exposeInMainWorld('registration', { update: () => Promise.resolve(), unregister: () => Promise.resolve(false), scope: '/' }); } catch { /* ignore */ }

  window.addEventListener('load', () => {
    setTimeout(() => {
      try {
        const ev = new Event('install');
        ev.waitUntil = () => {};
        window.dispatchEvent(ev);
        const ev2 = new Event('activate');
        ev2.waitUntil = () => {};
        setTimeout(() => { try { window.dispatchEvent(ev2); } catch { /* ignore */ } }, 30);
      } catch { /* ignore */ }
    }, 20);
  });
}
