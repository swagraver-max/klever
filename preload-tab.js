'use strict';
const { contextBridge, ipcRenderer, webFrame } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

// Bridges are exposed only for the built-in pages (file:// inside /ui).
const isLocal = typeof location !== 'undefined' && location.protocol === 'file:';
const isWebPage = !isLocal && typeof location !== 'undefined' && /^https?:$/.test(location.protocol);

if (isLocal) {
  contextBridge.exposeInMainWorld('kleverNewTab', {
    search: (q) => ipcRenderer.send('newtab:search', String(q)),
    open: (url) => ipcRenderer.send('newtab:open', String(url)),
    info: () => ipcRenderer.invoke('newtab:links'),
    suggest: (q) => ipcRenderer.invoke('suggest:query', String(q || '')),
    onTheme: (cb) => { ipcRenderer.on('theme:update', (_e, id) => cb(id)); },
    background: () => ipcRenderer.invoke('background:current'),
    onBackground: (cb) => { ipcRenderer.on('background:update', (_e, id) => cb(id)); },
    voice: {
      start: () => ipcRenderer.invoke('voice:start'),
      audio: (samples) => ipcRenderer.send('voice:audio', samples),
      stop: () => ipcRenderer.invoke('voice:stop'),
      cancel: () => ipcRenderer.send('voice:cancel'),
      onPartial: (cb) => { ipcRenderer.on('voice:partial', (_e, p) => cb(p)); },
      onResult: (cb) => { ipcRenderer.on('voice:result', (_e, p) => cb(p)); },
      onError: (cb) => { ipcRenderer.on('voice:error', (_e, p) => cb(p)); }
    }
  });

  contextBridge.exposeInMainWorld('kleverTheme', {
    get: () => ipcRenderer.invoke('theme:current'),
    on: (cb) => { ipcRenderer.on('theme:update', (_e, id) => cb(id)); }
  });

  contextBridge.exposeInMainWorld('kleverDownloads', {
    state: () => ipcRenderer.invoke('dl:state'),
    cancel: (id) => ipcRenderer.invoke('dl:cancel', String(id)),
    pause: (id) => ipcRenderer.invoke('dl:pause', String(id)),
    resume: (id) => ipcRenderer.invoke('dl:resume', String(id)),
    remove: (id) => ipcRenderer.invoke('dl:remove', String(id)),
    clear: () => ipcRenderer.invoke('dl:clear'),
    open: (id) => ipcRenderer.invoke('dl:open', String(id)),
    show: (id) => ipcRenderer.invoke('dl:show', String(id)),
    openFolder: () => ipcRenderer.invoke('dl:open-folder'),
    retry: (id) => ipcRenderer.invoke('dl:retry', String(id)),
    openPage: () => ipcRenderer.send('dl:open-page'),
    closePopup: () => ipcRenderer.send('dl:popup-close'),
    size: (h) => ipcRenderer.send('dl:popup-size', h),
    onUpdate: (cb) => { ipcRenderer.on('downloads:update', (_e, p) => cb(p)); }
  });

  contextBridge.exposeInMainWorld('kleverMenu', {
    state: () => ipcRenderer.invoke('menu:state'),
    act: (action) => ipcRenderer.send('menu:tab-act', String(action || '')),
    updateState: () => ipcRenderer.invoke('update:state'),
    updateCheck: () => ipcRenderer.invoke('update:check'),
    updateInstall: () => ipcRenderer.invoke('update:install'),
    onUpdate: (cb) => { ipcRenderer.on('update:state', (_e, s) => cb(s)); },
    onPlan: (cb) => { ipcRenderer.on('plans:update', (_e, s) => cb(s)); }
  });

  contextBridge.exposeInMainWorld('kleverOnboarding', {
    info: () => ipcRenderer.invoke('onboarding:info'),
    apply: (patch) => ipcRenderer.invoke('onboarding:apply', patch),
    finish: (payload) => ipcRenderer.invoke('onboarding:finish', payload)
  });

  contextBridge.exposeInMainWorld('kleverPlans', {
    state: () => ipcRenderer.invoke('plans:state'),
    set: (tier) => ipcRenderer.invoke('plans:set', String(tier || ''))
  });

  contextBridge.exposeInMainWorld('kleverInternal', {
    getState: () => ipcRenderer.invoke('internal:state'),
    setSettings: (patch) => ipcRenderer.invoke('internal:set-settings', patch),
    open: (url) => ipcRenderer.send('internal:open', String(url)),
    detectBrowsers: () => ipcRenderer.invoke('import:detect'),
    runImport: (browserId, profileDir, what) => ipcRenderer.invoke('import:run', browserId, profileDir, what),
    importPasswordsCsv: (text) => ipcRenderer.invoke('import:csv', String(text)),
    importCookiesTxt: (text) => ipcRenderer.invoke('import:cookies-txt', String(text)),
    clearImported: (type) => ipcRenderer.invoke('import:clear', type || 'all'),
    memStats: () => ipcRenderer.invoke('internal:mem-stats'),
    freeMemory: () => ipcRenderer.invoke('internal:free-memory'),
    onState: (cb) => { ipcRenderer.on('internal:state-changed', (_e, s) => cb(s)); }
  });

  contextBridge.exposeInMainWorld('kleverExtensions', {
    state: () => ipcRenderer.invoke('ext:state'),
    installFromFolder: () => ipcRenderer.invoke('ext:open-dialog'),
    installFromStore: (input) => ipcRenderer.invoke('ext:install-store', String(input || '')),
    openStore: (input) => ipcRenderer.invoke('ext:open-store', String(input || '')),
    removeFolder: (id) => ipcRenderer.invoke('ext:remove-folder', String(id)),
    toggleFolder: (id, enabled) => ipcRenderer.invoke('ext:toggle-folder', String(id), enabled !== false),
    saveRule: (rule) => ipcRenderer.invoke('ext:save-rule', rule),
    deleteRule: (id) => ipcRenderer.invoke('ext:delete-rule', String(id)),
    toggleRule: (id, enabled) => ipcRenderer.invoke('ext:toggle-rule', String(id), enabled !== false),
    open: (site) => ipcRenderer.invoke('ext:open', String(site || '')),
    openCurrent: () => ipcRenderer.invoke('ext:open-current')
  });

  contextBridge.exposeInMainWorld('kleverExtPopup', {
    state: () => ipcRenderer.invoke('extpop:state'),
    toggle: (id, enabled) => ipcRenderer.invoke('extpop:toggle', String(id), enabled !== false),
    remove: (id) => ipcRenderer.invoke('extpop:remove', String(id)),
    installFolder: () => ipcRenderer.invoke('extpop:install-folder'),
    openExtensionPopup: (id) => ipcRenderer.send('extpop:open-popup', String(id || '')),
    action: (act, arg) => ipcRenderer.send('extpop:action', String(act || ''), arg === undefined ? '' : String(arg)),
    close: () => ipcRenderer.send('extpop:close'),
    size: (h) => ipcRenderer.send('extpop:size', h),
    onUpdate: (cb) => { ipcRenderer.on('extpop:update', (_e, p) => cb(p)); }
  });
}

/* --------------------------------------- разрешения сайтов (микрофон/камера) */

if (isWebPage) {
  let speechEventSink = null;
  const emitSpeechEvent = (payload) => {
    if (typeof speechEventSink !== 'function') return;
    try { speechEventSink(payload); } catch { /* ignore */ }
  };
  ipcRenderer.on('voice:partial', (_e, p) => emitSpeechEvent({ type: 'partial', text: p && p.text ? String(p.text) : '' }));
  ipcRenderer.on('voice:result', (_e, p) => emitSpeechEvent({ type: 'result', text: p && p.text ? String(p.text) : '', auto: !!(p && p.auto) }));
  ipcRenderer.on('voice:error', (_e, p) => emitSpeechEvent({ type: 'error', error: p && p.error ? String(p.error) : 'voice-error' }));

  contextBridge.exposeInMainWorld('__kleverPermissionBridge', {
    media: (info) => ipcRenderer.invoke('permission:media-request', {
      audio: !!(info && info.audio),
      video: !!(info && info.video)
    }),
    permissionState: (name) => ipcRenderer.invoke('permission:query-state', String(name || '')),
    speech: {
      start: () => ipcRenderer.invoke('voice:start'),
      audio: (samples) => ipcRenderer.send('voice:audio', samples),
      stop: () => ipcRenderer.invoke('voice:stop'),
      cancel: () => ipcRenderer.send('voice:cancel'),
      onEvent: (cb) => { speechEventSink = typeof cb === 'function' ? cb : null; }
    }
  });

  const mediaPermissionPatch = `(() => {
    try {
      const md = navigator.mediaDevices;
      if (!md || typeof md.getUserMedia !== 'function' || md.__kleverPermissionPatched) return;
      const orig = md.getUserMedia.bind(md);
      const bridge = window.__kleverPermissionBridge;
      try { Object.defineProperty(md, '__kleverPermissionPatched', { value: true, configurable: true }); }
      catch (e) { md.__kleverPermissionPatched = true; }
      const enabled = (v) => v === true || (v && typeof v === 'object');
      const withDevice = (value, id) => {
        const obj = value && typeof value === 'object' ? { ...value } : {};
        obj.deviceId = { exact: id };
        return obj;
      };
      md.getUserMedia = async function(constraints) {
        const c = constraints && typeof constraints === 'object' ? constraints : {};
        const audio = enabled(c.audio);
        const video = enabled(c.video);
        if (!audio && !video) return orig(constraints);
        let res = { allowed: true };
        if (bridge && typeof bridge.media === 'function') {
          try { res = await bridge.media({ audio, video }); }
          catch (e) { res = { allowed: true }; }
        }
        if (!res || !res.allowed) throw new DOMException('Permission denied', 'NotAllowedError');
        let next = c;
        let changed = false;
        if (audio && res.audioDeviceId) {
          const a = c.audio;
          if (!(a && typeof a === 'object' && a.deviceId !== undefined)) {
            next = { ...next, audio: withDevice(a, res.audioDeviceId) };
            changed = true;
          }
        }
        if (video && res.videoDeviceId) {
          const v = c.video;
          if (!(v && typeof v === 'object' && v.deviceId !== undefined)) {
            next = { ...next, video: withDevice(v, res.videoDeviceId) };
            changed = true;
          }
        }
        if (!changed) return orig(constraints);
        try { return await orig(next); }
        catch (err) {
          if (err && (err.name === 'OverconstrainedError' || err.name === 'NotFoundError')) return orig(constraints);
          throw err;
        }
      };
      const perms = navigator.permissions;
      if (perms && typeof perms.query === 'function' && !perms.__kleverPermissionQueried) {
        try { Object.defineProperty(perms, '__kleverPermissionQueried', { value: true, configurable: true }); }
        catch (e) { perms.__kleverPermissionQueried = true; }
        const origQuery = perms.query.bind(perms);
        const makeStatus = (name, state) => {
          const listeners = [];
          return {
            name: name,
            state: state,
            onchange: null,
            addEventListener(type, fn) {
              if (type === 'change' && typeof fn === 'function' && listeners.indexOf(fn) < 0) listeners.push(fn);
            },
            removeEventListener(type, fn) {
              const i = listeners.indexOf(fn);
              if (i >= 0) listeners.splice(i, 1);
            },
            dispatchEvent(ev) {
              try { if (typeof this.onchange === 'function') this.onchange(ev); } catch (e) {}
              listeners.slice().forEach(fn => { try { fn.call(this, ev); } catch (e) {} });
              return true;
            }
          };
        };
        perms.query = function(desc) {
          const name = desc && desc.name;
          if ((name === 'microphone' || name === 'camera' || name === 'notifications') && bridge && typeof bridge.permissionState === 'function') {
            return Promise.resolve(bridge.permissionState(name))
              .then(state => makeStatus(name, state === 'granted' || state === 'denied' ? state : 'prompt'))
              .catch(() => origQuery(desc));
          }
          return origQuery(desc);
        };
      }
    } catch (e) {}
  })();`;

  webFrame.executeJavaScript(mediaPermissionPatch).catch(() => {});
  try {
    const speechPolyfill = fs.readFileSync(path.join(__dirname, 'speech-polyfill.js'), 'utf8');
    webFrame.executeJavaScript(speechPolyfill).catch(() => {});
  } catch { /* ignore */ }
}

/* ------------------------------- content_scripts: сохранение chrome.storage */

if (!isLocal && typeof location !== 'undefined' && /^https?:$/.test(location.protocol)) {
  // Изолированный мир расширения шлёт CustomEvent, preload передаёт данные в main
  document.addEventListener('klever-ext-storage', (ev) => {
    try {
      const raw = ev && ev.detail;
      const payload = JSON.parse(typeof raw === 'string' ? raw : JSON.stringify(raw));
      if (!payload || typeof payload.extId !== 'string') return;
      ipcRenderer.send('ext:storage-set', payload.extId, payload.storage || {});
    } catch { /* ignore */ }
  });

  // chrome.runtime.sendMessage из content_scripts → главный процесс → фон/popup
  document.addEventListener('klever-ext-runtime-send', (ev) => {
    try {
      const raw = ev && ev.detail;
      const payload = JSON.parse(typeof raw === 'string' ? raw : JSON.stringify(raw));
      if (!payload || typeof payload.extId !== 'string' || typeof payload.reqId !== 'string') return;
      ipcRenderer.invoke('extrt:content-send', payload.extId, payload.message === undefined ? null : payload.message)
        .then((res) => {
          try {
            document.dispatchEvent(new CustomEvent('klever-ext-runtime-send-result', {
              detail: JSON.stringify({ reqId: payload.reqId, ok: !!(res && res.ok), response: res && res.ok ? res.result : undefined, error: res && res.error })
            }));
          } catch { /* ignore */ }
        })
        .catch(() => {
          try {
            document.dispatchEvent(new CustomEvent('klever-ext-runtime-send-result', { detail: JSON.stringify({ reqId: payload.reqId, ok: false }) }));
          } catch { /* ignore */ }
        });
    } catch { /* ignore */ }
  });
}

/* ------------------------------------------- autofill saved passwords */

if (!isLocal && typeof location !== 'undefined' && /^https?:$/.test(location.protocol)) {
  const setValue = (el, value) => {
    try {
      const desc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value');
      if (desc && desc.set) desc.set.call(el, value);
      else el.value = value;
    } catch { el.value = value; }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };

  let creds; // undefined = not requested yet

  const fillForm = (passEl) => {
    if (!Array.isArray(creds) || !creds.length) return;
    const c = creds[0];
    const form = passEl.form || passEl.closest('form') || document;
    const userEl = form.querySelector(
      'input[autocomplete="username"], input[type="email"], input[name*="user" i], input[name*="login" i], input[name*="email" i], input[type="text"], input[type="tel"]'
    );
    try {
      if (userEl && c.username && !userEl.value) setValue(userEl, c.username);
      if (!passEl.value) setValue(passEl, c.password);
    } catch { /* ignore */ }
  };

  document.addEventListener('focusin', async (e) => {
    const el = e.target;
    if (!el || el.tagName !== 'INPUT' || el.type !== 'password' || el.value) return;
    if (creds === undefined) {
      try {
        creds = await ipcRenderer.invoke('creds:find');
        if (!Array.isArray(creds)) creds = null;
      } catch { creds = null; }
    }
    if (creds && creds.length) fillForm(el);
  }, true);
}

/* ---------------------------------- email domain suggestions (type @) */

if (!isLocal && typeof location !== 'undefined' && /^https?:$/.test(location.protocol)) {
  (() => {
    const DOMAINS = [
      'gmail.com', 'yandex.ru', 'mail.ru', 'list.ru', 'bk.ru', 'inbox.ru',
      'outlook.com', 'icloud.com', 'rambler.ru', 'ya.ru', 'proton.me'
    ];
    const ALLOWED_TYPES = new Set(['text', 'email', 'search', 'tel', '']);
    const ROW_BASE = {
      display: 'flex', alignItems: 'center', gap: '0', padding: '8px 10px',
      borderRadius: '7px', cursor: 'pointer', fontSize: '13px', lineHeight: '1.2'
    };

    let host = null;
    let listBox = null;
    let activeInput = null;
    let items = [];
    let activeIndex = -1;
    let token = null;
    let suppressUntil = 0;

    const ensureHost = () => {
      if (host && host.isConnected) return;
      host = document.createElement('div');
      host.id = 'klever-email-suggest-host';
      host.style.position = 'fixed';
      host.style.top = '0';
      host.style.left = '0';
      host.style.width = '0';
      host.style.height = '0';
      host.style.zIndex = '2147483647';
      host.style.overflow = 'visible';
      host.style.pointerEvents = 'none';
      const shadow = host.attachShadow({ mode: 'open' });
      listBox = document.createElement('div');
      listBox.setAttribute('role', 'listbox');
      listBox.setAttribute('aria-label', 'Подсказки доменов email');
      Object.assign(listBox.style, {
        position: 'fixed', display: 'none', boxSizing: 'border-box',
        padding: '5px', borderRadius: '10px', pointerEvents: 'auto',
        background: '#1b1e24', border: '1px solid rgba(255, 255, 255, .16)',
        boxShadow: '0 18px 44px -18px rgba(0, 0, 0, .85)',
        fontFamily: '"Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, sans-serif',
        color: '#eceef1', fontSize: '13px', lineHeight: '1.2',
        userSelect: 'none', maxHeight: '380px', overflowY: 'auto'
      });
      shadow.appendChild(listBox);
      (document.body || document.documentElement).appendChild(host);
    };

    const eligible = (el) => {
      if (!el || el.tagName !== 'INPUT') return false;
      if (el.disabled || el.readOnly) return false;
      const type = String(el.getAttribute('type') || 'text').toLowerCase();
      return ALLOWED_TYPES.has(type);
    };

    const analyze = (el) => {
      const value = el.value || '';
      const caret = typeof el.selectionStart === 'number' ? el.selectionStart : value.length;
      const before = value.slice(0, caret);
      const m = /(^|[\s(<\[,;:"'])([^\s@]{1,64})@([A-Za-z0-9._-]*)$/.exec(before);
      if (!m) return null;
      const local = m[2];
      if (/^https?$/i.test(local)) return null;
      const rest = value.slice(caret);
      const tailMatch = /^[A-Za-z0-9._-]*/.exec(rest);
      const tail = tailMatch ? tailMatch[0] : '';
      const query = m[3] + tail;
      return {
        local,
        query,
        start: caret - m[3].length,
        end: caret + tail.length
      };
    };

    const filterDomains = (query) => {
      const q = String(query || '').toLowerCase();
      if (!q) return DOMAINS.slice();
      const starts = DOMAINS.filter((d) => d.startsWith(q));
      const incl = DOMAINS.filter((d) => !d.startsWith(q) && d.includes(q));
      return starts.concat(incl);
    };

    const setActive = (idx) => {
      if (!listBox || !items.length) { activeIndex = -1; return; }
      activeIndex = ((idx % items.length) + items.length) % items.length;
      const rows = listBox.children;
      for (let i = 0; i < rows.length; i++) {
        const on = i === activeIndex;
        rows[i].style.background = on ? 'rgba(169, 158, 240, .18)' : 'transparent';
        rows[i].setAttribute('aria-selected', on ? 'true' : 'false');
      }
      const cur = rows[activeIndex];
      if (cur && typeof cur.scrollIntoView === 'function') {
        try { cur.scrollIntoView({ block: 'nearest' }); } catch { /* ignore */ }
      }
    };

    const position = () => {
      if (!activeInput || !listBox) return;
      const r = activeInput.getBoundingClientRect();
      const width = Math.min(Math.max(r.width, 190), 360);
      listBox.style.width = Math.round(width) + 'px';
      const h = Math.min(listBox.scrollHeight || 240, 380);
      let top = r.bottom + 4;
      if (top + h > innerHeight - 6 && r.top - 4 - h > 6) top = r.top - 4 - h;
      let left = r.left;
      if (left + width > innerWidth - 6) left = Math.max(6, innerWidth - width - 6);
      listBox.style.left = Math.round(Math.max(6, left)) + 'px';
      listBox.style.top = Math.round(Math.max(6, top)) + 'px';
    };

    const hide = () => {
      if (listBox) listBox.style.display = 'none';
      items = [];
      activeIndex = -1;
      token = null;
    };

    const setValue = (el, value, caret) => {
      try {
        const proto = Object.getPrototypeOf(el);
        const desc = Object.getOwnPropertyDescriptor(proto, 'value') || Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
        if (desc && desc.set) desc.set.call(el, value);
        else el.value = value;
      } catch { el.value = value; }
      try { el.setSelectionRange(caret, caret); } catch { /* ignore */ }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };

    const accept = (domain) => {
      const el = activeInput;
      const tok = token;
      if (!el || !tok) return;
      const value = el.value || '';
      const next = value.slice(0, tok.start) + domain + value.slice(tok.end);
      const caret = tok.start + domain.length;
      suppressUntil = Date.now() + 280;
      activeInput = null;
      hide();
      setValue(el, next, caret);
    };

    const render = () => {
      if (!activeInput || !activeInput.isConnected) { hide(); return; }
      const el = activeInput;
      const tok = analyze(el);
      if (!tok) { hide(); return; }
      const next = filterDomains(tok.query);
      if (!next.length) { hide(); return; }
      ensureHost();
      token = tok;
      items = next;
      listBox.textContent = '';
      items.forEach((domain, i) => {
        const row = document.createElement('div');
        row.setAttribute('role', 'option');
        row.dataset.domain = domain;
        Object.assign(row.style, ROW_BASE, { background: 'transparent', color: '#eceef1' });
        const at = document.createElement('span');
        at.textContent = '@';
        Object.assign(at.style, { color: '#8b93a1', marginRight: '1px' });
        const dm = document.createElement('span');
        const qlen = tok.query.length;
        if (qlen > 0 && domain.toLowerCase().startsWith(tok.query.toLowerCase())) {
          const b = document.createElement('b');
          b.textContent = domain.slice(0, qlen);
          Object.assign(b.style, { fontWeight: '600', color: '#ffffff' });
          dm.append(b, document.createTextNode(domain.slice(qlen)));
        } else {
          dm.textContent = domain;
        }
        row.append(at, dm);
        row.addEventListener('mousedown', (e) => { e.preventDefault(); accept(domain); });
        row.addEventListener('mouseenter', () => setActive(i));
        listBox.appendChild(row);
      });
      listBox.style.display = 'block';
      setActive(0);
      position();
    };

    document.addEventListener('input', (e) => {
      if (Date.now() < suppressUntil) return;
      const el = e.target;
      if (!eligible(el)) {
        if (activeInput === el) { activeInput = null; hide(); }
        return;
      }
      activeInput = el;
      render();
    }, true);

    document.addEventListener('focusin', (e) => {
      const el = e.target;
      if (!eligible(el)) return;
      activeInput = el;
      render();
    }, true);

    document.addEventListener('focusout', (e) => {
      if (e.target !== activeInput) return;
      setTimeout(() => {
        if (!activeInput || document.activeElement !== activeInput) hide();
      }, 0);
    }, true);

    document.addEventListener('keydown', (e) => {
      if (!activeInput || !listBox || listBox.style.display === 'none') return;
      if (e.target !== activeInput) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault(); e.stopPropagation();
        setActive(activeIndex + 1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault(); e.stopPropagation();
        setActive(activeIndex - 1);
      } else if ((e.key === 'Enter' || e.key === 'Tab') && items.length) {
        e.preventDefault(); e.stopPropagation();
        accept(items[Math.max(0, activeIndex)]);
      } else if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation();
        activeInput = null;
        hide();
      }
    }, true);

    document.addEventListener('keyup', (e) => {
      if (Date.now() < suppressUntil) return;
      if (e.target === activeInput && activeInput) render();
    }, true);

    document.addEventListener('click', (e) => {
      if (e.target === activeInput) render();
    }, true);

    document.addEventListener('mousedown', (e) => {
      if (!activeInput) return;
      if (e.target === activeInput) return;
      if (host && (e.target === host || host.contains(e.target))) return;
      if (!e.target.closest || !e.target.closest('#klever-email-suggest-host')) hide();
    }, true);

    window.addEventListener('scroll', () => {
      if (listBox && listBox.style.display !== 'none') position();
    }, true);
    window.addEventListener('resize', () => {
      if (listBox && listBox.style.display !== 'none') position();
    });
  })();
}

/* --------------------------- Chrome Web Store: кнопка «Установить в Клевер» */

const isStoreHost = !isLocal && typeof location !== 'undefined' &&
  /(^|\.)(chromewebstore\.google\.com|chrome\.google\.com)$/i.test(location.hostname) &&
  (location.hostname.toLowerCase() !== 'chrome.google.com' || /^\/webstore(\/|$)/i.test(location.pathname));

if (isStoreHost) {
  (() => {
    const ID_RE = /(?:^|\/)([a-p]{32})(?:[\/?#]|$)/;
    const INSTALL_TEXT_RE = /^(установить|установить расширение|добавить в chrome|add to chrome|install|install extension|добавить|добавить расширение|hinzufügen|ajouter|añadir|agregar|toevoegen|dodaj|додати|添加|add)$/i;
    const LABELS = {
      idle: 'Установить в Клевер',
      busy: 'Устанавливаю…',
      done: 'Установлено в Клевер',
      error: 'Повторить установку'
    };
    const PUZZLE_D = 'M8.2 3.2a1.7 1.7 0 0 1 3.4 0V4h2.6a1.2 1.2 0 0 1 1.2 1.2v2.6h-.8a1.7 1.7 0 0 0 0 3.4h.8v3.6a1.2 1.2 0 0 1-1.2 1.2h-3.6v-.8a1.7 1.7 0 0 0-3.4 0v.8H4.6a1.2 1.2 0 0 1-1.2-1.2v-2.6h.8a1.7 1.7 0 0 0 0-3.4h-.8V5.2A1.2 1.2 0 0 1 4.6 4h3.6v-.8z';

    let extId = '';
    let state = 'idle';
    let note = '';

    const currentId = () => {
      const m = ID_RE.exec(location.pathname || '');
      return m ? m[1] : '';
    };

    const makeIcon = () => {
      const ns = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('viewBox', '0 0 20 20');
      svg.setAttribute('aria-hidden', 'true');
      const p = document.createElementNS(ns, 'path');
      p.setAttribute('d', PUZZLE_D);
      p.setAttribute('fill', 'none');
      p.setAttribute('stroke', 'currentColor');
      p.setAttribute('stroke-width', '1.6');
      p.setAttribute('stroke-linejoin', 'round');
      svg.appendChild(p);
      return svg;
    };

    function setWrapState() {
      const wrap = document.querySelector('.klv-cws-wrap');
      if (!wrap || wrap.dataset.extId !== extId) return;
      const btn = wrap.querySelector('.klv-cws-btn');
      const noteEl = wrap.querySelector('.klv-cws-note');
      if (!btn || !noteEl) return;
      btn.dataset.state = state;
      btn.replaceChildren(makeIcon(), document.createTextNode(LABELS[state] || LABELS.idle));
      btn.title = state === 'done'
        ? 'Расширение установлено — открыть окно расширения'
        : 'Установить это расширение в браузер Клевер';
      noteEl.hidden = !note;
      noteEl.textContent = note || '';
    }

    function findInstallArea() {
      const area = document.querySelector('.kgmDH');
      if (area) return area;
      for (const b of document.querySelectorAll('button')) {
        if (b.closest('.klv-cws-wrap')) continue;
        const text = (b.innerText || '').replace(/\s+/g, ' ').trim();
        if (!INSTALL_TEXT_RE.test(text)) continue;
        if (b.parentElement) return b.parentElement;
      }
      return null;
    }

    async function onClick() {
      if (state === 'busy') return;
      if (state === 'done') {
        try { ipcRenderer.send('ext:store-manage'); } catch { /* ignore */ }
        return;
      }
      const id = extId;
      if (!id) return;
      state = 'busy';
      note = '';
      setWrapState();
      let res = null;
      try {
        res = await ipcRenderer.invoke('ext:install-from-page', id);
      } catch (e) {
        res = { ok: false, error: String((e && e.message) || e) };
      }
      if (id !== extId) return;
      if (res && res.ok) {
        state = 'done';
        const name = res.name ? `«${res.name}»` : 'Расширение';
        note = res.contentCount === 0
          ? `${name} установлено, но в нём нет стилей и скриптов для сайтов — оно может не работать.`
          : `${name} установлено и уже подключено к сайтам. Нажмите зелёную кнопку, чтобы открыть окно расширения.`;
      } else {
        state = 'error';
        note = (res && res.error) || 'Не удалось установить расширение. Попробуйте ещё раз.';
      }
      setWrapState();
    }

    function styleInstallParent(parent) {
      try {
        parent.style.setProperty('display', 'flex', 'important');
        parent.style.setProperty('align-items', 'center', 'important');
        parent.style.setProperty('gap', '8px', 'important');
        parent.style.setProperty('flex-wrap', 'wrap', 'important');
      } catch { /* ignore */ }
    }

    function applyBtnLook(btn) {
      const s = btn.style;
      const set = (k, v) => { try { s.setProperty(k, v, 'important'); } catch { /* ignore */ } };
      set('display', 'inline-flex');
      set('appearance', 'none');
      set('-webkit-appearance', 'none');
      set('align-items', 'center');
      set('justify-content', 'center');
      set('gap', '9px');
      set('height', '44px');
      set('min-height', '44px');
      set('padding', '0 22px');
      set('margin', '0');
      set('border', '2px solid #a970ff');
      set('border-radius', '22px');
      set('cursor', 'pointer');
      set('background', 'radial-gradient(120% 160% at 12% 0%, rgba(138, 80, 255, .42) 0%, rgba(138, 80, 255, 0) 58%), linear-gradient(180deg, #1b1029 0%, #09060f 100%)');
      set('color', '#ffffff');
      set('font-family', '"Segoe UI Variable Text", "Segoe UI", Roboto, Arial, sans-serif');
      set('font-size', '14.5px');
      set('font-weight', '700');
      set('line-height', '1');
      set('letter-spacing', '.15px');
      set('white-space', 'nowrap');
      set('text-transform', 'none');
      set('text-shadow', '0 1px 10px rgba(176, 122, 255, .55)');
      set('box-shadow', '0 0 0 3px rgba(138, 80, 255, .18), 0 10px 26px -8px rgba(138, 80, 255, .85), inset 0 1px 0 rgba(255, 255, 255, .14)');
      set('transition', 'filter .15s ease, transform .15s ease, box-shadow .15s ease, border-color .15s ease');
      btn.addEventListener('mouseenter', () => {
        set('filter', 'brightness(1.14)');
        set('border-color', '#c9a2ff');
        set('box-shadow', '0 0 0 4px rgba(169, 112, 255, .28), 0 12px 30px -8px rgba(160, 100, 255, 1), inset 0 1px 0 rgba(255, 255, 255, .2)');
      });
      btn.addEventListener('mouseleave', () => {
        set('filter', 'none');
        set('border-color', '#a970ff');
        set('box-shadow', '0 0 0 3px rgba(138, 80, 255, .18), 0 10px 26px -8px rgba(138, 80, 255, .85), inset 0 1px 0 rgba(255, 255, 255, .14)');
      });
    }

    function styleFloat(wrap, on) {
      try {
        const s = wrap.style;
        const set = (k, v) => { if (v === null) s.removeProperty(k); else s.setProperty(k, v, 'important'); };
        if (on) {
          wrap.classList.add('klv-cws-float');
          set('position', 'fixed');
          set('right', '22px');
          set('bottom', '22px');
          set('z-index', '2147483646');
          set('display', 'flex');
          set('flex-direction', 'column');
          set('align-items', 'stretch');
          set('gap', '6px');
          set('padding', '8px');
          set('border-radius', '26px');
          set('background', 'rgba(10, 6, 18, .94)');
          set('border', '1px solid rgba(176, 122, 255, .6)');
          set('box-shadow', '0 14px 36px rgba(0, 0, 0, .6), 0 0 28px rgba(138, 80, 255, .45)');
        } else {
          wrap.classList.remove('klv-cws-float');
          for (const k of ['position', 'right', 'bottom', 'z-index', 'flex-direction', 'align-items', 'padding', 'border-radius', 'background', 'border', 'box-shadow']) set(k, null);
          set('display', 'inline-flex');
        }
      } catch { /* ignore */ }
    }

    function ensureButton() {
      if (!extId) return;
      let wrap = document.querySelector('.klv-cws-wrap');
      if (wrap && wrap.dataset.extId !== extId) { wrap.remove(); wrap = null; }
      const parent = findInstallArea();
      if (wrap) {
        if (parent && wrap.parentElement !== parent) {
          // настоящая кнопка установки появилась — переносим нашу рядом с ней
          styleInstallParent(parent);
          styleFloat(wrap, false);
          parent.appendChild(wrap);
        } else if (!parent && !wrap.classList.contains('klv-cws-float')) {
          // область установки перерисовалась/пропала — оставляем кнопку плавающей
          styleFloat(wrap, true);
          (document.body || document.documentElement).appendChild(wrap);
        }
        return;
      }
      wrap = document.createElement('span');
      wrap.className = 'klv-cws-wrap';
      wrap.dataset.extId = extId;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'klv-cws-btn';
      applyBtnLook(btn);
      btn.addEventListener('click', onClick);
      const noteEl = document.createElement('span');
      noteEl.className = 'klv-cws-note';
      noteEl.hidden = true;
      wrap.append(btn, noteEl);
      if (parent) {
        styleInstallParent(parent);
        parent.appendChild(wrap);
      } else {
        styleFloat(wrap, true);
        (document.body || document.documentElement).appendChild(wrap);
      }
      setWrapState();
    }

    async function refreshStatus() {
      const id = extId;
      if (!id) return;
      let st = null;
      try { st = await ipcRenderer.invoke('ext:store-status', id); } catch { return; }
      if (id !== extId || !st || !st.installed) return;
      if (state === 'idle') {
        state = 'done';
        setWrapState();
      }
    }

    function tick() {
      if (!document.body) return;
      const id = currentId();
      if (id !== extId) {
        extId = id;
        state = 'idle';
        note = '';
        const old = document.querySelector('.klv-cws-wrap');
        if (old) old.remove();
        if (extId) refreshStatus();
      }
      if (!extId) {
        const old = document.querySelector('.klv-cws-wrap');
        if (old) old.remove();
        return;
      }
      ensureButton();
    }

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', tick, { once: true });
    } else {
      tick();
    }
    setInterval(tick, 700);
  })();
}
