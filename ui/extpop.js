'use strict';

const bridge = window.kleverExtPopup;
const card = document.querySelector('.card');
const viewList = document.getElementById('viewList');
const viewDetail = document.getElementById('viewDetail');
const listEl = document.getElementById('list');
const emptyEl = document.getElementById('empty');
const countEl = document.getElementById('count');
const openAllBtn = document.getElementById('openAll');
const installFolderBtn = document.getElementById('installFolder');
const openStoreBtn = document.getElementById('openStore');
const detailBody = document.getElementById('detailBody');
const backBtn = document.getElementById('backBtn');
const menuBtn = document.getElementById('menuBtn');
const menuEl = document.getElementById('menu');
const errEl = document.getElementById('err');

const model = { extensions: [], openSites: [] };
let view = 'list';
let currentId = '';
let lastFocusId = null;
let menuOpen = false;
let deleteArmed = false;
let armTimer = null;
let busy = false;
let errTimer = null;

const ICON_GLOBE = '<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="6.6" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M3.6 10h12.8M10 3.4c1.9 1.8 2.9 4 2.9 6.6s-1 4.8-2.9 6.6c-1.9-1.8-2.9-4-2.9-6.6s1-4.8 2.9-6.6z" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>';

const PERM_LABELS = {
  storage: 'Хранилище',
  scripting: 'Внедрение скриптов',
  tabs: 'Вкладки',
  activeTab: 'Активная вкладка',
  cookies: 'Файлы cookie',
  webRequest: 'Сетевые запросы',
  webRequestBlocking: 'Блокировка запросов',
  alarms: 'Таймеры',
  notifications: 'Уведомления',
  contextMenus: 'Контекстное меню',
  history: 'История',
  bookmarks: 'Закладки',
  downloads: 'Загрузки',
  clipboardWrite: 'Запись в буфер обмена',
  clipboardRead: 'Чтение буфера обмена',
  management: 'Управление расширениями',
  idle: 'Отслеживание простоя',
  unlimitedStorage: 'Хранилище без лимита',
  webNavigation: 'Навигация',
  declarativeNetRequest: 'Правила блокировки',
  declarativeNetRequestWithHostAccess: 'Правила блокировки',
  declarativeNetRequestFeedback: 'Правила блокировки',
  tts: 'Синтез речи',
  geolocation: 'Геолокация',
  topSites: 'Популярные сайты'
};

function showErr(text) {
  if (!text) return;
  errEl.textContent = String(text);
  errEl.hidden = false;
  clearTimeout(errTimer);
  errTimer = setTimeout(() => { errEl.hidden = true; }, 3200);
  reportSize();
}

function hideErr() {
  clearTimeout(errTimer);
  errEl.hidden = true;
}

function permLabel(p) {
  return PERM_LABELS[p] || String(p || '');
}

function allPatterns(ext) {
  const out = [];
  const seen = new Set();
  for (const raw of [].concat(ext.matches || [], ext.hostPermissions || [])) {
    const m = String(raw || '').trim();
    if (!m || seen.has(m)) continue;
    seen.add(m);
    out.push(m);
  }
  return out;
}

function isAllMask(m) {
  const s = String(m || '').trim();
  if (s === '<all_urls>') return true;
  return /^(\*|https?):\/\/\*(\/.*)?$/.test(s);
}

function maskLabel(m) {
  let s = String(m || '').trim();
  if (s === '<all_urls>') return 'Все сайты';
  s = s.replace(/^(\*|https?|file|ftp):\/\//, '');
  s = s.replace(/\/\*$/, '');
  return s || '*';
}

function siteAccess(ext) {
  const patterns = allPatterns(ext);
  if (!patterns.length) return { all: false, patterns: [], labels: [] };
  const all = patterns.some(isAllMask);
  return { all, patterns, labels: all ? [] : patterns.map(maskLabel) };
}

function summaryText(ext) {
  const parts = [];
  const access = siteAccess(ext);
  if (access.all) parts.push('Все сайты');
  else if (access.labels.length) parts.push(access.labels.length <= 2 ? access.labels.join(', ') : access.labels.slice(0, 2).join(', ') + ' +' + (access.labels.length - 2));
  else parts.push('Нет доступа к сайтам');
  if (ext.cssCount) parts.push('CSS ' + ext.cssCount);
  if (ext.jsCount) parts.push('JS ' + ext.jsCount);
  return parts.join(' · ');
}

function makeIcon(ext, size) {
  const ico = document.createElement('div');
  ico.className = 'ico';
  if (ext.icon) {
    const img = document.createElement('img');
    img.alt = '';
    img.src = ext.icon;
    img.addEventListener('error', () => {
      img.remove();
      ico.textContent = ((ext.name || '?').trim().charAt(0) || '?').toUpperCase();
    });
    ico.appendChild(img);
  } else {
    ico.textContent = ((ext.name || '?').trim().charAt(0) || '?').toUpperCase();
  }
  return ico;
}

function makeSwitch(ext) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'tgl' + (ext.enabled ? ' on' : '');
  b.setAttribute('role', 'switch');
  b.setAttribute('aria-checked', ext.enabled ? 'true' : 'false');
  b.setAttribute('aria-label', ext.enabled ? 'Отключить расширение' : 'Включить расширение');
  b.title = ext.enabled ? 'Отключить' : 'Включить';
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleExt(ext);
  });
  return b;
}

let sizeTimer = null;
function reportSize() {
  const send = () => {
    try { bridge.size(Math.ceil(card.getBoundingClientRect().height) + 12); } catch { /* ignore */ }
  };
  send();
  clearTimeout(sizeTimer);
  sizeTimer = setTimeout(send, 60);
}

/* ------------------------------------------------------------------- state */

function applyState(state) {
  if (!state) return;
  if (Array.isArray(state.extensions)) model.extensions = state.extensions;
  if (Array.isArray(state.openSites)) model.openSites = state.openSites;
}

function applyPayload(p) {
  if (!p) return;
  applyState(p.state);
  const focus = String(p.focusId || '');
  const focusExt = focus && model.extensions.find(x => x.id === focus);
  if (focusExt && focus !== lastFocusId) {
    currentId = focus;
    view = 'detail';
    closeMenu();
  } else if (view === 'detail' && !model.extensions.find(x => x.id === currentId)) {
    currentId = '';
    view = 'list';
    closeMenu();
  }
  lastFocusId = focus;
  render();
}

function currentExt() {
  return model.extensions.find(x => x.id === currentId) || null;
}

/* -------------------------------------------------------------------- list */

function buildListRow(ext) {
  const row = document.createElement('div');
  row.className = 'dli clickable' + (ext.enabled ? '' : ' off');
  row.dataset.id = ext.id;
  row.title = ext.actionTitle || ext.name || '';

  row.appendChild(makeIcon(ext));

  const main = document.createElement('div');
  main.className = 'main';

  const top = document.createElement('div');
  top.className = 'top';
  const nm = document.createElement('span');
  nm.className = 'nm';
  nm.textContent = ext.name || ext.id;
  const st = document.createElement('span');
  st.className = 'st';
  st.textContent = ext.enabled ? 'вкл' : 'выкл';
  top.append(nm, st);

  const meta = document.createElement('div');
  meta.className = 'meta';
  meta.textContent = summaryText(ext);

  main.append(top, meta);

  row.append(main, makeSwitch(ext));
  // Если расширение объявило browser_action/action.default_popup, открываем
  // его настоящее меню. Карточка Клевера нужна только для расширений без
  // собственного popup (иначе мы подменяли бы интерфейс расширения своим).
  row.addEventListener('click', () => {
    if ((ext.hasPopup || ext.hasOptions) && bridge && typeof bridge.openExtensionPopup === 'function') {
      try { bridge.openExtensionPopup(ext.id); } catch { openDetail(ext.id); }
    } else {
      openDetail(ext.id);
    }
  });
  return row;
}

function renderList() {
  const exts = model.extensions.slice().sort((a, b) => {
    const ea = a.enabled ? 1 : 0;
    const eb = b.enabled ? 1 : 0;
    if (ea !== eb) return eb - ea;
    return (a.name || '').localeCompare(b.name || '', 'ru');
  });

  countEl.textContent = exts.length ? String(exts.length) : '';
  openAllBtn.hidden = exts.length === 0;
  listEl.textContent = '';
  emptyEl.hidden = exts.length > 0;

  if (exts.length) {
    const frag = document.createDocumentFragment();
    for (const ext of exts) frag.appendChild(buildListRow(ext));
    listEl.appendChild(frag);
  }
  reportSize();
}

/* ------------------------------------------------------------------ detail */

function makeSection(title) {
  const sec = document.createElement('div');
  sec.className = 'sec';
  if (title) {
    const t = document.createElement('div');
    t.className = 'sec-title';
    t.textContent = title;
    sec.appendChild(t);
  }
  return sec;
}

function kvRow(label, value) {
  const row = document.createElement('div');
  row.className = 'kv';
  const s = document.createElement('span');
  s.textContent = label;
  const v = document.createElement('b');
  v.textContent = value;
  row.append(s, v);
  return row;
}

function renderDetail() {
  const ext = currentExt();
  if (!ext) { view = 'list'; currentId = ''; renderList(); return; }

  detailBody.textContent = '';

  // hero
  const hero = document.createElement('div');
  hero.className = 'hero';
  hero.appendChild(makeIcon(ext));
  const hm = document.createElement('div');
  hm.className = 'hero-main';
  const nm = document.createElement('div');
  nm.className = 'hero-name';
  nm.textContent = ext.name || ext.id;
  nm.title = ext.name || '';
  const meta = document.createElement('div');
  meta.className = 'hero-meta';
  const bits = [];
  if (ext.version) bits.push('v' + ext.version);
  bits.push(ext.source === 'store' ? 'Chrome Web Store' : 'Папка');
  meta.textContent = bits.join(' · ');
  hm.append(nm, meta);
  hero.appendChild(hm);
  detailBody.appendChild(hero);

  if (ext.description) {
    const d = document.createElement('div');
    d.className = 'desc';
    d.textContent = ext.description;
    detailBody.appendChild(d);
  } else if (ext.actionTitle && ext.actionTitle !== ext.name) {
    const d = document.createElement('div');
    d.className = 'desc';
    d.textContent = ext.actionTitle;
    detailBody.appendChild(d);
  }

  // собственное меню расширения (action.default_popup) или страница настроек
  if (ext.hasPopup || ext.hasOptions) {
    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'mi';
    const sp = document.createElement('span');
    sp.textContent = 'Открыть меню расширения';
    openBtn.appendChild(sp);
    openBtn.addEventListener('click', () => {
      try { bridge.openExtensionPopup(ext.id); } catch { /* ignore */ }
    });
    detailBody.appendChild(openBtn);
  }

  // enable toggle
  const tr = document.createElement('div');
  tr.className = 'trow';
  const trm = document.createElement('div');
  trm.className = 'trow-main';
  const trt = document.createElement('div');
  trt.className = 'trow-title';
  trt.textContent = ext.enabled ? 'Расширение включено' : 'Расширение отключено';
  const trs = document.createElement('div');
  trs.className = 'trow-sub';
  trs.textContent = ext.enabled
    ? 'Стили и скрипты применяются к подходящим сайтам'
    : 'На сайты не влияет, пока не включите его снова';
  trm.append(trt, trs);
  tr.append(trm, makeSwitch(ext));
  detailBody.appendChild(tr);

  // site access
  const secSites = makeSection('Доступ к сайтам');
  const access = siteAccess(ext);
  if (access.all) {
    const box = document.createElement('div');
    box.className = 'site-all';
    box.innerHTML = ICON_GLOBE;
    const txt = document.createElement('span');
    txt.textContent = 'Все сайты';
    box.appendChild(txt);
    secSites.appendChild(box);
    const sub = document.createElement('div');
    sub.className = 'site-sub';
    const openCount = (model.openSites || []).length;
    const openHosts = (model.openSites || []).slice(0, 3).map(x => x.host).join(', ');
    sub.textContent = 'Стили и скрипты расширения подключаются к любой открытой странице' + (openCount ? ' (сейчас открыто: ' + openHosts + (openCount > 3 ? ' и ещё ' + (openCount - 3) : '') + ')' : '');
    secSites.appendChild(sub);
  } else if (access.patterns.length) {
    const chips = document.createElement('div');
    chips.className = 'chips';
    for (const m of access.patterns) {
      const c = document.createElement('span');
      c.className = 'chip';
      c.textContent = maskLabel(m);
      c.title = m;
      chips.appendChild(c);
    }
    secSites.appendChild(chips);
  } else {
    const none = document.createElement('div');
    none.className = 'none';
    none.textContent = 'Нет доступа ни к одному сайту';
    secSites.appendChild(none);
  }
  detailBody.appendChild(secSites);

  // capabilities
  const secCap = makeSection('Что добавляет на страницы');
  secCap.appendChild(kvRow('Стили (CSS)', ext.cssCount ? countFiles(ext.cssCount) : 'не используются'));
  secCap.appendChild(kvRow('Скрипты (JS)', ext.jsCount ? countFiles(ext.jsCount) : 'не используются'));

  const perms = Array.isArray(ext.permissions) ? ext.permissions.filter(Boolean) : [];
  if (perms.length) {
    const pt = document.createElement('div');
    pt.className = 'sec-title';
    pt.style.marginTop = '9px';
    pt.textContent = 'Разрешения браузера';
    secCap.appendChild(pt);
    const chips = document.createElement('div');
    chips.className = 'chips';
    for (const p of perms) {
      const c = document.createElement('span');
      c.className = 'chip';
      c.textContent = permLabel(p);
      c.title = p;
      chips.appendChild(c);
    }
    secCap.appendChild(chips);
  }
  detailBody.appendChild(secCap);

  // warnings
  const warnings = Array.isArray(ext.warnings) ? ext.warnings.filter(Boolean) : [];
  if (warnings.length) {
    const note = document.createElement('div');
    note.className = 'note warn';
    note.textContent = warnings.join(' · ');
    detailBody.appendChild(note);
  }

  // limitations note
  const note = document.createElement('div');
  note.className = 'note';
  let nt = 'Скрипты расширения выполняются в изолированном мире страницы; поддерживаются chrome.storage, chrome.runtime, chrome.i18n, chrome.tabs, chrome.cookies, chrome.alarms, chrome.proxy и chrome.webRequest.';
  if (ext.hasBackground) nt += ' Фоновая служба (service_worker) запускается вместе с расширением.';
  if (ext.hasPopup) nt += ' Собственное меню расширения открывается кнопкой выше.';
  note.textContent = nt;
  detailBody.appendChild(note);

  if (menuOpen) buildMenuItems(ext);
  reportSize();
}

function countFiles(n) {
  const num = Number(n) || 0;
  if (num === 1) return '1 файл';
  if (num > 1 && num < 5) return num + ' файла';
  return num + ' файлов';
}

function render() {
  viewList.hidden = view !== 'list';
  viewDetail.hidden = view !== 'detail';
  if (view === 'list') {
    closeMenu();
    renderList();
  } else {
    renderDetail();
  }
  reportSize();
}

/* ------------------------------------------------------------------ actions */

function openDetail(id) {
  const ext = model.extensions.find(x => x.id === id);
  if (!ext) return;
  currentId = id;
  view = 'detail';
  hideErr();
  closeMenu();
  render();
}

async function toggleExt(ext) {
  if (busy) return;
  busy = true;
  let res = null;
  try { res = await bridge.toggle(ext.id, !ext.enabled); } catch { res = null; }
  busy = false;
  if (res && res.state) applyState(res.state);
  if (res && res.ok === false) showErr(res.error || 'Не удалось изменить состояние');
  else render();
}

async function doRemove(ext) {
  if (busy) return;
  busy = true;
  let res = null;
  try { res = await bridge.remove(ext.id); } catch { res = null; }
  busy = false;
  closeMenu();
  if (res && res.state) applyState(res.state);
  if (res && res.ok) {
    currentId = '';
    view = 'list';
    hideErr();
    render();
  } else {
    showErr((res && res.error) || 'Не удалось удалить расширение');
  }
}

/* --------------------------------------------------------------------- menu */

function closeMenu() {
  if (!menuOpen && menuEl.hidden) return;
  menuOpen = false;
  deleteArmed = false;
  clearTimeout(armTimer);
  menuEl.hidden = true;
  menuEl.textContent = '';
}

function buildMenuItems(ext) {
  menuEl.textContent = '';

  const addItem = (label, onClick, opts) => {
    const o = opts || {};
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'mi' + (o.danger ? ' danger' : '') + (o.armed ? ' armed' : '');
    const span = document.createElement('span');
    span.textContent = label;
    b.appendChild(span);
    if (o.sub) {
      const sm = document.createElement('small');
      sm.textContent = o.sub;
      b.appendChild(sm);
    }
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      onClick();
    });
    menuEl.appendChild(b);
    return b;
  };

  addItem(ext.enabled ? 'Отключить расширение' : 'Включить расширение', () => {
    closeMenu();
    toggleExt(ext);
  });

  if (ext.storeId) {
    addItem('Открыть в Chrome Web Store', () => {
      closeMenu();
      try { bridge.action('store-page', ext.storeId); } catch { /* ignore */ }
    }, { sub: 'Страница расширения в магазине' });
  }

  addItem('Все расширения', () => {
    closeMenu();
    try { bridge.action('open-all', 'folder'); } catch { /* ignore */ }
  }, { sub: 'Стили, скрипты и установленные расширения' });

  const sep = document.createElement('div');
  sep.className = 'msep';
  menuEl.appendChild(sep);

  addItem(deleteArmed ? 'Точно удалить?' : 'Удалить расширение', () => {
    if (!deleteArmed) {
      deleteArmed = true;
      clearTimeout(armTimer);
      armTimer = setTimeout(() => {
        if (menuOpen) { deleteArmed = false; buildMenuItems(ext); reportSize(); }
      }, 3000);
      buildMenuItems(ext);
      reportSize();
      return;
    }
    deleteArmed = false;
    clearTimeout(armTimer);
    doRemove(ext);
  }, {
    danger: true,
    armed: deleteArmed,
    sub: deleteArmed ? 'Нажмите ещё раз, чтобы удалить файлы расширения' : 'Файлы расширения будут удалены с компьютера'
  });
}

function openMenu() {
  const ext = currentExt();
  if (!ext) return;
  menuOpen = true;
  deleteArmed = false;
  clearTimeout(armTimer);
  buildMenuItems(ext);
  menuEl.hidden = false;
  reportSize();
}

/* ------------------------------------------------------------------- events */

backBtn.addEventListener('click', () => {
  closeMenu();
  view = 'list';
  currentId = '';
  render();
});

menuBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  if (menuOpen) { closeMenu(); reportSize(); }
  else openMenu();
});

document.addEventListener('click', (e) => {
  if (!menuOpen) return;
  if (menuEl.contains(e.target) || e.target === menuBtn || menuBtn.contains(e.target)) return;
  closeMenu();
  reportSize();
});

openAllBtn.addEventListener('click', () => {
  try { bridge.action('open-all', 'folder'); } catch { /* ignore */ }
});

openStoreBtn.addEventListener('click', () => {
  try { bridge.action('store'); } catch { /* ignore */ }
});

installFolderBtn.addEventListener('click', async () => {
  if (busy) return;
  busy = true;
  hideErr();
  let res = null;
  try { res = await bridge.installFolder(); } catch { res = null; }
  busy = false;
  if (res && res.ok) {
    if (res.state) applyState(res.state);
    const id = res.id || (res.ext && res.ext.id) || '';
    if (id && model.extensions.find(x => x.id === id)) openDetail(id);
    else render();
  } else if (res && res.error) {
    showErr(res.error);
  } else if (res && res.canceled) {
    render();
  }
});

window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  e.preventDefault();
  if (menuOpen) { closeMenu(); reportSize(); }
  else { try { bridge.close(); } catch { /* ignore */ } }
});

if (bridge) {
  bridge.onUpdate((p) => applyPayload(p));
  bridge.state().then((p) => { if (p) applyPayload(p); }).catch(() => {});
}

const T = window.KleverThemes;
if (window.kleverTheme) {
  window.kleverTheme.get().then((id) => { if (T && T.isValid(id)) T.apply(id); }).catch(() => {});
  window.kleverTheme.on((id) => { if (T && T.isValid(id)) T.apply(id); });
}
