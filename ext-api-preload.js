'use strict';
/**
 * Полноценная среда chrome.* для страниц расширений Клевера:
 * всплывающих окон (action.default_popup), страниц настроек и фоновых
 * service worker'ов. Запросы уходят в главный процесс через IPC.
 */
const { ipcRenderer } = require('electron');

function buildChromeApi(init) {
  const info = init || {};
  const runtimeId = String(info.runtimeId || '');
  const extId = String(info.extId || '');
  const manifest = info.manifest || {};
  const messages = info.messages || {};

  const clone = (v) => {
    if (v === undefined) return undefined;
    try { return JSON.parse(JSON.stringify(v)); } catch { return v; }
  };

  const listeners = new Map();
  function makeEvent(name) {
    return {
      addListener(fn) {
        if (typeof fn !== 'function') return;
        const list = listeners.get(name) || [];
        if (!list.includes(fn)) {
          list.push(fn);
          listeners.set(name, list);
          if (/^webRequest\.|^runtime\.onMessage$|^runtime\.onConnect$/.test(name)) {
            try { ipcRenderer.send('extrt:listener', name, true); } catch { /* ignore */ }
          }
        }
      },
      removeListener(fn) {
        const list = listeners.get(name);
        if (!list) return;
        const i = list.indexOf(fn);
        if (i >= 0) {
          list.splice(i, 1);
          if (/^webRequest\.|^runtime\.onMessage$|^runtime\.onConnect$/.test(name) && list.length === 0) {
            try { ipcRenderer.send('extrt:listener', name, false); } catch { /* ignore */ }
          }
        }
      },
      hasListener(fn) { const list = listeners.get(name); return !!(list && list.includes(fn)); },
      hasListeners() { const list = listeners.get(name); return !!(list && list.length); }
    };
  }
  function getListeners(name) { return (listeners.get(name) || []).slice(); }

  function invokeCall(api, method, args, cb) {
    const p = ipcRenderer.invoke('extrt:call', api, method, args || []).then((res) => {
      if (res && res.ok) return res.result;
      const err = new Error((res && res.error) || 'Ошибка расширения');
      err.__kleverExtError = true;
      throw err;
    });
    if (typeof cb === 'function') {
      p.then((v) => { try { cb(v); } catch (e) { console.error('[klever ext]', e); } })
        .catch((err) => { console.error('[klever ext]', api + '.' + method, err && err.message); try { cb(undefined); } catch (e) { console.error(e); } });
      return undefined;
    }
    return p;
  }

  /** Метод chrome.* с поддержкой и Promise, и callback-стиля. */
  function apiMethod(api, method, opts) {
    const o = opts || {};
    return function (...rawArgs) {
      let cb;
      const args = rawArgs.slice();
      if (typeof args[args.length - 1] === 'function') cb = args.pop();
      let result;
      try {
        result = invokeCall(api, method, args, cb);
      } catch (e) {
        if (cb) { try { cb(undefined); } catch { /* ignore */ } return undefined; }
        return Promise.reject(e);
      }
      if (o.voidResult && !cb && result && typeof result.then === 'function') {
        return result.then(() => undefined);
      }
      return result;
    };
  }

  /* --------------------------------------------------------- runtime ports */
  const ports = new Map();
  let portSeq = 0;

  function makePort(portId, name, sender, isIncoming) {
    const messageListeners = [];
    const disconnectListeners = [];
    let connected = true;
    const rec = {
      port: null,
      connected: () => connected,
      message(msg) {
        for (const fn of messageListeners.slice()) {
          try { fn(msg, rec.port); } catch (e) { console.error('[klever ext] port message', e); }
        }
      },
      disconnect() {
        if (!connected) return;
        connected = false;
        rec.port.disconnect = () => {};
        for (const fn of disconnectListeners.slice()) {
          try { fn(rec.port); } catch (e) { console.error('[klever ext] port disconnect', e); }
        }
        ports.delete(portId);
      }
    };
    const port = {
      name: String(name || ''),
      sender: sender ? clone(sender) : undefined,
      postMessage(msg) {
        if (!connected) return;
        try { ipcRenderer.send('extrt:port-post', portId, clone(msg)); } catch (e) { console.error('[klever ext] port post', e); }
      },
      disconnect() {
        if (!connected) return;
        try { ipcRenderer.send('extrt:port-disconnect', portId); } catch { /* ignore */ }
        rec.disconnect();
      },
      onMessage: {
        addListener(fn) { if (typeof fn === 'function' && !messageListeners.includes(fn)) messageListeners.push(fn); },
        removeListener(fn) { const i = messageListeners.indexOf(fn); if (i >= 0) messageListeners.splice(i, 1); },
        hasListener(fn) { return messageListeners.includes(fn); }
      },
      onDisconnect: {
        addListener(fn) { if (typeof fn === 'function' && !disconnectListeners.includes(fn)) disconnectListeners.push(fn); },
        removeListener(fn) { const i = disconnectListeners.indexOf(fn); if (i >= 0) disconnectListeners.splice(i, 1); },
        hasListener(fn) { return disconnectListeners.includes(fn); }
      }
    };
    rec.port = port;
    ports.set(portId, rec);
    return port;
  }

  ipcRenderer.on('extrt:port-message', (_e, portId, message) => {
    const rec = ports.get(String(portId));
    if (rec) rec.message(message);
  });
  ipcRenderer.on('extrt:port-disconnect', (_e, portId) => {
    const rec = ports.get(String(portId));
    if (rec) rec.disconnect();
  });
  ipcRenderer.on('extrt:connect-incoming', (_e, payload) => {
    const p = payload || {};
    const port = makePort(String(p.portId), p.name, p.sender, true);
    const list = getListeners('runtime.onConnect');
    for (const fn of list) {
      try { fn(port); } catch (e) { console.error('[klever ext] onConnect', e); }
    }
  });

  /* ------------------------------------------------------- входящие события */
  ipcRenderer.on('extrt:event', (_e, payload) => {
    const p = payload || {};
    const list = getListeners(String(p.event || ''));
    for (const fn of list) {
      try { fn(...(Array.isArray(p.args) ? p.args : [])); } catch (e) { console.error('[klever ext] event ' + p.event, e); }
    }
  });

  function sendDispatchResult(reqId, responded, response) {
    try { ipcRenderer.send('extrt:dispatch-result', reqId, { responded: !!responded, response: clone(response) }); } catch { /* ignore */ }
  }

  // runtime.onMessage от другого контекста расширения
  ipcRenderer.on('extrt:message', (_e, payload) => {
    const p = payload || {};
    const list = getListeners('runtime.onMessage');
    if (!list.length) { sendDispatchResult(p.reqId, false, undefined); return; }
    let done = false;
    let asyncExpected = false;
    const sendResponse = (resp) => {
      if (done) return;
      done = true;
      sendDispatchResult(p.reqId, true, resp);
    };
    const message = clone(p.message);
    const sender = clone(p.sender);
    for (const fn of list) {
      try {
        const ret = fn(message, sender, sendResponse);
        if (ret && typeof ret.then === 'function') {
          asyncExpected = true;
          ret.then((v) => { sendResponse(v); }, (err) => { console.error('[klever ext] onMessage async', (err && (err.stack || err.message)) || String(err)); sendResponse(undefined); });
        } else if (ret === true) {
          asyncExpected = true;
        } else if (ret !== undefined && ret !== false) {
          sendResponse(ret);
        }
      } catch (e) {
        console.error('[klever ext] onMessage', e);
      }
      if (done) break;
    }
    if (!done && !asyncExpected) sendDispatchResult(p.reqId, false, undefined);
  });

  // webRequest блокирующие события (сейчас onAuthRequired)
  ipcRenderer.on('extrt:webrequest', (_e, payload) => {
    const p = payload || {};
    const list = getListeners(String(p.eventName || ''));
    if (!list.length) { sendDispatchResult(p.reqId, false, undefined); return; }
    let done = false;
    let asyncExpected = false;
    const sendResponse = (resp) => {
      if (done) return;
      done = true;
      sendDispatchResult(p.reqId, true, resp);
    };
    for (const fn of list) {
      try {
        const ret = fn(clone(p.details), sendResponse);
        if (ret && typeof ret.then === 'function') {
          asyncExpected = true;
          ret.then((v) => { if (v !== undefined) sendResponse(v); }, () => {});
        } else if (ret === true) {
          asyncExpected = true;
        } else if (ret !== undefined && ret !== false) {
          sendResponse(ret);
        }
      } catch (e) {
        console.error('[klever ext] webRequest', e);
      }
      if (done) break;
    }
    if (!done && !asyncExpected) sendDispatchResult(p.reqId, false, undefined);
  });

  /* --------------------------------------------------------------- runtime */
  const runtime = {
    id: runtimeId,
    lastError: undefined,
    OnInstalledReason: { INSTALL: 'install', UPDATE: 'update', CHROME_UPDATE: 'chrome_update', SHARED_MODULE_UPDATE: 'shared_module_update' },
    OnRestartRequiredReason: { APP_UPDATE: 'app_update', OS_UPDATE: 'os_update', PERIODIC: 'periodic' },
    getManifest() { return clone(manifest); },
    getURL(p) {
      const rel = String(p == null ? '' : p).replace(/\\/g, '/').replace(/^\/+/, '');
      return 'klever-ext://' + encodeURIComponent(runtimeId) + '/' + rel.split('/').map(encodeURIComponent).join('/');
    },
    getPlatformInfo(cb) {
      const r = { os: 'win', arch: 'x86-64', nacl_arch: 'x86-64' };
      if (typeof cb === 'function') { try { cb(r); } catch { /* ignore */ } return undefined; }
      return Promise.resolve(r);
    },
    sendMessage(...rawArgs) {
      let cb;
      const args = rawArgs.slice();
      if (typeof args[args.length - 1] === 'function') cb = args.pop();
      let msg = args[0];
      if (args.length && typeof args[0] === 'string' && args.length > 1) msg = args[1]; // sendMessage(extId, msg)
      const p = ipcRenderer.invoke('extrt:send-message', clone(msg)).then((res) => {
        if (res && res.ok) return res.result;
        throw new Error((res && res.error) || 'sendMessage: нет ответа');
      });
      if (cb) {
        p.then((v) => { try { cb(v); } catch { /* ignore */ } })
          .catch(() => { try { cb(undefined); } catch { /* ignore */ } });
        return undefined;
      }
      return p;
    },
    connect(...rawArgs) {
      let connectInfo = rawArgs[0];
      if (typeof connectInfo === 'string') connectInfo = { name: connectInfo };
      if (!connectInfo || typeof connectInfo !== 'object') connectInfo = {};
      const portId = 'p_' + extId + '_' + runtimeId + '_' + (++portSeq) + '_' + Math.random().toString(36).slice(2, 8);
      const port = makePort(portId, connectInfo.name || '', undefined, false);
      try { ipcRenderer.send('extrt:connect', portId, String(connectInfo.name || '')); } catch { /* ignore */ }
      return port;
    },
    reload() {
      try { ipcRenderer.send('extrt:reload'); } catch { /* ignore */ }
    },
    setUninstallURL(_u, cb) {
      if (typeof cb === 'function') { setTimeout(() => cb(), 0); return undefined; }
      return Promise.resolve();
    },
    openOptionsPage(cb) {
      const p = ipcRenderer.invoke('extrt:call', 'runtime', 'openOptionsPage', []).then((r) => (r && r.ok ? r.result : undefined));
      if (typeof cb === 'function') { p.then(() => cb()).catch(() => cb()); return undefined; }
      return p;
    },
    getContexts: apiMethod('runtime', 'getContexts'),
    onMessage: makeEvent('runtime.onMessage'),
    onConnect: makeEvent('runtime.onConnect'),
    onInstalled: makeEvent('runtime.onInstalled'),
    onStartup: makeEvent('runtime.onStartup'),
    onSuspend: makeEvent('runtime.onSuspend'),
    onUpdateAvailable: makeEvent('runtime.onUpdateAvailable')
  };
  const portOnConnectExternal = makeEvent('runtime.onConnectExternal');
  runtime.onConnectExternal = portOnConnectExternal;

  /* --------------------------------------------------------------- storage */
  // chrome.storage.local.onChanged / sync.onChanged / session.onChanged: только своя область
  function makeAreaChangedEvent(area) {
    const map = new Map();
    return {
      addListener(fn) {
        if (typeof fn !== 'function' || map.has(fn)) return;
        const list = listeners.get('storage.onChanged') || [];
        const wrapped = (changes, areaName) => {
          if (areaName && areaName !== area) return;
          try { fn(clone(changes)); } catch (e) { console.error('[klever ext] storage.onChanged', e); }
        };
        list.push(wrapped);
        listeners.set('storage.onChanged', list);
        map.set(fn, wrapped);
        try { ipcRenderer.send('extrt:listener', 'storage.onChanged', true); } catch { /* ignore */ }
      },
      removeListener(fn) {
        const w = map.get(fn);
        if (!w) return;
        map.delete(fn);
        const list = listeners.get('storage.onChanged') || [];
        const i = list.indexOf(w);
        if (i >= 0) list.splice(i, 1);
      },
      hasListener(fn) { return map.has(fn); }
    };
  }

  function makeStorageArea(area) {
    return {
      get(keys, cb) {
        if (typeof keys === 'function') { cb = keys; keys = null; }
        return invokeCall('storage', 'get', [area, keys], cb);
      },
      set(items, cb) { return invokeCall('storage', 'set', [area, items], cb); },
      remove(keys, cb) { return invokeCall('storage', 'remove', [area, keys], cb); },
      clear(cb) { return invokeCall('storage', 'clear', [area], cb); },
      getBytesInUse(keys, cb) {
        if (typeof keys === 'function') { cb = keys; keys = null; }
        return invokeCall('storage', 'getBytesInUse', [area, keys], cb);
      },
      onChanged: makeAreaChangedEvent(area)
    };
  }

  /* ------------------------------------------------------------ i18n, tabs */
  const i18n = {
    getMessage(key, subs) {
      let m = messages[String(key == null ? '' : key).toLowerCase()];
      if (m == null) return '';
      m = String(m);
      if (subs != null) {
        const arr = Array.isArray(subs) ? subs : [subs];
        m = m.replace(/\$(\d)/g, (all, n) => (arr[Number(n) - 1] != null ? String(arr[Number(n) - 1]) : all));
      }
      return m;
    },
    getUILanguage() { return 'ru-RU'; },
    getAcceptLanguages(cb) {
      const r = ['ru', 'en'];
      if (typeof cb === 'function') { try { cb(r); } catch { /* ignore */ } return undefined; }
      return Promise.resolve(r);
    }
  };

  const tabs = {
    query: apiMethod('tabs', 'query'),
    get: apiMethod('tabs', 'get'),
    create: apiMethod('tabs', 'create'),
    update: apiMethod('tabs', 'update'),
    reload: apiMethod('tabs', 'reload'),
    remove: apiMethod('tabs', 'remove'),
    sendMessage: apiMethod('tabs', 'sendMessage'),
    executeScript: apiMethod('tabs', 'executeScript'),
    onCreated: makeEvent('tabs.onCreated'),
    onUpdated: makeEvent('tabs.onUpdated'),
    onActivated: makeEvent('tabs.onActivated'),
    onRemoved: makeEvent('tabs.onRemoved'),
    onReplaced: makeEvent('tabs.onReplaced')
  };

  const windows = {
    getCurrent: apiMethod('windows', 'getCurrent'),
    get: apiMethod('windows', 'get'),
    getAll: apiMethod('windows', 'getAll'),
    update: apiMethod('windows', 'update'),
    create: apiMethod('windows', 'create'),
    onFocusChanged: makeEvent('windows.onFocusChanged'),
    onRemoved: makeEvent('windows.onRemoved')
  };

  /* -------------------------------------------------------- alarms / proxy */
  const offscreen = {
    createDocument: apiMethod('offscreen', 'createDocument'),
    closeDocument: apiMethod('offscreen', 'closeDocument'),
    hasDocument: apiMethod('offscreen', 'hasDocument')
  };

  const tabCapture = {
    getMediaStreamId: apiMethod('tabCapture', 'getMediaStreamId'),
    getCapturedTabs: apiMethod('tabCapture', 'getCapturedTabs'),
    capture: apiMethod('tabCapture', 'capture')
  };

  const alarms = {
    create: apiMethod('alarms', 'create'),
    clear: apiMethod('alarms', 'clear'),
    clearAll: apiMethod('alarms', 'clearAll'),
    get: apiMethod('alarms', 'get'),
    getAll: apiMethod('alarms', 'getAll'),
    onAlarm: makeEvent('alarms.onAlarm')
  };

  const proxy = {
    settings: {
      get: apiMethod('proxy', 'get'),
      set: apiMethod('proxy', 'set'),
      clear: apiMethod('proxy', 'clear'),
      onChange: makeEvent('proxy.onChange')
    },
    onError: makeEvent('proxy.onError')
  };

  /* ------------------------------------------------------------ webRequest */
  const webRequest = {};
  for (const evName of ['onBeforeRequest', 'onBeforeSendHeaders', 'onSendHeaders', 'onHeadersReceived', 'onBeforeRedirect', 'onAuthRequired', 'onResponseStarted', 'onCompleted', 'onErrorOccurred']) {
    webRequest[evName] = makeEvent('webRequest.' + evName);
  }
  webRequest.handlerBehaviorChanged = (cb) => {
    if (typeof cb === 'function') { setTimeout(() => cb(), 0); return undefined; }
    return Promise.resolve();
  };

  /* ------------------------------------------- cookies / management / action */
  const cookies = {
    get: apiMethod('cookies', 'get'),
    getAll: apiMethod('cookies', 'getAll'),
    set: apiMethod('cookies', 'set'),
    remove: apiMethod('cookies', 'remove'),
    getAllCookieStores: apiMethod('cookies', 'getAllCookieStores'),
    onChanged: makeEvent('cookies.onChanged')
  };

  const management = {
    getAll: apiMethod('management', 'getAll'),
    get: apiMethod('management', 'get'),
    getSelf: apiMethod('management', 'getSelf'),
    setEnabled: apiMethod('management', 'setEnabled'),
    uninstall: apiMethod('management', 'uninstall'),
    onEnabled: makeEvent('management.onEnabled'),
    onDisabled: makeEvent('management.onDisabled'),
    onInstalled: makeEvent('management.onInstalled'),
    onUninstalled: makeEvent('management.onUninstalled')
  };

  const actionApi = {
    setBadgeText: apiMethod('action', 'setBadgeText'),
    setBadgeBackgroundColor: apiMethod('action', 'setBadgeBackgroundColor'),
    setBadgeTextColor: apiMethod('action', 'setBadgeTextColor'),
    getBadgeText: apiMethod('action', 'getBadgeText'),
    setTitle: apiMethod('action', 'setTitle'),
    getTitle: apiMethod('action', 'getTitle'),
    setIcon: apiMethod('action', 'setIcon'),
    setPopup: apiMethod('action', 'setPopup'),
    getPopup: apiMethod('action', 'getPopup'),
    openPopup: apiMethod('action', 'openPopup'),
    enable: apiMethod('action', 'enable'),
    disable: apiMethod('action', 'disable'),
    isEnabled: apiMethod('action', 'isEnabled'),
    onClicked: makeEvent('action.onClicked')
  };

  const permissions = {
    contains(perms, cb) {
      const r = true;
      if (typeof cb === 'function') { try { cb(r); } catch { /* ignore */ } return undefined; }
      return Promise.resolve(r);
    },
    request(perms, cb) {
      const r = true;
      if (typeof cb === 'function') { try { cb(r); } catch { /* ignore */ } return undefined; }
      return Promise.resolve(r);
    },
    getAll(cb) {
      const r = { permissions: Array.isArray(manifest.permissions) ? manifest.permissions : [], origins: Array.isArray(manifest.host_permissions) ? manifest.host_permissions : [] };
      if (typeof cb === 'function') { try { cb(r); } catch { /* ignore */ } return undefined; }
      return Promise.resolve(r);
    },
    remove(_perms, cb) {
      if (typeof cb === 'function') { try { cb(true); } catch { /* ignore */ } return undefined; }
      return Promise.resolve(true);
    },
    onAdded: makeEvent('permissions.onAdded'),
    onRemoved: makeEvent('permissions.onRemoved')
  };

  const scripting = {
    executeScript: apiMethod('scripting', 'executeScript'),
    insertCSS: apiMethod('scripting', 'insertCSS'),
    removeCSS: apiMethod('scripting', 'removeCSS')
  };

  const notifications = {
    create: apiMethod('notifications', 'create'),
    clear: apiMethod('notifications', 'clear'),
    onClicked: makeEvent('notifications.onClicked'),
    onClosed: makeEvent('notifications.onClosed'),
    onButtonClicked: makeEvent('notifications.onButtonClicked')
  };

  const commands = {
    getAll(cb) {
      const r = [];
      if (typeof cb === 'function') { try { cb(r); } catch { /* ignore */ } return undefined; }
      return Promise.resolve(r);
    },
    onCommand: makeEvent('commands.onCommand')
  };

  const chromeObj = {
    runtime,
    storage: {
      local: makeStorageArea('local'),
      sync: makeStorageArea('sync'),
      session: makeStorageArea('session'),
      onChanged: makeEvent('storage.onChanged')
    },
    i18n,
    tabs,
    windows,
    alarms,
    proxy,
    offscreen,
    tabCapture,
    webRequest,
    cookies,
    management,
    action: actionApi,
    browserAction: actionApi,
    permissions,
    scripting,
    notifications,
    commands,
    extension: {
      getURL: (p) => runtime.getURL(p),
      getManifest: () => runtime.getManifest(),
      getBackgroundPage: () => { try { return ipcRenderer.sendSync('extrt:get-bg') || undefined; } catch { return undefined; } },
      isAllowedIncognitoAccess: (cb) => { const r = false; if (typeof cb === 'function') { try { cb(r); } catch { /* ignore */ } return undefined; } return Promise.resolve(r); }
    }
  };

  // Внутренний мост для эмуляции chrome.tabCapture в getUserMedia (см. preload-extpage.js / main.js)
  chromeObj.__kleverCapture = (streamId) => ipcRenderer.invoke('extrt:capture-request', String(streamId || ''));

  return chromeObj;
}

module.exports = { buildChromeApi };
