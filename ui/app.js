'use strict';

const api = window.klever;

const $ = (id) => document.getElementById(id);

const els = {
  tabstrip: $('tabstrip'),
  newtab: $('newtabBtn'),
  back: $('backBtn'),
  fwd: $('fwdBtn'),
  reload: $('reloadBtn'),
  home: $('homeBtn'),
  omnibox: $('omnibox'),
  url: $('urlInput'),
  menuBtn: $('menuBtn'),
  extBtn: $('extBtn'),
  dlBtn: $('dlBtn'),
  dlBadge: $('dlBadge'),
  toast: $('toast'),
  toolbar: document.querySelector('.toolbar'),
  bookmarkbar: $('bookmarkbar'),
  bmList: $('bmList'),
  min: $('minBtn'),
  max: $('maxBtn'),
  close: $('closeBtn')
};

let state = { tabs: [], activeId: null };
let editing = false;

/* ------------------------------------------------------------- chrome size */

function reportChrome() {
  const barVisible = !els.bookmarkbar.hidden && els.bookmarkbar.offsetHeight > 0;
  const bottom = barVisible
    ? els.bookmarkbar.getBoundingClientRect().bottom
    : els.toolbar.getBoundingClientRect().bottom;
  api.chromeHeight(Math.ceil(bottom));
}

window.addEventListener('resize', reportChrome);
new ResizeObserver(reportChrome).observe(document.body);
reportChrome();

/* ---------------------------------------------------------------- helpers */

function localUiPage(url) {
  const s = String(url || '');
  if (!/^file:\/\//i.test(s)) return '';
  try {
    const m = /\/ui\/([a-z]+)\.html$/i.exec(decodeURIComponent(new URL(s).pathname || ''));
    return m ? m[1].toLowerCase() : '';
  } catch { return ''; }
}

function isNewTab(tab) {
  if (!tab) return true;
  return tab.url === 'klever://newtab' || localUiPage(tab.url) === 'newtab';
}

function isInternal(tab) {
  if (!tab) return true;
  if (isNewTab(tab)) return true;
  if (/^klever:\/\//.test(tab.url || '')) return true;
  return ['onboarding', 'plans', 'about', 'settings', 'extensions', 'downloads', 'menu'].includes(localUiPage(tab.url));
}

function prettyUrl(tab) {
  if (!tab || isInternal(tab)) return '';
  const u = tab.url || '';
  return u.replace(/^https?:\/\//, '').replace(/\/$/, '');
}

function setOmnibox(tab) {
  if (editing) return;
  els.url.value = prettyUrl(tab);
  const secure = tab && /^https:/.test(tab.url);
  els.omnibox.classList.toggle('secure', !!secure);
}

/* ------------------------------------------------------------------- tabs */

const nodes = new Map();

const SLEEP_ICON = 'data:image/svg+xml;base64,' + btoa(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path d="M12.2 9.9A5.2 5.2 0 0 1 6.1 3.8 5.2 5.2 0 1 0 12.2 9.9z" fill="none" stroke="#93aaa3" stroke-width="1.4" stroke-linejoin="round"/></svg>`
);

function tabLabel(tab) {
  if (isNewTab(tab)) return 'Новая вкладка';
  const page = localUiPage(tab.url);
  if (page === 'onboarding') return 'Настройка Клевера';
  if (page === 'plans') return 'Клевер Плюс';
  if (page === 'about') return 'О браузере';
  if (page === 'settings') return 'Настройки';
  if (page === 'extensions') return 'Расширения';
  if (page === 'downloads') return 'Загрузки';
  if (page === 'menu') return 'Меню';
  return tab.title || 'Загрузка…';
}

function makeTabNode(tab) {
  const node = document.createElement('div');
  node.className = 'tab';
  node.dataset.id = tab.id;
  node.innerHTML = `
    <img class="tab-fav" alt="" />
    <span class="tab-title"></span>
    <button class="tab-close" title="Закрыть вкладку">
      <svg viewBox="0 0 10 10"><path d="M2 2l6 6M8 2l-6 6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>
    </button>`;

  const favEl = node.querySelector('.tab-fav');
  favEl.addEventListener('error', () => {
    if (favEl.dataset.fb === '1') return;
    const t = state.tabs.find(x => x.id === tab.id);
    if (!t) return;
    favEl.dataset.fb = '1';
    favEl.src = letterIcon(t);
  });

  node.addEventListener('mousedown', (e) => {
    if (e.button === 0) api.tabs.activate(tab.id);
    if (e.button === 1) { e.preventDefault(); api.tabs.close(tab.id); }
  });
  node.addEventListener('auxclick', (e) => e.preventDefault());
  node.querySelector('.tab-close').addEventListener('mousedown', (e) => {
    e.stopPropagation();
    api.tabs.close(tab.id);
  });
  return node;
}

function renderTabs() {
  const seen = new Set();

  state.tabs.forEach((tab, index) => {
    seen.add(tab.id);
    let node = nodes.get(tab.id);

    if (!node) {
      node = makeTabNode(tab);
      nodes.set(tab.id, node);
    }

    const sleeping = !!tab.hibernated;
    node.classList.toggle('active', tab.id === state.activeId);
    node.classList.toggle('sleeping', sleeping);

    const label = tabLabel(tab);
    node.title = sleeping ? `${label} — спит, нажмите, чтобы открыть` : label;

    const titleEl = node.querySelector('.tab-title');
    if (titleEl.textContent !== label) titleEl.textContent = label;

    const fav = node.querySelector('.tab-fav');
    const spinner = node.querySelector('.tab-spinner');

    if (tab.loading && !sleeping) {
      if (fav) fav.style.display = 'none';
      if (!spinner) {
        const s = document.createElement('div');
        s.className = 'tab-spinner';
        node.insertBefore(s, node.firstChild);
      }
    } else {
      if (spinner) spinner.remove();
      if (fav) {
        fav.style.display = '';
        const src = sleeping ? SLEEP_ICON : (tab.favicon || letterIcon(tab));
        if (src) {
          if (fav.getAttribute('src') !== src) {
            fav.dataset.fb = '';
            fav.src = src;
          }
        } else {
          fav.removeAttribute('src');
        }
      }
    }

    // На узкой вкладке крестик занимает место favicon. Это позволяет
    // закрыть активную вкладку даже когда вкладок стало много.
    node.classList.toggle('narrow', node.offsetWidth > 0 && node.offsetWidth < 126);

    const current = els.tabstrip.children[index];
    if (current !== node) els.tabstrip.insertBefore(node, current || null);
  });

  for (const [id, node] of nodes) {
    if (!seen.has(id)) {
      node.remove();
      nodes.delete(id);
    }
  }

  // keep the active tab visible when the strip overflows
  const active = nodes.get(state.activeId);
  if (active && typeof active.scrollIntoView === 'function') {
    active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  // После перерасчёта flex-ширины обновляем режим «узкая вкладка».
  requestAnimationFrame(() => {
    for (const node of nodes.values()) {
      node.classList.toggle('narrow', node.offsetWidth > 0 && node.offsetWidth < 126);
    }
  });
}

function renderChrome() {
  const tab = state.tabs.find(t => t.id === state.activeId);
  els.back.disabled = !tab || !tab.canGoBack;
  els.fwd.disabled = !tab || !tab.canGoForward;
  els.reload.classList.toggle('loading', !!tab?.loading);
  setOmnibox(tab);
}

function applyState(next) {
  const activeChanged = next.activeId !== state.activeId;
  state = next;
  if (activeChanged && sug.open) hideSuggest();
  renderTabs();
  renderChrome();
}

api.on('tabs:update', applyState);

/* --------------------------------------------------------------- bookmarks */

const BM_PALETTES = [
  ['#9dffd6', '#27c88c'],
  ['#bfe0ff', '#4f93ff'],
  ['#ffe0a8', '#ff9b3d'],
  ['#ffc9d4', '#ff5c8a'],
  ['#d9c8ff', '#8a6bff'],
  ['#b8f5ff', '#26b6d6'],
  ['#d7ffb0', '#7cc93c'],
  ['#ffd0b0', '#ff7043']
];

function paletteFor(text) {
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  return BM_PALETTES[hash % BM_PALETTES.length];
}

function escapeXml(t) {
  return String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
}

function letterIcon(tab) {
  let host = '';
  try { host = new URL(tab.url).hostname.replace(/^www\./, ''); } catch { host = ''; }
  const src = (host || tab.title || '?').trim().replace(/^www\./, '');
  const letter = (src.charAt(0) || '?').toUpperCase();
  const [c1, c2] = paletteFor(host || tab.title || '?');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/></linearGradient></defs><rect width="32" height="32" rx="8" fill="url(#g)"/><text x="16" y="22" text-anchor="middle" font-family="Segoe UI,Arial,sans-serif" font-size="17" font-weight="700" fill="#06231a">${escapeXml(letter)}</text></svg>`;
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

function renderBookmarks(payload) {
  const items = (payload && payload.items) || [];
  const visible = !!(payload && payload.visible) && items.length > 0;
  els.bookmarkbar.hidden = !visible;
  els.bmList.textContent = '';

  const frag = document.createDocumentFragment();
  for (const b of items) {
    const [c1, c2] = paletteFor(b.title || b.url);
    const chip = document.createElement('button');
    chip.className = 'bm-chip';
    chip.title = `${b.title}\n${b.url}`;

    const ico = document.createElement('span');
    ico.className = 'bm-ico';
    ico.style.background = `linear-gradient(145deg, ${c1}, ${c2})`;
    ico.textContent = (b.title || '?').trim().charAt(0).toUpperCase();

    const title = document.createElement('span');
    title.className = 'bm-title';
    title.textContent = b.title || b.url;

    chip.append(ico, title);
    chip.addEventListener('mousedown', (e) => {
      if (e.button === 0) api.nav.go(b.url);
      if (e.button === 1) { e.preventDefault(); api.tabs.create(b.url, true); }
    });
    chip.addEventListener('auxclick', (e) => e.preventDefault());
    frag.appendChild(chip);
  }
  els.bmList.appendChild(frag);
  requestAnimationFrame(reportChrome);
}

api.on('bookmarks:update', renderBookmarks);

/* -------------------------------------------------------------- navigation */

function go(input) {
  const value = input.trim();
  if (!value) return;
  api.nav.go(value);
}

function engineName(id) {
  return id === 'yandex' ? 'Яндекс' : id === 'ddg' ? 'DuckDuckGo' : 'Google';
}

function looksLikeUrl(input) {
  const s = input.trim();
  if (!s || /\s/.test(s)) return false;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return true;
  if (/^(localhost|[\d.]+)(:\d+)?(\/.*)?$/i.test(s)) return true;
  return /^[^\s/]+\.[^\s/]{2,}/.test(s);
}

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

const sug = { items: [], index: 0, open: false, token: 0, timer: null };

function buildSuggestItems(q, res) {
  const items = [];
  const query = String(q || '').trim();
  if (!query) return items;
  const isUrl = looksLikeUrl(query);
  items.push(isUrl
    ? { kind: 'url', text: query, sub: 'Перейти на сайт', value: query }
    : { kind: 'search', text: query, sub: 'Поиск: ' + engineName(res && res.engine), value: query });
  const seen = new Set([query.toLowerCase()]);
  for (const l of ((res && res.local) || [])) {
    if (!l || !l.url) continue;
    const key = String(l.url).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({
      kind: l.type === 'bookmark' ? 'bookmark' : 'history',
      text: l.title || l.url,
      sub: hostOf(l.url),
      value: l.url
    });
    if (items.length >= 9) return items;
  }
  for (const raw of ((res && res.suggestions) || [])) {
    const t = String(raw || '').trim();
    if (!t) continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ kind: 'search', text: t, sub: '', value: t });
    if (items.length >= 9) break;
  }
  return items;
}

function hideSuggest() {
  clearTimeout(sug.timer);
  sug.token++;
  sug.items = [];
  sug.index = 0;
  sug.open = false;
  api.suggest.hide();
}

function showSuggest() {
  if (!sug.items.length) { hideSuggest(); return; }
  sug.open = true;
  if (sug.index < 0 || sug.index >= sug.items.length) sug.index = 0;
  const r = els.omnibox.getBoundingClientRect();
  api.suggest.show({
    x: Math.round(r.left),
    y: Math.round(r.bottom + 4),
    width: Math.round(r.width),
    items: sug.items,
    index: sug.index,
    query: els.url.value.trim()
  });
}

async function querySuggest() {
  const q = els.url.value.trim();
  if (!q) { hideSuggest(); return; }
  const token = ++sug.token;
  let res = null;
  try { res = await api.suggest.query(q); } catch { res = null; }
  if (token !== sug.token) return;
  if (!editing || document.activeElement !== els.url) return;
  if (els.url.value.trim() !== q) return;
  sug.items = buildSuggestItems(q, res);
  sug.index = 0;
  showSuggest();
}

els.url.addEventListener('focus', () => {
  editing = true;
  els.omnibox.classList.add('focused');
  els.url.select();
});

els.url.addEventListener('input', () => {
  clearTimeout(sug.timer);
  if (!els.url.value.trim()) { hideSuggest(); return; }
  sug.timer = setTimeout(querySuggest, 70);
});

els.url.addEventListener('blur', () => {
  editing = false;
  els.omnibox.classList.remove('focused');
  hideSuggest();
  const tab = state.tabs.find(t => t.id === state.activeId);
  setOmnibox(tab);
});

els.url.addEventListener('keydown', (e) => {
  if (sug.open && sug.items.length) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      sug.index = (sug.index + 1) % sug.items.length;
      api.suggest.highlight(sug.index);
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      sug.index = (sug.index - 1 + sug.items.length) % sug.items.length;
      api.suggest.highlight(sug.index);
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const item = sug.items[sug.index];
      const value = item ? item.value : els.url.value;
      hideSuggest();
      editing = false;
      els.url.blur();
      go(value);
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      hideSuggest();
      return;
    }
  }
  if (e.key === 'Enter') {
    e.preventDefault();
    const value = els.url.value;
    hideSuggest();
    els.url.blur();
    go(value);
  } else if (e.key === 'Escape') {
    const tab = state.tabs.find(t => t.id === state.activeId);
    editing = false;
    hideSuggest();
    setOmnibox(tab);
    els.url.blur();
    api.nav.focusPage();
  }
});

api.on('suggest:pick', (payload) => {
  const item = payload && payload.item;
  if (!item) return;
  hideSuggest();
  editing = false;
  els.omnibox.classList.remove('focused');
  els.url.blur();
  go(item.value || item.text || '');
});

window.addEventListener('blur', () => { if (sug.open) hideSuggest(); });

els.omnibox.addEventListener('mousedown', (e) => {
  if (e.target !== els.url) {
    e.preventDefault();
    els.url.focus();
  }
});

els.back.addEventListener('click', () => api.nav.action('back'));
els.fwd.addEventListener('click', () => api.nav.action('forward'));
els.reload.addEventListener('click', () => {
  const tab = state.tabs.find(t => t.id === state.activeId);
  api.nav.action(tab?.loading ? 'stop' : 'reload');
});
els.home.addEventListener('click', () => api.nav.action('home'));
els.newtab.addEventListener('click', () => api.tabs.create(null, false));

/* -------------------------------------------------------------- window ui */

els.min.addEventListener('click', () => api.win.minimize());
els.max.addEventListener('click', () => api.win.maximize());
els.close.addEventListener('click', () => api.win.close());

els.toolbar.addEventListener('dblclick', (e) => {
  if (e.target === els.toolbar) api.win.maximize();
});

api.on('win:state', ({ maximized }) => {
  document.body.classList.toggle('maximized', !!maximized);
});

/* ------------------------------------------------------------------- menu */

els.menuBtn.addEventListener('mousedown', (e) => {
  e.stopPropagation();
  api.menu.toggle();
});

els.extBtn.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  hideSuggest();
  const r = els.extBtn.getBoundingClientRect();
  api.ext.popup({ right: Math.round(r.right), bottom: Math.round(r.bottom) });
});

function renderDownloads(payload) {
  const items = (payload && payload.items) || [];
  const active = items.filter(d => d.state === 'progressing' || d.state === 'paused');
  if (active.length) {
    let total = 0;
    let got = 0;
    let known = false;
    for (const d of active) {
      total += d.totalBytes || 0;
      got += d.receivedBytes || 0;
      if (d.totalBytes > 0) known = true;
    }
    const p = known && total > 0 ? Math.min(1, got / total) : 0.08;
    els.dlBtn.classList.add('active');
    els.dlBtn.style.setProperty('--dl-progress', p.toFixed(3));
    els.dlBadge.hidden = false;
    els.dlBadge.textContent = active.length > 9 ? '9+' : String(active.length);
    els.dlBtn.title = `Загрузки: активных ${active.length} (Ctrl+J)`;
  } else {
    els.dlBtn.classList.remove('active');
    els.dlBtn.style.removeProperty('--dl-progress');
    els.dlBadge.hidden = true;
    els.dlBtn.title = 'Загрузки (Ctrl+J)';
  }
}

api.on('downloads:update', renderDownloads);

els.dlBtn.addEventListener('mousedown', (e) => {
  e.stopPropagation();
  const r = els.dlBtn.getBoundingClientRect();
  api.downloads.popup({ right: Math.round(r.right), bottom: Math.round(r.bottom) });
});

api.on('theme:update', (id) => {
  if (window.KleverThemes) window.KleverThemes.apply(id);
});

/* ------------------------------------------------------------------ toast */

let toastTimer = null;
api.on('toast', ({ text }) => {
  els.toast.textContent = text;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { els.toast.hidden = true; }, 2600);
});

/* --------------------------------------------------------------- omnibox */

api.on('ui:focus-omnibox', () => {
  els.url.focus();
  els.url.select();
});

/* ------------------------------------------------------------- initial sync */

api.ui.ready();
