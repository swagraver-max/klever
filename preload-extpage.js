'use strict';
const { contextBridge, ipcRenderer, webFrame } = require('electron');
const { buildChromeApi } = require('./ext-api-preload.js');

let info = null;
try { info = ipcRenderer.sendSync('extrt:init', ''); } catch { info = null; }

if (info) {
  const api = buildChromeApi(info);
  try { contextBridge.exposeInMainWorld('__kleverExtApi', api); } catch (e) { console.error('[klever ext] expose', e); }
  try {
    webFrame.executeJavaScript('try{Object.defineProperty(globalThis,"chrome",{value:globalThis.__kleverExtApi,configurable:true,writable:true});Object.defineProperty(globalThis,"browser",{value:globalThis.__kleverExtApi,configurable:true,writable:true});}catch(e){console.error(e);}');
  } catch { /* ignore */ }
}

/* ------------------------------------------------- размер окна по контенту */

function reportSize() {
  try {
    const b = document.body;
    const de = document.documentElement;
    if (!b || !de) return;
    const rect = b.getBoundingClientRect();
    const w = Math.max(Math.ceil(rect.width), b.scrollWidth, de.offsetWidth && !b.style.width ? 0 : 0);
    const h = Math.max(Math.ceil(rect.height), b.scrollHeight);
    if (w > 0 && h > 0) ipcRenderer.send('extpage:size', w, h);
  } catch { /* ignore */ }
}

try {
  const startWatch = () => {
    reportSize();
    for (const ms of [120, 400, 900]) setTimeout(reportSize, ms);
    try {
      const ro = new ResizeObserver(() => reportSize());
      if (document.body) ro.observe(document.body);
      if (document.documentElement) ro.observe(document.documentElement);
    } catch { /* ignore */ }
    try {
      const mo = new MutationObserver(() => reportSize());
      if (document.body) mo.observe(document.body, { childList: true, subtree: true, attributes: true });
    } catch { /* ignore */ }
    window.addEventListener('load', reportSize);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startWatch, { once: true });
  else startWatch();
  window.addEventListener('resize', () => setTimeout(reportSize, 50));
} catch { /* ignore */ }
