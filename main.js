'use strict';

const {
  app, BrowserWindow, WebContentsView, ipcMain, shell,
  Menu, screen, session, clipboard, safeStorage, dialog, protocol
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const importer = require('./importer');
const voice = require('./voice');
const extensions = require('./extensions');
const suggest = require('./suggest');
const updater = require('./updater');
const THEMES = require('./ui/themes.js');

const ROOT = __dirname;
const NEWTAB = 'klever://newtab';
const ONBOARDING = 'klever://onboarding';
const PLANS = 'klever://plans';
const ABOUT = 'klever://about';
const SETTINGS = 'klever://settings';
const EXTENSIONS = 'klever://extensions';
const NEWTAB_FILE = path.join(ROOT, 'ui', 'newtab.html');
const ONBOARDING_FILE = path.join(ROOT, 'ui', 'onboarding.html');
const PLANS_FILE = path.join(ROOT, 'ui', 'plans.html');
const ABOUT_FILE = path.join(ROOT, 'ui', 'about.html');
const SETTINGS_FILE = path.join(ROOT, 'ui', 'settings.html');
const EXTENSIONS_FILE = path.join(ROOT, 'ui', 'extensions.html');
const DOWNLOADS = 'klever://downloads';
const DOWNLOADS_FILE = path.join(ROOT, 'ui', 'downloads.html');
const MENU = 'klever://menu';
const MENU_FILE = path.join(ROOT, 'ui', 'menu.html');
const PERMISSION_FILE = path.join(ROOT, 'ui', 'permission.html');
const DLPOP_FILE = path.join(ROOT, 'ui', 'dlpop.html');
const EXTPOP_FILE = path.join(ROOT, 'ui', 'extpop.html');
const CHROME_FALLBACK = 96;
const OPTIMIZE_TICK_MS = 5000;
const OPTIMIZE_TIMES = [1, 5, 15, 30];
const OPTIMIZE_COUNTS = [3, 5, 8, 10];
const MEM_LIMITS = [350, 500, 750, 1000];
const ONBOARDING_PROVIDERS = {
  google: 'https://accounts.google.com/ServiceLogin',
  yandex: 'https://passport.yandex.ru/auth',
  vk: 'https://vk.com/login',
  mailru: 'https://account.mail.ru/login',
  github: 'https://github.com/login'
};
const onboardingVersion = () => String(app.getVersion() || '1.0.0');
const SUBSCRIPTION_TIERS = {
  free: { id: 'free', name: 'Free' },
  plus: { id: 'plus', name: 'Клевер Плюс' },
  pro: { id: 'pro', name: 'Клевер Плюс Про' }
};
const DEVELOPER_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAyMYJAgpOTcxKlifi5XZ3SXbMJ3jqNNcLVDsUF+Wp+88=
-----END PUBLIC KEY-----`;
const DEVELOPER_COOKIE = 'klever-developer-v1';
const DEVELOPER_KEY_FILE = 'developer.sig';

function isDeveloperProfile() {
  try {
    const key = crypto.createPublicKey(DEVELOPER_PUBLIC_KEY);
    const files = [path.join(app.getPath('userData'), DEVELOPER_KEY_FILE)];
    if (process.env.KLEVER_DEVELOPER_KEY) files.push(String(process.env.KLEVER_DEVELOPER_KEY));
    for (const file of files) {
      let raw = '';
      try { raw = fs.readFileSync(file, 'utf8').trim(); } catch { continue; }
      if (!raw) continue;
      const sig = Buffer.from(raw, 'base64');
      if (sig.length !== 64) continue;
      if (crypto.verify(null, Buffer.from(DEVELOPER_COOKIE, 'utf8'), key, sig)) return true;
    }
  } catch { /* ignore */ }
  return false;
}

function normalizeSubscription(raw) {
  const tier = raw && typeof raw === 'object' && SUBSCRIPTION_TIERS[raw.tier] ? raw.tier : 'free';
  const at = raw && typeof raw === 'object' ? Number(raw.activatedAt) : 0;
  return { tier, activatedAt: Number.isFinite(at) && at > 0 ? at : 0 };
}

let win = null;
let chromeHeight = CHROME_FALLBACK;
let tabs = [];
let activeId = null;
let tabSeq = 1;
let quitting = false;
let saveTimer = null;
let dlWin = null;
let dlShownAt = 0;
let lastDlClosedAt = 0;
let extWin = null;
let extShownAt = 0;
let lastExtClosedAt = 0;
let extFocusId = '';
let extDialogOpen = false;
let extPageWin = null;
let extPageExtId = '';
let extPageShownAt = 0;
let menuReturnId = null;
let menuWin = null;
let menuShownAt = 0;
let updateController = null;
let updateCheckTimer = null;
let optimizeTimer = null;
let sleptTotal = 0;
let voiceSession = null;
let voiceSender = null;
let vaultKey = null;
let folderExtensions = [];
let permWin = null;
let permCurrent = null;
let permPayload = null;
let permQueue = [];
let permSeq = 0;
let permNextTimer = null;
let permProbe = null;
const permGrants = new Map();
// Среда выполнения расширений: контексты (фон, popup, страницы) и фоновые окна
const extContexts = new Map();      // webContents.id → { extId, kind, wc, tabId? }
const extBgWins = new Map();        // extId → BrowserWindow (скрытая фоновая страница)
const extPending = new Map();       // reqId → ожидание ответа на сообщение/событие
let extReqSeq = 0;
const extPorts = new Map();         // portId → { origin: wc, targets: Set<wc>, pending: [] }
const extAlarms = new Map();        // extId → Map(name → { timer, info, periodMs })
const extProxySettings = new Map(); // extId → { value, scope }
const extActionState = new Map();   // extId → { badgeText, badgeColor, title }
const extStorageSession = new Map();// extId → {} (storage.session)
const extOffscreenWins = new Map(); // extId → Map(url → BrowserWindow) (chrome.offscreen)
const extCaptureStreams = new Map();// streamId → { extId, tabId }
let extPendingCapture = null;       // последний запрос захвата вкладки для getDisplayMedia
let extProxyOwner = '';
let extLoginHooked = false;
const extListenerEvents = new Map();// extId → Set(eventName) (кто подписан на webRequest/runtime)
let suggestWin = null;
let suggestLast = null;
let suggestPending = null;
let suggestShowPending = false;
// Ресурсы расширений (chrome.runtime.getURL → klever-ext://<id>/<path>)
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'klever-ext',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  }
]);

let dlSeq = 0;
const activeDownloads = new Map();

const ENGINE_URLS = {
  google: 'https://www.google.com/search?q=',
  yandex: 'https://yandex.ru/search/?text=',
  ddg: 'https://duckduckgo.com/?q='
};

const DEFAULT_LINKS = [
  { title: 'Google', url: 'https://www.google.com' },
  { title: 'YouTube', url: 'https://www.youtube.com' },
  { title: 'GitHub', url: 'https://github.com' },
  { title: 'Wikipedia', url: 'https://ru.wikipedia.org' },
  { title: 'ВКонтакте', url: 'https://vk.com' },
  { title: 'Telegram', url: 'https://web.telegram.org' },
  { title: 'Twitch', url: 'https://www.twitch.tv' },
  { title: 'Хабр', url: 'https://habr.com' }
];

/* ------------------------------------------------------------------ store */

const dataFile = () => path.join(app.getPath('userData'), 'klever-data.json');

let data = {
  engine: 'google',
  theme: THEMES.DEFAULT_THEME,
  background: 'mountains',
  customBackground: '',
  downloads: [],
  quickLinks: DEFAULT_LINKS.slice(),
  session: [],
  bounds: null,
  maximized: false,
  onboarding: { version: '', done: false, completedAt: 0, provider: '' },
  subscription: { tier: 'free', activatedAt: 0 },
  settings: {
    optimize: true,
    optimizeAfterMin: 5,
    optimizeMinTabs: 3,
    memGuard: true,
    memLimitMb: 500,
    bookmarksBar: true
  },
  bookmarks: [],
  history: [],
  passwords: [],
  extensions: {
    disabled: [],
    cssRules: []
  }
};

/* --- исправление кракозябр (UTF-8, ошибочно прочитанный как Windows-1251) --- */
let cp1251RevMap = null;

function cp1251Reverse() {
  if (cp1251RevMap) return cp1251RevMap;
  const map = new Map();
  try {
    const dec = new TextDecoder('windows-1251');
    for (let b = 0; b < 256; b++) {
      const ch = dec.decode(Uint8Array.of(b));
      if (ch && ch !== '\uFFFD' && !map.has(ch)) map.set(ch, b);
    }
  } catch { /* ignore */ }
  cp1251RevMap = map;
  return map;
}

function repairMojibake(value) {
  const s = String(value ?? '');
  if (!s || !/[\u0400-\u045F]/.test(s)) return s;
  const rev = cp1251Reverse();
  if (!rev.size) return s;
  const bytes = [];
  for (const ch of s) {
    const b = rev.get(ch);
    if (b === undefined) return s;
    bytes.push(b);
  }
  try {
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes));
    if (decoded && decoded !== s && /[\u0400-\u04FFA-Za-z]/.test(decoded)) return decoded;
  } catch { /* не двойная кодировка */ }
  return s;
}

const BACKGROUND_IDS = ['mountains', 'sakura', 'blossom', 'minecraft'];
const MAX_BG_IMAGE_CHARS = 24 * 1024 * 1024;

function sanitizeBackgroundImage(value) {
  const s = typeof value === 'string' ? value.trim() : '';
  if (!s) return '';
  if (/^data:image\/(png|jpe?g|webp|gif|svg\+xml|bmp|avif);base64,[A-Za-z0-9+/=\s]+$/i.test(s)) {
    return s.length <= MAX_BG_IMAGE_CHARS ? s : '';
  }
  if (/^https?:\/\/[^\s"'()<>]+$/i.test(s) && s.length <= 2048) return s;
  return '';
}

function backgroundPayload() {
  const allowed = BACKGROUND_IDS.includes(data.background) || data.background === 'custom';
  if (!allowed || (data.background === 'custom' && !data.customBackground)) {
    return { id: 'mountains', custom: data.customBackground || '' };
  }
  return { id: data.background, custom: data.customBackground || '' };
}

function pushBackgroundUpdate() {
  const payload = backgroundPayload();
  push('background:update', payload);
  for (const t of tabs) {
    if (t.hibernated || !t.view) continue;
    try {
      const u = t.view.webContents.getURL();
      if (localUiPage(u) === 'newtab') t.view.webContents.send('background:update', payload);
    } catch { /* ignore */ }
  }
  if (menuWin && !menuWin.isDestroyed()) menuWin.webContents.send('background:update', payload);
}

function loadData() {
  try {
    const raw = JSON.parse(fs.readFileSync(dataFile(), 'utf8').replace(/^\uFEFF/, ''));
    data = {
      ...data,
      ...raw,
      settings: { ...data.settings, ...(raw.settings || {}) },
      extensions: { ...data.extensions, ...(raw.extensions || {}) }
    };
    if (!Array.isArray(data.bookmarks)) data.bookmarks = [];
    if (!Array.isArray(data.history)) data.history = [];
    if (!Array.isArray(data.passwords)) data.passwords = [];
    if (!data.extensions || typeof data.extensions !== 'object') data.extensions = { disabled: [], cssRules: [] };
    if (!Array.isArray(data.extensions.disabled)) data.extensions.disabled = [];
    if (!Array.isArray(data.extensions.cssRules)) data.extensions.cssRules = [];
    if (!data.extensions.storage || typeof data.extensions.storage !== 'object' || Array.isArray(data.extensions.storage)) {
      data.extensions.storage = {};
    }
    data.extensions.cssRules = data.extensions.cssRules.filter(r => r && typeof r === 'object' && r.id && typeof r.css === 'string');
    for (const r of data.extensions.cssRules) {
      if (!Array.isArray(r.matches)) r.matches = [];
      r.matches = r.matches.map(m => extensions.normalizePattern(m)).filter(Boolean);
    }
    if (!OPTIMIZE_TIMES.includes(Number(data.settings.optimizeAfterMin))) data.settings.optimizeAfterMin = 5;
    if (!OPTIMIZE_COUNTS.includes(Number(data.settings.optimizeMinTabs))) data.settings.optimizeMinTabs = 3;
    if (!MEM_LIMITS.includes(Number(data.settings.memLimitMb))) data.settings.memLimitMb = 500;
    data.settings.optimize = data.settings.optimize !== false;
    data.settings.memGuard = data.settings.memGuard !== false;
    data.settings.bookmarksBar = data.settings.bookmarksBar !== false;
    if (!THEMES.isValid(data.theme)) data.theme = THEMES.DEFAULT_THEME;
    let repaired = false;
    if (!Array.isArray(data.quickLinks) || !data.quickLinks.length) data.quickLinks = DEFAULT_LINKS.slice();
    data.quickLinks = data.quickLinks.filter(l => l && typeof l === 'object' && typeof l.url === 'string');
    for (const link of data.quickLinks) {
      if (typeof link.title !== 'string') link.title = '';
      const fixed = repairMojibake(link.title);
      if (fixed !== link.title) { link.title = fixed; repaired = true; }
    }
    for (const list of [data.bookmarks, data.history]) {
      for (const item of list) {
        if (item && typeof item.title === 'string') {
          const fixed = repairMojibake(item.title);
          if (fixed !== item.title) { item.title = fixed; repaired = true; }
        }
      }
    }
    data.customBackground = sanitizeBackgroundImage(data.customBackground);
    if (![...BACKGROUND_IDS, 'custom'].includes(data.background)) data.background = 'mountains';
    if (data.background === 'custom' && !data.customBackground) data.background = 'mountains';
    if (!Array.isArray(data.downloads)) data.downloads = [];
    data.downloads = data.downloads.filter(d => d && typeof d === 'object' && typeof d.id === 'string');
    for (const d of data.downloads) {
      if (!d.name && d.savePath) d.name = path.basename(d.savePath);
      if (d.state === 'progressing' || d.state === 'paused') { d.state = 'interrupted'; d.paused = false; }
      d.speed = 0;
    }
    if (repaired) saveData();
  } catch { /* first run */ }
  if (!data.onboarding || typeof data.onboarding !== 'object' || Array.isArray(data.onboarding)) {
    data.onboarding = { version: '', done: false, completedAt: 0, provider: '' };
  }
  data.subscription = normalizeSubscription(data.subscription);
  migrateSecrets();
}

function onboardingPending() {
  const o = data.onboarding;
  return !(o && o.done === true && String(o.version || '') === onboardingVersion());
}

function localUiPage(url) {
  const s = String(url || '');
  if (!/^file:\/\//i.test(s)) return '';
  try {
    const pathname = decodeURIComponent(new URL(s).pathname || '');
    const m = /\/ui\/([a-z]+)\.html$/i.exec(pathname);
    return m ? m[1].toLowerCase() : '';
  } catch { return ''; }
}

function isOnboardingTab(tab) {
  return !!tab && (tab.url === ONBOARDING || localUiPage(tab.url) === 'onboarding');
}

function saveData() {
  try {
    fs.mkdirSync(path.dirname(dataFile()), { recursive: true });
    fs.writeFileSync(dataFile(), JSON.stringify(data, null, 2), 'utf8');
  } catch { /* ignore */ }
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    data.session = tabs.map(t => (isInternalUrl(t.url) ? null : t.url)).filter(Boolean);
    saveData();
  }, 700);
}

/* ------------------------------------------------------------------- util */

function push(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function isProbablyUrl(input) {
  const s = input.trim();
  if (!s) return false;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return true;
  if (/^(localhost|[\d.]+)(:\d+)?(\/.*)?$/i.test(s)) return true;
  if (/\s/.test(s)) return false;
  return /^[^\s/]+\.[^\s/]{2,}/.test(s);
}

function toUrl(input) {
  const s = input.trim();
  if (!s) return NEWTAB;
  if (/^(https?|file|klever|chrome|chrome-extension|edge|about|data|blob|view-source|ftp|mailto|tel|sms|magnet):/i.test(s)) return s;
  if (isProbablyUrl(s)) {
    const local = /^(localhost|\[::1\]|(?:\d{1,3}\.){3}\d{1,3})(?::\d+)?(?:\/|$)/i.test(s);
    return (local ? 'http://' : 'https://') + s;
  }
  return (ENGINE_URLS[data.engine] || ENGINE_URLS.google) + encodeURIComponent(s);
}

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; }
}

function originOf(url) {
  try { return new URL(url).origin; } catch { return String(url || ''); }
}

function tabById(id) {
  return tabs.find(t => t.id === id) || null;
}

function activeTab() {
  return tabById(activeId);
}

function isInternalUrl(url) {
  if (url === NEWTAB || url === ONBOARDING || url === PLANS || url === ABOUT || url === SETTINGS || url === EXTENSIONS || url === DOWNLOADS || url === MENU) return true;
  return ['newtab', 'onboarding', 'plans', 'about', 'settings', 'extensions', 'downloads', 'menu'].includes(localUiPage(url));
}

function restoreTarget(url) {
  const page = localUiPage(url);
  if (url === NEWTAB || page === 'newtab') return NEWTAB;
  if (url === ONBOARDING || page === 'onboarding') return ONBOARDING;
  if (url === PLANS || page === 'plans') return PLANS;
  if (url === ABOUT || page === 'about') return ABOUT;
  if (url === SETTINGS || page === 'settings') return SETTINGS;
  if (url === EXTENSIONS || page === 'extensions') return EXTENSIONS;
  if (url === DOWNLOADS || page === 'downloads') return DOWNLOADS;
  if (url === MENU || page === 'menu') return MENU;
  return url;
}

function defaultTitle(url) {
  const page = localUiPage(url);
  if (url === NEWTAB || page === 'newtab') return 'Новая вкладка';
  if (url === ONBOARDING || page === 'onboarding') return 'Настройка Клевера';
  if (url === PLANS || page === 'plans') return 'Клевер Плюс';
  if (url === ABOUT || page === 'about') return 'О браузере';
  if (url === SETTINGS || page === 'settings') return 'Настройки';
  if (url === EXTENSIONS || page === 'extensions') return 'Расширения';
  if (url === DOWNLOADS || page === 'downloads') return 'Загрузки';
  if (url === MENU || page === 'menu') return 'Меню';
  return 'Загрузка…';
}

function isInternalSender(e) {
  try {
    const u = e.senderFrame?.url || e.sender.getURL();
    return u.startsWith('file://') && /\/ui\/[a-z]+\.html/.test(u);
  } catch { return false; }
}

/* ------------------------------------------------------------------- tabs */

function serialise() {
  return {
    tabs: tabs.map(t => ({
      id: t.id,
      title: t.title,
      url: t.url,
      favicon: t.favicon,
      loading: t.loading,
      canGoBack: t.canGoBack,
      canGoForward: t.canGoForward,
      hibernated: !!t.hibernated
    })),
    activeId
  };
}

function broadcast() {
  push('tabs:update', serialise());
}

function layout() {
  if (!win || win.isDestroyed() || win.isMinimized()) return;
  const [w, h] = win.getContentSize();
  const view = activeTab()?.view;
  if (view) {
    view.setBounds({
      x: 0,
      y: chromeHeight,
      width: Math.max(0, w),
      height: Math.max(0, h - chromeHeight)
    });
  }
}

function attach(view) {
  if (!win) return;
  win.contentView.addChildView(view);
  layout();
}

function detach(view) {
  if (!win) return;
  try { win.contentView.removeChildView(view); } catch { /* ignore */ }
}

const FAVICON_ACCENTS = {
  violet: '#a99ef0',
  emerald: '#7fc3a0',
  ocean: '#7eb4d9',
  sunset: '#d99a72',
  rose: '#d39ab8',
  midnight: '#94a9dc',
  gold: '#d6b57a',
  crimson: '#d68d98',
  coral: '#dfa49a',
  tangerine: '#d8ad85',
  honey: '#d5bc7b',
  lime: '#b2d57b',
  forest: '#7fd29f',
  teal: '#7bd5ca',
  cyan: '#7bc5d5',
  sky: '#9bb9df',
  indigo: '#a9a8e3',
  plum: '#c29be0',
  magenta: '#df9bd5',
  sakura: '#e4aabe',
  terracotta: '#d58e7b',
  sand: '#d9b98a',
  graphite: '#9aa7b8',
  mint: '#86d9be'
};

function faviconAccent() {
  return FAVICON_ACCENTS[data.theme] || FAVICON_ACCENTS[THEMES.DEFAULT_THEME];
}

function newtabIcon() {
  const accent = faviconAccent();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#1b1e24"/><g fill="${accent}"><circle cx="12" cy="12" r="5.4"/><circle cx="20" cy="12" r="5.4"/><circle cx="12" cy="20" r="5.4"/><circle cx="20" cy="20" r="5.4"/><rect x="15" y="18" width="2.2" height="10" rx="1.1"/></g></svg>`;
  return 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
}

function svgIcon(markup) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#1b1e24"/>${markup}</svg>`;
  return 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
}

const FAVICONS = {
  globe: svgIcon('<circle cx="16" cy="16" r="8.6" fill="none" stroke="#a3aab5" stroke-width="1.8"/><path d="M7.4 16h17.2M16 7.4c3 2.6 3 14.6 0 17.2M16 7.4c-3 2.6-3 14.6 0 17.2" fill="none" stroke="#a3aab5" stroke-width="1.5"/>'),
  extensions: svgIcon('<path d="M13.2 6.2a1.9 1.9 0 0 1 3.8 0V7.4h2.8a1.3 1.3 0 0 1 1.3 1.3v2.8h-.9a1.9 1.9 0 0 0 0 3.8h.9v4a1.3 1.3 0 0 1-1.3 1.3h-4v-.9a1.9 1.9 0 0 0-3.8 0v.9h-2.8a1.3 1.3 0 0 1-1.3-1.3v-2.8h.9a1.9 1.9 0 0 0 0-3.8h-.9V8.7a1.3 1.3 0 0 1 1.3-1.3h3v-1.2z" fill="none" stroke="#a3aab5" stroke-width="1.6" stroke-linejoin="round"/>'),
  settings: svgIcon('<circle cx="16" cy="16" r="3.2" fill="none" stroke="#a3aab5" stroke-width="1.8"/><path d="M16 7.2v2.6M16 22.2v2.6M7.2 16h2.6M22.2 16h2.6M9.8 9.8l1.8 1.8M20.4 20.4l1.8 1.8M22.2 9.8l-1.8 1.8M11.6 20.4l-1.8 1.8" stroke="#a3aab5" stroke-width="1.8" stroke-linecap="round"/>'),
  about: svgIcon('<circle cx="16" cy="16" r="8.6" fill="none" stroke="#a3aab5" stroke-width="1.8"/><path d="M16 14.4v6.2" stroke="#a3aab5" stroke-width="1.9" stroke-linecap="round"/><circle cx="16" cy="10.8" r="1.2" fill="#a3aab5"/>'),
  downloads: svgIcon('<path d="M16 7.4v10.2M11.4 13.4L16 18l4.6-4.6" fill="none" stroke="#a3aab5" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M8.4 22.8h15.2" stroke="#a3aab5" stroke-width="2" stroke-linecap="round"/>'),
  menu: svgIcon('<path d="M8.4 10.4h15.2M8.4 16h15.2M8.4 21.6h15.2" stroke="#a3aab5" stroke-width="2.2" stroke-linecap="round"/>'),
  plans: svgIcon('<path d="M16 7.4l2.5 5.1 5.6.8-4.1 4 1 5.6-5-2.7-5 2.7 1-5.6-4.1-4 5.6-.8z" fill="none" stroke="#d6b57a" stroke-width="1.7" stroke-linejoin="round"/>')
};

function faviconForUrl(url) {
  const u = String(url || '');
  const page = localUiPage(u);
  if (u === NEWTAB || page === 'newtab') return newtabIcon();
  if (u === ONBOARDING || page === 'onboarding') return newtabIcon();
  if (u === PLANS || page === 'plans') return FAVICONS.plans;
  if (u === ABOUT || page === 'about') return FAVICONS.about;
  if (u === SETTINGS || page === 'settings') return FAVICONS.settings;
  if (u === EXTENSIONS || page === 'extensions') return FAVICONS.extensions;
  if (u === DOWNLOADS || page === 'downloads') return FAVICONS.downloads;
  if (u === MENU || page === 'menu') return FAVICONS.menu;
  return FAVICONS.globe;
}

function loadInto(wc, url, tab) {
  if (url === NEWTAB) wc.loadFile(NEWTAB_FILE).catch(() => {});
  else if (url === ONBOARDING) wc.loadFile(ONBOARDING_FILE).catch(() => {});
  else if (url === PLANS) wc.loadFile(PLANS_FILE).catch(() => {});
  else if (url === ABOUT) wc.loadFile(ABOUT_FILE).catch(() => {});
  else if (url === SETTINGS) wc.loadFile(SETTINGS_FILE).catch(() => {});
  else if (url === EXTENSIONS) {
    const query = {};
    if (tab && tab.site) query.site = tab.site;
    if (tab && tab.tabName) query.tab = tab.tabName;
    const opts = Object.keys(query).length ? { query } : undefined;
    wc.loadFile(EXTENSIONS_FILE, opts).catch(() => {});
  }
  else if (url === DOWNLOADS) wc.loadFile(DOWNLOADS_FILE).catch(() => {});
  else if (url === MENU) wc.loadFile(MENU_FILE).catch(() => {});
  else wc.loadURL(url).catch(() => {});
}

/**
 * Creates a live WebContentsView for a tab and wires all page events.
 * The tab object survives when its view is destroyed (hibernation).
 */
function makeView(tab, target) {
  const view = new WebContentsView({
    webPreferences: {
      preload: path.join(ROOT, 'preload-tab.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: true,
      backgroundThrottling: true,
      v8CacheOptions: 'none'
    }
  });
  view.setBackgroundColor('#0a0f0d');
  tab.view = view;
  const wc = view.webContents;
  const alive = () => !tab.hibernated && tab.view === view;

  // Не даём восстановленным страницам сразу воспроизводить звук при старте.
  // После первого клика пользователя звук снова разрешается.
  if (tab.startupMuted) {
    try { wc.setAudioMuted(true); } catch { /* ignore */ }
    wc.on('input-event', (_event, input) => {
      if (!tab.startupMuted || !input || input.type !== 'mouseDown') return;
      tab.startupMuted = false;
      try { wc.setAudioMuted(false); } catch { /* ignore */ }
    });
  }

  wc.setWindowOpenHandler(({ url: targetUrl }) => {
    if (targetUrl && targetUrl !== 'about:blank') createTab(targetUrl, true);
    return { action: 'deny' };
  });

  wc.on('page-title-updated', (_e, title) => {
    if (!alive()) return;
    tab.title = title || 'Без названия';
    broadcast();
    recordHistory(tab.url, tab.title);
    scheduleSave();
  });

  wc.on('page-favicon-updated', (_e, icons) => {
    if (!alive()) return;
    const icon = (icons || []).find(u => /^https?:\/\//i.test(u) || /^data:image\//i.test(u));
    if (!icon || icon === tab.favicon) return;
    tab.favicon = icon;
    broadcast();
  });

  wc.on('did-start-loading', () => {
    if (!alive()) return;
    tab.loading = true;
    broadcast();
  });

  wc.on('did-stop-loading', () => {
    if (!alive()) return;
    tab.loading = false;
    syncState(tab);
    broadcast();
    recordHistory(tab.url, tab.title);
    scheduleSave();
  });

  wc.on('did-navigate', (_e, navUrl) => {
    if (!alive()) return;
    tab.url = navUrl;
    if (/^https?:\/\//i.test(navUrl)) {
      if (!tab.favicon || !/^(https?:\/\/|data:image\/)/i.test(tab.favicon)) tab.favicon = FAVICONS.globe;
    } else {
      tab.favicon = faviconForUrl(navUrl);
    }
    syncState(tab);
    broadcast();
    scheduleSave();
  });

  wc.on('did-navigate-in-page', (_e, navUrl, isMainFrame) => {
    if (!alive() || !isMainFrame) return;
    tab.url = navUrl;
    syncState(tab);
    broadcast();
    scheduleSave();
  });

  wc.on('did-fail-load', (_e, code, desc, failedUrl, isMainFrame) => {
    if (!alive() || !isMainFrame || code === -3) return;
    tab.loading = false;
    tab.title = 'Не удалось открыть страницу';
    tab.favicon = FAVICONS.globe;
    broadcast();
  });

  wc.on('render-process-gone', () => {
    if (!alive()) return;
    tab.loading = false;
    tab.title = 'Страница упала';
    broadcast();
  });

  wc.on('destroyed', () => { cancelPermissionsForWebContents(wc.id); });

  wc.on('context-menu', (_e, params) => { if (alive()) buildContextMenu(tab, params); });

  wc.on('before-input-event', (event, input) => handleShortcut(event, input));

  // ── расширения: при переходе сбрасываем вставленные стили,
  //    при готовности документа применяем CSS-правила и content scripts
  wc.on('did-start-navigation', (_e, navUrl, isInPlace, isMainFrame) => {
    if (!alive() || !isMainFrame || isInPlace) return;
    cancelPermissionsForWebContents(wc.id);
    tab.cssKeys = [];
    tab.cssGen = (tab.cssGen || 0) + 1;
    if (/^https?:\/\//i.test(navUrl || '')) {
      if (originOf(navUrl) !== originOf(tab.url) && tab.favicon !== FAVICONS.globe) {
        tab.favicon = FAVICONS.globe;
        broadcast();
      }
    } else if (navUrl && tab.favicon !== faviconForUrl(navUrl)) {
      tab.favicon = faviconForUrl(navUrl);
      broadcast();
    }
  });

  wc.on('dom-ready', () => {
    if (!alive()) return;
    if (tab.startupMuted) {
      // YouTube и другие видеосайты не должны продолжать ролик из прошлой
      // сессии при запуске браузера. Звук дополнительно заглушён выше.
      wc.executeJavaScript(`(() => {
        try {
          document.querySelectorAll('video, audio').forEach(media => {
            try { media.pause(); } catch {}
            try { media.muted = true; } catch {}
          });
        } catch {}
      })()`, true).catch(() => {});
    }
    injectStoreCss(wc).catch(() => {});
    injectForTab(tab).catch(() => {});
  });

  loadInto(wc, target, tab);
}

function syncState(tab) {
  const wc = tab.view?.webContents;
  if (!wc || wc.isDestroyed()) return;
  tab.canGoBack = wc.navigationHistory.canGoBack();
  tab.canGoForward = wc.navigationHistory.canGoForward();
}

function createTab(url = NEWTAB, activate = true, opts = {}) {
  const id = tabSeq++;
  const tab = {
    id,
    view: null,
    url,
    site: opts && opts.site ? String(opts.site) : '',
    tabName: opts && opts.tabName ? String(opts.tabName) : '',
    cssKeys: [],
    cssGen: 0,
    title: defaultTitle(url),
    favicon: faviconForUrl(url),
    loading: !!url && !isInternalUrl(url),
    canGoBack: false,
    canGoForward: false,
    hibernated: false,
    lastActiveAt: Date.now(),
    createdAt: Date.now()
  };
  // Флаг выставляется только при восстановлении сессии в createWindow.
  tab.startupMuted = !!opts.startupMuted;
  tabs.push(tab);
  makeView(tab, restoreTarget(url));

  if (activate) activateTab(id);
  else broadcast();

  return tab;
}

/* ---------------------------------------------------------- hibernation */

function hibernateTab(tab) {
  if (!tab || tab.hibernated || tab.id === activeId || !tab.view) return false;
  const view = tab.view;
  tab.hibernated = true;
  tab.loading = false;
  tab.canGoBack = false;
  tab.canGoForward = false;
  tab.view = null;
  tab.cssKeys = [];
  tab.cssGen = (tab.cssGen || 0) + 1;
  detach(view);
  try { view.webContents.close(); } catch { /* ignore */ }
  return true;
}

function wakeTab(tab) {
  if (!tab || !tab.hibernated) return;
  tab.hibernated = false;
  tab.loading = true;
  tab.lastActiveAt = Date.now();
  makeView(tab, restoreTarget(tab.url));
}

/**
 * Режим оптимизации: если открыто больше N вкладок, вкладки, которые
 * бездействуют дольше заданного времени, выгружаются из памяти,
 * но остаются на панели вкладок. Дополнительно контроль памяти
 * усыпляет самые старые фоновые вкладки, если расход выше лимита.
 */
function runOptimization() {
  const s = data.settings;
  let slept = 0;
  if (s.optimize && tabs.length > (Number(s.optimizeMinTabs) || 3)) {
    const timeout = (Number(s.optimizeAfterMin) || 5) * 60000;
    const now = Date.now();
    for (const t of tabs) {
      if (t.id === activeId || t.hibernated || !t.view) continue;
      if (now - (t.lastActiveAt || t.createdAt || now) >= timeout) {
        if (hibernateTab(t)) slept++;
      }
    }
  }
  if (slept) {
    sleptTotal += slept;
    broadcast();
    pushInternalState();
  }
  if (s.memGuard !== false) {
    enforceMemoryBudget().then((extra) => {
      if (extra) {
        broadcast();
        pushInternalState();
      }
    }).catch(() => {});
  }
  return slept;
}

/* ------------------------------------------------------ контроль памяти */

let memGuardBusy = false;
let memCache = { at: 0, usedMb: 0 };

function memoryUsageMb() {
  try {
    let kb = 0;
    for (const m of app.getAppMetrics()) {
      const mem = m && m.memory;
      // privateBytes — собственная память процесса без общей (шаренной) памяти Chromium
      kb += Number(mem && (mem.privateBytes || mem.workingSetSize)) || 0;
    }
    return Math.round(kb / 1024);
  } catch { return 0; }
}

function currentMemoryMb() {
  const now = Date.now();
  if (now - memCache.at < 800) return memCache.usedMb;
  const usedMb = memoryUsageMb();
  memCache = { at: now, usedMb };
  return usedMb;
}

function hibernateOldestCandidate() {
  let oldest = null;
  let oldestTs = 0;
  for (const t of tabs) {
    if (t.id === activeId || t.hibernated || !t.view) continue;
    const ts = t.lastActiveAt || t.createdAt || 0;
    if (!oldest || ts < oldestTs) { oldest = t; oldestTs = ts; }
  }
  return oldest && hibernateTab(oldest) ? oldest : null;
}

function hibernateAllBackground() {
  let slept = 0;
  for (const t of tabs) {
    if (t.id === activeId || t.hibernated || !t.view) continue;
    if (hibernateTab(t)) slept++;
  }
  if (slept) {
    sleptTotal += slept;
    broadcast();
    pushInternalState();
  }
  return slept;
}

/**
 * Если суммарная память процессов Клевера выше лимита, усыпляет самые
 * старые фоновые вкладки, пока расход не вернётся в бюджет.
 * Активная вкладка не трогается.
 */
async function enforceMemoryBudget() {
  if (data.settings.memGuard === false || memGuardBusy) return 0;
  const limit = Number(data.settings.memLimitMb) || 500;
  let used = memoryUsageMb();
  if (!used || used <= limit) return 0;
  memGuardBusy = true;
  let slept = 0;
  try {
    for (let step = 0; step < 24 && used > limit; step++) {
      if (!hibernateOldestCandidate()) break;
      slept++;
      await new Promise(r => setTimeout(r, 300));
      used = memoryUsageMb();
    }
  } finally {
    memGuardBusy = false;
    memCache = { at: Date.now(), usedMb: memoryUsageMb() };
  }
  if (slept) sleptTotal += slept;
  return slept;
}

function activateTab(id) {
  const tab = tabById(id);
  if (!tab) return;
  const prev = activeTab();
  if (prev && prev.id !== id) {
    prev.lastActiveAt = Date.now();
    if (prev.view) detach(prev.view);
  }
  activeId = id;
  if (tab.hibernated) wakeTab(tab);
  tab.lastActiveAt = Date.now();
  if (tab.view) {
    attach(tab.view);
    tab.view.webContents.focus();
  }
  broadcast();
  scheduleSave();
}

function closeTab(id) {
  const idx = tabs.findIndex(t => t.id === id);
  if (idx === -1) return;
  const tab = tabs[idx];
  if (onboardingPending() && isOnboardingTab(tab)) {
    push('toast', { text: 'Завершите настройку Клевера или нажмите «Пропустить».' });
    return;
  }
  const wasActive = activeId === id;
  tabs.splice(idx, 1);
  if (tab.view) {
    detach(tab.view);
    try { tab.view.webContents.close(); } catch { /* ignore */ }
  }

  if (wasActive) {
    const next = tabs[Math.min(idx, tabs.length - 1)];
    if (next) activateTab(next.id);
    else { activeId = null; broadcast(); }
  } else {
    broadcast();
  }

  if (!tabs.length && !quitting) {
    // keep a window with a fresh new tab instead of dying silently
    createTab(NEWTAB, true);
  }
  scheduleSave();
  pushInternalState();
}

function navigate(tab, input) {
  if (!tab || !tab.view) return;
  const wc = tab.view.webContents;
  loadInto(wc, toUrl(input), tab);
  wc.focus();
}

/* ------------------------------------------------------- history helpers */

function recordHistory(url, title) {
  if (!/^https?:\/\//i.test(url || '')) return;
  const finalTitle = (title || '').trim() || hostOf(url);
  const now = Date.now();
  const i = data.history.findIndex(h => h.url === url);
  if (i === 0) {
    data.history[0].title = finalTitle;
    data.history[0].visitedAt = now;
    return;
  }
  if (i > 0) data.history.splice(i, 1);
  data.history.unshift({ url, title: finalTitle, visitedAt: now });
  if (data.history.length > 5000) data.history.length = 5000;
  scheduleSave();
}

function openDownloadsTab() {
  const existing = tabs.find(t => t.url === DOWNLOADS || localUiPage(t.url) === 'downloads');
  if (existing) activateTab(existing.id);
  else createTab(DOWNLOADS, true);
}

function setTheme(id) {
  const next = THEMES.isValid(id) ? id : THEMES.DEFAULT_THEME;
  data.theme = next;
  saveData();
  push('theme:update', next);
  for (const t of tabs) {
    if (t.hibernated || !t.view) continue;
    const wc = t.view.webContents;
    if (wc.isDestroyed()) continue;
    let u = '';
    try { u = wc.getURL(); } catch { /* ignore */ }
    if (/^file:\/\//.test(u) && /\/ui\/[a-z]+\.html/.test(u)) wc.send('theme:update', next);
  }
  let iconChanged = false;
  for (const t of tabs) {
    if (!localUiPage(t.url)) continue;
    const icon = faviconForUrl(t.url);
    if (icon && icon !== t.favicon) { t.favicon = icon; iconChanged = true; }
  }
  if (iconChanged) broadcast();
  if (suggestWin && !suggestWin.isDestroyed()) suggestWin.webContents.send('theme:update', next);
  if (dlWin && !dlWin.isDestroyed()) dlWin.webContents.send('theme:update', next);
  if (extWin && !extWin.isDestroyed()) extWin.webContents.send('theme:update', next);
}

function setBackground(id) {
  const allowed = [...BACKGROUND_IDS, 'custom'];
  let next = allowed.includes(String(id)) ? String(id) : 'mountains';
  if (next === 'custom' && !data.customBackground) next = 'mountains';
  data.background = next;
  saveData();
  pushBackgroundUpdate();
  pushInternalState();
}

function setCustomBackground(value) {
  const clean = sanitizeBackgroundImage(value);
  const had = !!data.customBackground;
  data.customBackground = clean;
  if (!clean && data.background === 'custom') data.background = 'mountains';
  else if (clean) data.background = 'custom';
  saveData();
  pushBackgroundUpdate();
  pushInternalState();
  return clean || (!had ? '' : '');
}

/* -------------------------------------------------------------- shortcuts */

function handleShortcut(event, input) {
  if (input.type !== 'keyDown') return;
  const ctrl = input.control || input.meta;
  const key = String(input.key || '').toLowerCase();
  const tab = activeTab();
  const wc = () => tab?.view?.webContents;

  const stop = () => event.preventDefault();

  if (ctrl && !input.shift && key === 't') { stop(); createTab(NEWTAB, true); return; }
  if (ctrl && key === 'w') { stop(); if (activeId) closeTab(activeId); return; }
  if (ctrl && input.shift && key === 't') { stop(); return; }
  if (ctrl && key === 'l') {
    stop();
    win?.webContents.focus();
    push('ui:focus-omnibox');
    return;
  }
  if (ctrl && !input.shift && key === 'j') { stop(); openDownloadsTab(); return; }
  if (ctrl && input.shift && key === 'r') { stop(); wc()?.reloadIgnoringCache(); return; }
  if (ctrl && key === 'r') { stop(); wc()?.reload(); return; }
  if (key === 'f5') { stop(); wc()?.reload(); return; }
  if (key === 'f12' || (ctrl && input.shift && key === 'i')) {
    stop();
    if (isDeveloperProfile()) wc()?.toggleDevTools();
    return;
  }
  if (key === 'escape') { wc()?.stop(); return; }
  if (ctrl && key === 'tab') { stop(); cycleTab(input.shift ? -1 : 1); return; }
  if (ctrl && /^[1-9]$/.test(key)) {
    stop();
    const n = Number(key);
    const target = n === 9 ? tabs[tabs.length - 1] : tabs[n - 1];
    if (target) activateTab(target.id);
    return;
  }
  if (ctrl && (key === '+' || key === '=')) { stop(); zoomBy(0.5); return; }
  if (ctrl && key === '-') { stop(); zoomBy(-0.5); return; }
  if (ctrl && key === '0') { stop(); wc()?.setZoomLevel(0); return; }
  if (input.alt && key === 'arrowleft') { stop(); goBack(); return; }
  if (input.alt && key === 'arrowright') { stop(); goForward(); return; }
}

function cycleTab(delta) {
  if (tabs.length < 2) return;
  const i = tabs.findIndex(t => t.id === activeId);
  const next = (i + delta + tabs.length) % tabs.length;
  activateTab(tabs[next].id);
}

function zoomBy(delta) {
  const wc = activeTab()?.view?.webContents;
  if (!wc) return;
  const level = Math.min(4, Math.max(-3, wc.getZoomLevel() + delta));
  wc.setZoomLevel(level);
  push('toast', { text: `Масштаб: ${Math.round((1.2 ** level) * 100)}%` });
}

function goBack() {
  const wc = activeTab()?.view?.webContents;
  if (wc && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
}

function goForward() {
  const wc = activeTab()?.view?.webContents;
  if (wc && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
}

/* ------------------------------------------------------------ context menu */

function buildContextMenu(tab, params) {
  const items = [];
  const wc = tab.view.webContents;

  if (params.linkURL) {
    items.push(
      { label: 'Открыть в новой вкладке', click: () => createTab(params.linkURL, true) },
      { label: 'Открыть в новом окне', click: () => shell.openExternal(params.linkURL) },
      { label: 'Копировать ссылку', click: () => clipboard.writeText(params.linkURL) },
      { type: 'separator' }
    );
  }
  if (params.isEditable) {
    items.push(
      { role: 'undo', label: 'Отменить' },
      { role: 'redo', label: 'Повторить' },
      { type: 'separator' },
      { role: 'cut', label: 'Вырезать' },
      { role: 'copy', label: 'Копировать' },
      { role: 'paste', label: 'Вставить' },
      { role: 'selectAll', label: 'Выделить всё' },
      { type: 'separator' }
    );
  } else if (params.selectionText) {
    items.push(
      { role: 'copy', label: 'Копировать' },
      { label: 'Поиск в интернете', click: () => navigate(tab, params.selectionText) },
      { type: 'separator' }
    );
  }
  if (params.mediaType === 'image' && params.srcURL) {
    items.push({ label: 'Сохранить изображение', click: () => wc.downloadURL(params.srcURL) }, { type: 'separator' });
  }

  items.push(
    { label: 'Назад', enabled: wc.navigationHistory.canGoBack(), click: () => goBack() },
    { label: 'Вперёд', enabled: wc.navigationHistory.canGoForward(), click: () => goForward() },
    { label: 'Обновить', click: () => wc.reload() },
    { type: 'separator' },
    { label: 'Исходный код страницы', click: () => createTab('view-source:' + wc.getURL(), true) },
    ...(isDeveloperProfile() ? [{ label: 'Просмотр', click: () => wc.toggleDevTools() }] : [])
  );

  Menu.buildFromTemplate(items).popup({ window: win });
}

/* ------------------------------------------------------------------ window */

function createWindow() {
  const saved = data.bounds;
  const bounds = saved && screen.getAllDisplays().some(d => {
    const a = d.workArea;
    return saved.x < a.x + a.width && saved.x + 400 > a.x && saved.y < a.y + a.height && saved.y + 200 > a.y;
  }) ? saved : { width: 1280, height: 820 };

  win = new BrowserWindow({
    ...bounds,
    minWidth: 720,
    minHeight: 480,
    frame: false,
    show: false,
    backgroundColor: '#0a0f0d',
    title: 'Клевер',
    icon: path.join(ROOT, 'icon.png'),
    webPreferences: {
      preload: path.join(ROOT, 'preload-ui.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  win.loadFile(path.join(ROOT, 'ui', 'index.html'));
  win.once('ready-to-show', () => {
    win.show();
    if (data.maximized) win.maximize();
  });

  win.webContents.on('before-input-event', (event, input) => handleShortcut(event, input));

  win.on('resize', () => { layout(); hideSuggestWin(); positionPermissionWindow(); });
  win.on('restore', () => { layout(); positionPermissionWindow(); });
  win.on('move', () => { hideSuggestWin(); positionPermissionWindow(); });
  win.on('minimize', () => { hibernateAllBackground(); });
  win.on('maximize', () => { data.maximized = true; push('win:state', { maximized: true }); scheduleSave(); });
  win.on('unmaximize', () => { data.maximized = false; push('win:state', { maximized: false }); scheduleSave(); });
  win.on('close', () => {
    cancelAllPermissions();
    closePermissionWindow();
    closeExtWin();
    closeExtPageWin();
    if (!win.isMinimized() && !win.isMaximized()) data.bounds = win.getBounds();
    data.maximized = win.isMaximized();
    data.session = tabs.map(t => (isInternalUrl(t.url) ? null : t.url)).filter(Boolean);
    saveData();
  });
  win.on('closed', () => { win = null; });

  const needsOnboarding = onboardingPending();
  if (needsOnboarding) createTab(ONBOARDING, false, { startupMuted: true });
  const restore = data.session.length ? data.session : (needsOnboarding ? [] : [NEWTAB]);
  for (const url of restore) createTab(url, false, { startupMuted: true });
  activateTab(tabs[0].id);

  setupDownloads();

  clearInterval(optimizeTimer);
  optimizeTimer = setInterval(runOptimization, OPTIMIZE_TICK_MS);
  // лёгкая проверка сразу после запуска (на случай восстановленных вкладок)
  setTimeout(runOptimization, 3000);
}

function isInternalKleverPage(wc) {
  try {
    const u = wc && wc.getURL ? wc.getURL() : '';
    return u.startsWith('file://') && /\/ui\/[a-z]+\.html/.test(u);
  } catch { return false; }
}

function permissionOrigin(raw) {
  try {
    const u = new URL(String(raw || ''));
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.origin;
  } catch { /* ignore */ }
  return '';
}

function permissionHost(origin) {
  try { return new URL(origin).hostname.replace(/^www\./i, ''); } catch { return String(origin || ''); }
}

function permissionRecord(origin, create) {
  const key = String(origin || '');
  if (!key) return null;
  let rec = permGrants.get(key);
  if (!rec && create) {
    rec = {};
    permGrants.set(key, rec);
  }
  return rec || null;
}

function hasMediaGrant(origin, audio, video) {
  const rec = permissionRecord(origin, false);
  if (!rec) return false;
  if (audio && !rec.audio) return false;
  if (video && !rec.video) return false;
  return !!(audio || video);
}

function isMediaDenied(origin, audio, video) {
  const rec = permissionRecord(origin, false);
  if (!rec) return false;
  if (audio && rec.audioDenied) return true;
  if (video && rec.videoDenied) return true;
  return false;
}

function permissionDeviceList(raw) {
  const out = { audio: [], video: [] };
  const seen = { audio: new Set(), video: new Set() };
  for (const d of (Array.isArray(raw) ? raw : [])) {
    if (!d || typeof d !== 'object') continue;
    const kind = d.kind === 'audioinput' ? 'audio' : d.kind === 'videoinput' ? 'video' : '';
    if (!kind) continue;
    const id = String(d.deviceId || '').trim();
    if (!id || id === 'default' || id === 'communications' || seen[kind].has(id)) continue;
    seen[kind].add(id);
    const label = String(d.label || '').trim() || (kind === 'audio' ? `Микрофон ${out[kind].length + 1}` : `Камера ${out[kind].length + 1}`);
    out[kind].push({ deviceId: id, label });
  }
  return out;
}

async function probeMediaDevices(wc, origin) {
  if (!wc || wc.isDestroyed()) return { audio: [], video: [] };
  permProbe = { wcId: wc.id, origin, until: Date.now() + 2500 };
  try {
    const raw = await wc.executeJavaScript(`(async () => {
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return [];
        const list = await navigator.mediaDevices.enumerateDevices();
        return list.map(d => ({ kind: d.kind, deviceId: d.deviceId, label: d.label, groupId: d.groupId }));
      } catch (e) { return []; }
    })()`, true);
    return permissionDeviceList(raw);
  } catch {
    return { audio: [], video: [] };
  } finally {
    if (permProbe && permProbe.wcId === wc.id) permProbe = null;
  }
}

function permissionWindowSize(req) {
  if (req && req.kind === 'media') {
    const blocks = (req.wantsAudio ? 1 : 0) + (req.wantsVideo ? 1 : 0);
    return { width: 456, height: 268 + blocks * 78 };
  }
  return { width: 456, height: 292 };
}

function permissionPayloadFor(req) {
  return {
    id: req.id,
    kind: req.kind,
    origin: req.origin,
    host: permissionHost(req.origin),
    wantsAudio: !!req.wantsAudio,
    wantsVideo: !!req.wantsVideo,
    devices: req.devices || { audio: [], video: [] },
    audioDeviceId: req.audioDeviceId || '',
    videoDeviceId: req.videoDeviceId || ''
  };
}

function positionPermissionWindow() {
  if (!permWin || permWin.isDestroyed() || !win || win.isDestroyed() || !permCurrent) return;
  const b = win.getContentBounds();
  const size = permissionWindowSize(permCurrent);
  let x = b.x + b.width - size.width - 14;
  let y = b.y + Math.max(chromeHeight, 40) + 8;
  try {
    const area = screen.getDisplayNearestPoint({ x, y }).workArea;
    x = Math.max(area.x + 8, Math.min(x, area.x + area.width - size.width - 8));
    y = Math.max(area.y + 8, Math.min(y, area.y + area.height - size.height - 8));
  } catch { /* ignore */ }
  permWin.setBounds({ x: Math.round(x), y: Math.round(y), width: size.width, height: size.height });
}

function scheduleNextPermission(delay) {
  if (permNextTimer) clearTimeout(permNextTimer);
  permNextTimer = setTimeout(() => {
    permNextTimer = null;
    showNextPermission();
  }, Math.max(0, Number(delay) || 0));
}

function closePermissionWindow() {
  const w = permWin;
  permWin = null;
  permPayload = null;
  if (w && !w.isDestroyed()) {
    try { w.destroy(); } catch { try { w.close(); } catch { /* ignore */ } }
  }
}

function finishPermission(req, result, fromWindow) {
  if (!req || req.settled) return;
  req.settled = true;
  if (permCurrent === req) permCurrent = null;
  try { req.resolve(result || { allowed: false }); } catch { /* ignore */ }
  if (!fromWindow) closePermissionWindow();
  scheduleNextPermission(fromWindow ? 160 : 130);
}

function cancelPermissionsForWebContents(wcId) {
  const denied = { allowed: false, cancelled: true };
  const cur = permCurrent;
  if (cur && cur.wcId === wcId) finishPermission(cur, denied, false);
  if (permQueue.length) {
    permQueue = permQueue.filter((q) => {
      if (q.wcId !== wcId) return true;
      q.settled = true;
      try { q.resolve(denied); } catch { /* ignore */ }
      return false;
    });
  }
}

function cancelAllPermissions() {
  const denied = { allowed: false, cancelled: true };
  const cur = permCurrent;
  if (cur) finishPermission(cur, denied, false);
  const rest = permQueue.splice(0, permQueue.length);
  for (const q of rest) {
    if (!q || q.settled) continue;
    q.settled = true;
    try { q.resolve(denied); } catch { /* ignore */ }
  }
  if (permNextTimer) { clearTimeout(permNextTimer); permNextTimer = null; }
}

function requestPermission(req) {
  return new Promise((resolve) => {
    const item = { ...req, id: 'perm_' + (++permSeq), settled: false, resolve };
    permQueue.push(item);
    showNextPermission();
  });
}

function showNextPermission() {
  if (permCurrent || permWin) return;
  if (!permQueue.length) return;
  const req = permQueue.shift();
  if (!req || req.settled) { scheduleNextPermission(0); return; }
  if ((req.wc && req.wc.isDestroyed && req.wc.isDestroyed()) || !win || win.isDestroyed()) {
    req.settled = true;
    try { req.resolve({ allowed: false, cancelled: true }); } catch { /* ignore */ }
    scheduleNextPermission(0);
    return;
  }
  permCurrent = req;
  permPayload = permissionPayloadFor(req);
  const size = permissionWindowSize(req);
  const w = new BrowserWindow({
    width: size.width,
    height: size.height,
    parent: win,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    show: false,
    hasShadow: false,
    backgroundColor: '#00000000',
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    webPreferences: {
      preload: path.join(ROOT, 'preload-perm.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  permWin = w;
  positionPermissionWindow();
  w.loadFile(PERMISSION_FILE).catch(() => {});
  w.once('ready-to-show', () => {
    if (!permWin || permWin !== w || w.isDestroyed()) return;
    positionPermissionWindow();
    try { w.showInactive(); } catch { try { w.show(); } catch { /* ignore */ } }
  });
  w.on('closed', () => {
    if (permWin !== w) return;
    permWin = null;
    permPayload = null;
    const cur = permCurrent;
    if (cur && cur.id === req.id && !cur.settled) finishPermission(cur, { allowed: false, cancelled: true }, true);
    else scheduleNextPermission(80);
  });
}

ipcMain.handle('perm:state', (e) => {
  if (!permWin || permWin.isDestroyed() || e.sender !== permWin.webContents) return null;
  return permPayload;
});

ipcMain.handle('perm:decide', (e, raw) => {
  if (!permWin || permWin.isDestroyed() || e.sender !== permWin.webContents) return { ok: false };
  const req = permCurrent;
  if (!req || req.settled) return { ok: false };
  const data = raw && typeof raw === 'object' ? raw : {};
  const allowed = !!data.allow;
  const result = { allowed, audioDeviceId: '', videoDeviceId: '' };
  if (allowed) {
    const rec = permissionRecord(req.origin, true);
    if (req.kind === 'media') {
      if (req.wantsAudio) {
        const id = typeof data.audioDeviceId === 'string' ? data.audioDeviceId : '';
        const valid = req.devices && Array.isArray(req.devices.audio) && req.devices.audio.some(d => d.deviceId === id) ? id : '';
        rec.audio = { deviceId: valid };
        result.audioDeviceId = valid;
      }
      if (req.wantsVideo) {
        const id = typeof data.videoDeviceId === 'string' ? data.videoDeviceId : '';
        const valid = req.devices && Array.isArray(req.devices.video) && req.devices.video.some(d => d.deviceId === id) ? id : '';
        rec.video = { deviceId: valid };
        result.videoDeviceId = valid;
      }
    } else if (req.kind === 'notifications') {
      rec.notifications = true;
    } else if (req.kind === 'fullscreen') {
      rec.fullscreen = true;
    }
  } else {
    const rec = permissionRecord(req.origin, true);
    if (req.kind === 'media') {
      if (req.wantsAudio) rec.audioDenied = true;
      if (req.wantsVideo) rec.videoDenied = true;
    } else if (req.kind === 'notifications') {
      rec.notificationsDenied = true;
    } else if (req.kind === 'fullscreen') {
      rec.fullscreenDenied = true;
    }
  }
  finishPermission(req, result, false);
  return { ok: true };
});

ipcMain.handle('permission:query-state', (e, rawKind) => {
  const wc = e.sender;
  if (!wc || wc.isDestroyed()) return 'prompt';
  const isTab = tabs.some(t => t.view && !t.hibernated && t.view.webContents === wc);
  let frameUrl = '';
  try { frameUrl = (e.senderFrame && e.senderFrame.url) || wc.getURL(); } catch { frameUrl = ''; }
  const origin = permissionOrigin(frameUrl);
  if (!isTab || !origin) return 'prompt';
  const rec = permissionRecord(origin, false);
  const kind = String(rawKind || '');
  if (kind === 'microphone') return rec && rec.audio ? 'granted' : rec && rec.audioDenied ? 'denied' : 'prompt';
  if (kind === 'camera') return rec && rec.video ? 'granted' : rec && rec.videoDenied ? 'denied' : 'prompt';
  if (kind === 'notifications') return rec && rec.notifications ? 'granted' : rec && rec.notificationsDenied ? 'denied' : 'prompt';
  if (kind === 'fullscreen') return rec && rec.fullscreen ? 'granted' : rec && rec.fullscreenDenied ? 'denied' : 'prompt';
  return 'prompt';
});

ipcMain.handle('permission:media-request', async (e, info) => {
  const wc = e.sender;
  if (!wc || wc.isDestroyed()) return { allowed: false };
  const isTab = tabs.some(t => t.view && !t.hibernated && t.view.webContents === wc);
  let frameUrl = '';
  try { frameUrl = (e.senderFrame && e.senderFrame.url) || wc.getURL(); } catch { frameUrl = ''; }
  const origin = permissionOrigin(frameUrl);
  if (!isTab || !origin) return { allowed: false };
  const wantsAudio = !!(info && info.audio);
  const wantsVideo = !!(info && info.video);
  if (!wantsAudio && !wantsVideo) return { allowed: true };
  const rec = permissionRecord(origin, false);
  if (hasMediaGrant(origin, wantsAudio, wantsVideo)) {
    return {
      allowed: true,
      audioDeviceId: rec && rec.audio ? rec.audio.deviceId : '',
      videoDeviceId: rec && rec.video ? rec.video.deviceId : ''
    };
  }
  if (isMediaDenied(origin, wantsAudio, wantsVideo)) return { allowed: false, denied: true };
  const devices = await probeMediaDevices(wc, origin);
  const result = await requestPermission({
    kind: 'media',
    wc,
    wcId: wc.id,
    origin,
    wantsAudio,
    wantsVideo,
    devices,
    audioDeviceId: rec && rec.audio ? rec.audio.deviceId : '',
    videoDeviceId: rec && rec.video ? rec.video.deviceId : ''
  });
  if (!result || !result.allowed) return { allowed: false };
  return { allowed: true, audioDeviceId: result.audioDeviceId || '', videoDeviceId: result.videoDeviceId || '' };
});

function setupMediaPermissions() {
  const ses = session.defaultSession;

  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    try {
      const reqUrl = (details && details.requestingUrl) || (wc && !wc.isDestroyed() ? wc.getURL() : '');
      const origin = permissionOrigin(reqUrl);
      if (permission === 'media') {
        const types = (details && details.mediaTypes) || [];
        const wantsAudio = types.length === 0 || types.includes('audio');
        const wantsVideo = types.includes('video');
        if (isInternalKleverPage(wc)) {
          callback(wantsAudio && !wantsVideo);
          return;
        }
        if (!origin) { callback(false); return; }
        if (hasMediaGrant(origin, wantsAudio, wantsVideo)) {
          callback(true);
          return;
        }
        if (isMediaDenied(origin, wantsAudio, wantsVideo)) {
          callback(false);
          return;
        }
        const rec = permissionRecord(origin, false);
        (async () => {
          const devices = await probeMediaDevices(wc, origin);
          const res = await requestPermission({
            kind: 'media',
            wc,
            wcId: wc ? wc.id : -1,
            origin,
            wantsAudio,
            wantsVideo,
            devices,
            audioDeviceId: rec && rec.audio ? rec.audio.deviceId : '',
            videoDeviceId: rec && rec.video ? rec.video.deviceId : ''
          });
          try { callback(!!(res && res.allowed)); } catch { /* ignore */ }
        })().catch(() => { try { callback(false); } catch { /* ignore */ } });
        return;
      }
      if (permission === 'notifications' || permission === 'fullscreen') {
        if (!origin || isInternalKleverPage(wc)) { callback(true); return; }
        const rec = permissionRecord(origin, false);
        if (rec && rec[permission]) { callback(true); return; }
        if (rec && rec[permission + 'Denied']) { callback(false); return; }
        requestPermission({
          kind: permission,
          wc,
          wcId: wc ? wc.id : -1,
          origin
        }).then((res) => { try { callback(!!(res && res.allowed)); } catch { /* ignore */ } })
          .catch(() => { try { callback(false); } catch { /* ignore */ } });
        return;
      }
      callback(true);
    } catch {
      try { callback(false); } catch { /* ignore */ }
    }
  });

  ses.setPermissionCheckHandler((wc, permission, requestingOrigin, details) => {
    if (isInternalKleverPage(wc)) return true;
    if (permission === 'media' && wc && permProbe && permProbe.wcId === wc.id && Date.now() < permProbe.until) {
      const probeOrigin = permissionOrigin(requestingOrigin || (details && details.requestingUrl) || '');
      if (!permProbe.origin || !probeOrigin || probeOrigin === permProbe.origin) return true;
    }
    if (permission === 'media') {
      const origin = permissionOrigin(requestingOrigin || (details && details.requestingUrl) || '');
      if (!origin) return false;
      const type = details && details.mediaType;
      if (type === 'audio') return hasMediaGrant(origin, true, false);
      if (type === 'video') return hasMediaGrant(origin, false, true);
      return hasMediaGrant(origin, true, false) && hasMediaGrant(origin, false, true);
    }
    if (permission === 'notifications' || permission === 'fullscreen') {
      const origin = permissionOrigin(requestingOrigin || (details && details.requestingUrl) || '');
      const rec = permissionRecord(origin, false);
      return !!(rec && rec[permission]);
    }
    return true;
  });
}

function downloadsPayload() {
  let dir = '';
  try { dir = app.getPath('downloads'); } catch { /* ignore */ }
  return {
    dir,
    items: data.downloads.slice(0, 200).map(d => ({
      id: d.id,
      url: d.url || '',
      name: d.name || (d.savePath ? path.basename(d.savePath) : d.filename || 'файл'),
      savePath: d.savePath || '',
      mime: d.mime || '',
      totalBytes: Number(d.totalBytes) || 0,
      receivedBytes: Number(d.receivedBytes) || 0,
      state: d.state || 'interrupted',
      paused: !!d.paused,
      startedAt: d.startedAt || 0,
      finishedAt: d.finishedAt || 0,
      speed: Number(d.speed) || 0
    }))
  };
}

function broadcastDownloads() {
  const payload = downloadsPayload();
  push('downloads:update', payload);
  if (dlWin && !dlWin.isDestroyed()) dlWin.webContents.send('downloads:update', payload);
  for (const t of tabs) {
    if (t.hibernated || !t.view) continue;
    const wc = t.view.webContents;
    if (wc.isDestroyed()) continue;
    let u = '';
    try { u = wc.getURL(); } catch { /* ignore */ }
    if (localUiPage(u) === 'downloads') wc.send('downloads:update', payload);
  }
}

function uniqueSavePath(dir, filename) {
  let base = String(filename || 'file').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/[. ]+$/, '');
  if (!base) base = 'file';
  const ext = path.extname(base);
  const stem = base.slice(0, base.length - ext.length) || 'file';
  let candidate = path.join(dir, base);
  let n = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${stem} (${n})${ext}`);
    n++;
  }
  return candidate;
}

function findDownload(id) {
  return data.downloads.find(d => d.id === String(id || '')) || null;
}

function setupDownloads() {
  session.defaultSession.on('will-download', (_e, item) => {
    let dir = '';
    try { dir = app.getPath('downloads'); } catch { /* ignore */ }
    try { fs.mkdirSync(dir, { recursive: true }); } catch { /* ignore */ }
    const suggested = item.getFilename() || 'download';
    let savePath = '';
    try { savePath = item.getSavePath() || ''; } catch { savePath = ''; }
    if (!savePath) {
      savePath = uniqueSavePath(dir, suggested);
      try { item.setSavePath(savePath); } catch { /* ignore */ }
    }
    const id = 'dl_' + Date.now().toString(36) + (dlSeq++).toString(36);
    const rec = {
      id,
      url: item.getURL() || '',
      filename: suggested,
      name: path.basename(savePath),
      savePath,
      mime: item.getMimeType() || '',
      totalBytes: item.getTotalBytes() || 0,
      receivedBytes: 0,
      state: 'progressing',
      paused: false,
      startedAt: Date.now(),
      finishedAt: 0,
      speed: 0
    };
    data.downloads.unshift(rec);
    if (data.downloads.length > 200) data.downloads.length = 200;
    activeDownloads.set(id, item);
    scheduleSave();
    broadcastDownloads();
    push('toast', { text: `Скачивается: ${rec.name}` });

    let lastBytes = 0;
    let lastTime = Date.now();
    let lastPush = 0;
    item.on('updated', (_ev, state) => {
      const now = Date.now();
      rec.receivedBytes = item.getReceivedBytes();
      if (item.getTotalBytes() > 0) rec.totalBytes = item.getTotalBytes();
      rec.paused = item.isPaused();
      if (state === 'interrupted') rec.state = 'interrupted';
      else rec.state = rec.paused ? 'paused' : 'progressing';
      const dt = now - lastTime;
      if (dt >= 350) {
        const bps = Math.max(0, (rec.receivedBytes - lastBytes) / (dt / 1000));
        rec.speed = rec.speed ? Math.round(rec.speed * 0.55 + bps * 0.45) : Math.round(bps);
        lastBytes = rec.receivedBytes;
        lastTime = now;
      }
      if (now - lastPush >= 160) {
        lastPush = now;
        broadcastDownloads();
      }
    });
    item.once('done', (_evt, state) => {
      rec.receivedBytes = item.getReceivedBytes();
      if (item.getTotalBytes() > 0) rec.totalBytes = item.getTotalBytes();
      rec.paused = false;
      rec.speed = 0;
      rec.finishedAt = Date.now();
      rec.state = state === 'completed' ? 'completed' : (state === 'cancelled' ? 'cancelled' : 'interrupted');
      activeDownloads.delete(id);
      scheduleSave();
      broadcastDownloads();
      push('toast', {
        text: state === 'completed'
          ? `Готово: ${rec.name}`
          : (state === 'cancelled' ? `Отменено: ${rec.name}` : `Загрузка прервана: ${rec.name}`)
      });
    });
  });
}

/* --------------------------------------------- bookmarks / data broadcast */

function bookmarkBarPayload() {
  return {
    items: data.bookmarks.slice(0, 80).map(b => ({ title: b.title || hostOf(b.url), url: b.url })),
    visible: !!data.settings.bookmarksBar
  };
}

function broadcastBookmarks() {
  push('bookmarks:update', bookmarkBarPayload());
}

function broadcastData() {
  broadcastBookmarks();
  pushInternalState();
}

/* ------------------------------------------------------ secrets (passwords) */
/**
 * Пароли шифруются AES-256-GCM случайным ключом (12-байтовый IV + тег
 * аутентификации для каждого пароля). Сам ключ хранится в vault.key и
 * заворачивается через Windows DPAPI (safeStorage) — то есть без входа
 * в учётную запись Windows расшифровать пароли нельзя.
 */

const VAULT_AAD = Buffer.from('klever-password-v2');

function vaultFile() {
  return path.join(app.getPath('userData'), 'vault.key');
}

function loadVaultKey() {
  if (vaultKey) return vaultKey;
  try {
    const raw = JSON.parse(fs.readFileSync(vaultFile(), 'utf8'));
    let key = null;
    if (raw && raw.wrapped) {
      key = Buffer.from(safeStorage.decryptString(Buffer.from(raw.wrapped, 'base64')), 'hex');
    } else if (raw && raw.plain) {
      key = Buffer.from(raw.plain, 'hex');
    }
    if (key && key.length === 32) {
      vaultKey = key;
      return vaultKey;
    }
  } catch { /* ключа ещё нет или он повреждён — создадим новый */ }

  vaultKey = crypto.randomBytes(32);
  try {
    fs.mkdirSync(path.dirname(vaultFile()), { recursive: true });
    const payload = safeStorage.isEncryptionAvailable()
      ? { v: 2, wrapped: safeStorage.encryptString(vaultKey.toString('hex')).toString('base64') }
      : { v: 2, plain: vaultKey.toString('hex') };
    fs.writeFileSync(vaultFile(), JSON.stringify(payload), { encoding: 'utf8', mode: 0o600 });
  } catch { /* ignore */ }
  return vaultKey;
}

function encryptSecret(plain) {
  try {
    const key = loadVaultKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(VAULT_AAD);
    const data = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return {
      v: 2,
      alg: 'aes-256-gcm',
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      data: data.toString('base64')
    };
  } catch { return null; }
}

function decryptSecret(sec) {
  if (!sec || typeof sec !== 'object') return null;
  try {
    if (sec.v === 2) {
      const key = loadVaultKey();
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(sec.iv, 'base64'));
      decipher.setAAD(VAULT_AAD);
      decipher.setAuthTag(Buffer.from(sec.tag, 'base64'));
      return Buffer.concat([decipher.update(Buffer.from(sec.data, 'base64')), decipher.final()]).toString('utf8');
    }
    if (sec.v === 1) return safeStorage.decryptString(Buffer.from(sec.d, 'base64'));
    if (sec.v === 0) return Buffer.from(sec.d, 'base64').toString('utf8');
  } catch { /* ignore */ }
  return null;
}

/** Перешифровывает старые записи (v0/v1) в AES-256-GCM (v2). */
function migrateSecrets() {
  let changed = 0;
  for (const p of data.passwords) {
    if (!p || !p.secret || p.secret.v === 2) continue;
    const plain = decryptSecret(p.secret);
    if (plain === null || plain === undefined) continue;
    const enc = encryptSecret(plain);
    if (enc) {
      p.secret = enc;
      changed++;
    }
  }
  if (changed) saveData();
}

/* ------------------------------------------------------------ import merge */

function mergeBookmarks(list, source) {
  const have = new Set(data.bookmarks.map(b => b.url));
  let added = 0;
  for (const b of list) {
    if (!b || !/^https?:\/\//i.test(b.url || '') || have.has(b.url)) continue;
    have.add(b.url);
    data.bookmarks.push({
      title: (b.title || '').trim() || hostOf(b.url),
      url: b.url,
      folder: b.folder || '',
      source: source || 'import',
      addedAt: Date.now()
    });
    added++;
  }
  if (data.bookmarks.length > 3000) data.bookmarks.length = 3000;
  return added;
}

function mergeHistory(list) {
  const have = new Map(data.history.map(h => [h.url, h]));
  let added = 0;
  for (const h of list) {
    if (!h || !/^https?:\/\//i.test(h.url || '') || have.has(h.url)) continue;
    const item = { url: h.url, title: (h.title || '').trim() || hostOf(h.url), visitedAt: h.visitedAt || Date.now() };
    data.history.push(item);
    have.set(item.url, item);
    added++;
  }
  data.history.sort((a, b) => (b.visitedAt || 0) - (a.visitedAt || 0));
  if (data.history.length > 5000) data.history.length = 5000;
  return added;
}

function mergePasswords(list) {
  const keyOf = (origin, username) => importer.normalizeOrigin(origin) + '\u0000' + (username || '');
  const have = new Set(data.passwords.map(p => keyOf(p.origin, p.username)));
  let added = 0;
  for (const p of list) {
    const origin = importer.normalizeOrigin(p && p.origin);
    if (!origin || !p.password) continue;
    const k = keyOf(origin, p.username);
    if (have.has(k)) continue;
    const secret = encryptSecret(p.password);
    if (!secret) continue;
    have.add(k);
    data.passwords.push({ origin, username: (p.username || '').trim(), secret, addedAt: Date.now() });
    added++;
  }
  if (data.passwords.length > 500) data.passwords.length = 500;
  return added;
}

async function applyCookies(cookies) {
  const ses = session.defaultSession;
  let applied = 0, failed = 0;
  for (const c of cookies) {
    try {
      const host = String(c.domain || '').replace(/^\./, '').trim();
      if (!host || !c.name) { failed++; continue; }
      const pathPart = c.path && c.path.startsWith('/') ? c.path : '/';
      const url = `${c.secure ? 'https' : 'http'}://${host}${pathPart}`;
      const details = {
        url,
        name: String(c.name),
        value: String(c.value ?? ''),
        path: pathPart,
        secure: !!c.secure,
        httpOnly: !!c.httpOnly
      };
      if (String(c.domain).startsWith('.')) details.domain = String(c.domain);
      if (c.expirationDate && isFinite(c.expirationDate)) {
        if (Number(c.expirationDate) * 1000 < Date.now()) continue; // already expired
        details.expirationDate = Number(c.expirationDate);
      }
      if (['unspecified', 'no_restriction', 'lax', 'strict'].includes(c.sameSite)) details.sameSite = c.sameSite;
      await ses.cookies.set(details);
      applied++;
    } catch { failed++; }
  }
  return { applied, failed };
}

async function runImport(browserId, profileDir, what) {
  const req = {
    bookmarks: !!what.bookmarks,
    history: !!what.history,
    cookies: !!what.cookies,
    passwords: !!what.passwords
  };
  const res = importer.importFromBrowser(String(browserId || ''), profileDir, req);
  const summary = {
    bookmarks: 0,
    history: 0,
    cookies: 0,
    passwords: 0,
    protectedCookies: res.protected.cookies || 0,
    protectedPasswords: res.protected.passwords || 0,
    cookiesFailed: 0,
    errors: res.errors || [],
    notes: res.notes || []
  };
  if (req.bookmarks && res.bookmarks.length) summary.bookmarks = mergeBookmarks(res.bookmarks, browserId);
  if (req.history && res.history.length) summary.history = mergeHistory(res.history);
  if (req.cookies && res.cookies.length) {
    const r = await applyCookies(res.cookies);
    summary.cookies = r.applied;
    summary.cookiesFailed = r.failed;
  }
  if (req.passwords && res.passwords.length) summary.passwords = mergePasswords(res.passwords);
  saveData();
  broadcastData();
  return summary;
}

/* -------------------------------------------------------------- extensions */

function extRoot() {
  return path.join(app.getPath('userData'), 'extensions');
}

function loadFolderExtensions() {
  folderExtensions = [];
  const root = extRoot();
  let names = [];
  try {
    names = fs.readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
  } catch { return; }
  for (const id of names) {
    try {
      folderExtensions.push(extensions.summarize(id, path.join(root, id)));
    } catch { /* повреждённую папку пропускаем */ }
  }
}

function extEnabled(ext) {
  return !data.extensions.disabled.includes(ext.id);
}

function extState() {
  const openSites = [];
  const seen = new Set();
  for (const t of tabs) {
    if (!t || t.hibernated) continue;
    const url = (t.view && t.view.webContents && t.view.webContents.getURL()) || t.url || '';
    if (!/^https?:\/\//i.test(url)) continue;
    let host = '';
    try { host = new URL(url).hostname.replace(/^www\./i, ''); } catch { continue; }
    if (!host || seen.has(host)) continue;
    seen.add(host);
    openSites.push({ host, title: t.title || host });
  }
  return {
    cssRules: data.extensions.cssRules.map(r => ({
      id: r.id,
      name: r.name || '',
      matches: Array.isArray(r.matches) ? r.matches.slice() : [],
      css: r.css || '',
      enabled: r.enabled !== false,
      updatedAt: r.updatedAt || r.createdAt || 0
    })),
    extensions: folderExtensions.map(x => ({
      id: x.id,
      name: x.name,
      version: x.version,
      description: x.description,
      actionTitle: x.actionTitle || '',
      enabled: extEnabled(x),
      cssCount: x.cssCount,
      jsCount: x.jsCount,
      matches: x.matches,
      permissions: Array.isArray(x.permissions) ? x.permissions : [],
      hostPermissions: Array.isArray(x.hostPermissions) ? x.hostPermissions : [],
      hasBackground: !!x.hasBackground,
      hasPopup: !!x.popup,
      hasOptions: !!extOptionsPage(x),
      warnings: x.warnings || [],
      source: x.id.startsWith('ext_cws') ? 'store' : 'folder',
      storeId: x.id.startsWith('ext_cws') ? x.id.slice(7) : '',
      icon: extIconDataUrl(x.iconPath)
    })),
    openSites
  };
}

/* --------------------------------------- Chrome Web Store: кнопка установки */

const STORE_HOST_RE = /(^|\.)(chromewebstore\.google\.com|chrome\.google\.com)$/i;

function isStoreHostUrl(url) {
  try {
    const u = new URL(url || '');
    if (!STORE_HOST_RE.test(u.hostname)) return false;
    if (u.hostname.toLowerCase() === 'chrome.google.com' && !/^\/webstore(\/|$)/i.test(u.pathname)) return false;
    return true;
  } catch { return false; }
}

function isStoreSender(wc) {
  if (!wc || wc.isDestroyed()) return false;
  let u = '';
  try { u = wc.getURL(); } catch { return false; }
  return isStoreHostUrl(u);
}

const STORE_BUTTON_CSS = `
.klv-cws-wrap {
  display: inline-flex !important;
  flex-wrap: wrap !important;
  align-items: center !important;
  gap: 8px !important;
  margin: 0 !important;
  font-family: "Segoe UI Variable Text", "Segoe UI", Roboto, Arial, sans-serif !important;
  vertical-align: middle !important;
}
.klv-cws-wrap.klv-cws-float {
  position: fixed !important;
  right: 22px !important;
  bottom: 22px !important;
  z-index: 2147483646 !important;
  display: flex !important;
  flex-direction: column !important;
  align-items: stretch !important;
  gap: 6px !important;
  padding: 8px !important;
  border-radius: 26px !important;
  background: rgba(10, 6, 18, .94) !important;
  border: 1px solid rgba(176, 122, 255, .6) !important;
  box-shadow: 0 14px 36px rgba(0, 0, 0, .6), 0 0 28px rgba(138, 80, 255, .45) !important;
}
.klv-cws-wrap.klv-cws-float .klv-cws-note { display: none !important; }
.klv-cws-btn {
  display: inline-flex !important;
  appearance: none !important;
  -webkit-appearance: none !important;
  align-items: center !important;
  justify-content: center !important;
  gap: 9px !important;
  height: 44px !important;
  min-height: 44px !important;
  padding: 0 22px !important;
  margin: 0 !important;
  border: 2px solid #a970ff !important;
  border-radius: 22px !important;
  cursor: pointer !important;
  background: radial-gradient(120% 160% at 12% 0%, rgba(138, 80, 255, .38) 0%, rgba(138, 80, 255, 0) 58%), linear-gradient(180deg, #1b1029 0%, #09060f 100%) !important;
  color: #ffffff !important;
  font: 700 14.5px/1 "Segoe UI Variable Text", "Segoe UI", Roboto, Arial, sans-serif !important;
  letter-spacing: .15px !important;
  white-space: nowrap !important;
  text-transform: none !important;
  text-shadow: 0 1px 10px rgba(176, 122, 255, .55) !important;
  box-shadow: 0 0 0 3px rgba(138, 80, 255, .18), 0 10px 26px -8px rgba(138, 80, 255, .85), inset 0 1px 0 rgba(255, 255, 255, .14) !important;
  transition: filter .15s ease, transform .15s ease, box-shadow .15s ease, border-color .15s ease !important;
}
.klv-cws-btn:hover {
  filter: brightness(1.14) !important;
  border-color: #c9a2ff !important;
  box-shadow: 0 0 0 4px rgba(169, 112, 255, .28), 0 12px 30px -8px rgba(160, 100, 255, 1), inset 0 1px 0 rgba(255, 255, 255, .2) !important;
}
.klv-cws-btn:active { transform: translateY(1px) !important; }
.klv-cws-btn[data-state="busy"] { cursor: progress !important; opacity: .85 !important; }
.klv-cws-btn[data-state="done"] {
  background: linear-gradient(135deg, #34d399 0%, #10a877 100%) !important;
  box-shadow: 0 8px 20px -8px rgba(16, 185, 129, .6), inset 0 1px 0 rgba(255, 255, 255, .25) !important;
}
.klv-cws-btn[data-state="error"] {
  background: linear-gradient(135deg, #ff8a8a 0%, #d64545 100%) !important;
  box-shadow: 0 8px 20px -8px rgba(214, 69, 69, .55) !important;
}
.klv-cws-btn svg { width: 17px !important; height: 17px !important; flex: 0 0 auto !important; display: block !important; color: #c9a2ff !important; }
.klv-cws-note {
  flex: 0 0 100% !important;
  display: block !important;
  max-width: 340px !important;
  margin: 0 !important;
  font: 12px/1.4 "Segoe UI Variable Text", "Segoe UI", Roboto, Arial, sans-serif !important;
  color: inherit !important;
  opacity: .75 !important;
  white-space: normal !important;
  text-align: left !important;
}
.klv-cws-note[hidden] { display: none !important; }
`;

async function injectStoreCss(wc) {
  if (!wc || wc.isDestroyed()) return;
  let u = '';
  try { u = wc.getURL(); } catch { return; }
  if (!isStoreHostUrl(u)) return;
  try { await wc.insertCSS(STORE_BUTTON_CSS, { cssOrigin: 'user' }); } catch { /* ignore */ }
}

function readTextFile(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch { return ''; }
}

function extIconDataUrl(iconPath) {
  if (!iconPath) return '';
  try {
    const buf = fs.readFileSync(iconPath);
    if (!buf.length || buf.length > 512 * 1024) return '';
    return 'data:' + extensions.mimeForFile(iconPath) + ';base64,' + buf.toString('base64');
  } catch { return ''; }
}

/**
 * Читает CSS-файл расширения и заменяет относительные url(...) на data:-URI,
 * чтобы картинки и шрифты из расширения работали на сайте.
 */
function readExtensionCss(file, cache) {
  const text = readTextFile(file);
  if (!text) return '';
  const base = path.dirname(file);
  return text.replace(/url\(\s*(['"]?)([^'")\s]+)\1\s*\)/g, (all, q, ref) => {
    if (!ref || /^(data:|https?:|\/\/|#)/i.test(ref)) return all;
    let rel = ref.split(/[?#]/)[0];
    try { rel = decodeURIComponent(rel); } catch { /* ignore */ }
    if (rel.startsWith('/')) return all;
    const abs = path.resolve(base, rel);
    if (!abs.toLowerCase().startsWith(path.resolve(extRoot()).toLowerCase())) return all;
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return all;
    try {
      const st = fs.statSync(abs);
      if (st.size > 4 * 1024 * 1024) return all;
      if (!cache.has(abs)) {
        const buf = fs.readFileSync(abs);
        cache.set(abs, 'data:' + extensions.mimeForFile(abs) + ';base64,' + buf.toString('base64'));
      }
      return 'url("' + cache.get(abs) + '")';
    } catch { return all; }
  });
}

/* --------------------------------------- расширения: изолированный мир + chrome.* */

function extRuntimeId(ext) {
  return ext.id.startsWith('ext_cws') ? ext.id.slice(7) : ext.id;
}

function extWorldId(ext) {
  const idx = folderExtensions.indexOf(ext);
  return 10000 + (idx >= 0 ? idx : 999);
}

function insideExtDir(root, abs) {
  const r = path.resolve(root).toLowerCase() + path.sep;
  const a = path.resolve(abs).toLowerCase();
  return a.startsWith(r);
}

function extStorageFor(extId) {
  const all = data.extensions && data.extensions.storage && typeof data.extensions.storage === 'object'
    ? data.extensions.storage : {};
  const cur = all[extId] && typeof all[extId] === 'object' ? all[extId] : {};
  const clean = (o) => (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
  return { local: clean(cur.local), sync: clean(cur.sync) };
}

const EXT_MIME = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.bmp': 'image/bmp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm'
};

const EXT_HTML_INJECT = `<style>html{background-color:#ffffff;}</style><script>(function(){
try{Object.defineProperty(globalThis,"chrome",{value:globalThis.__kleverExtApi,configurable:true,writable:true});}catch(e){}
try{Object.defineProperty(globalThis,"browser",{value:globalThis.__kleverExtApi,configurable:true,writable:true});}catch(e){}
try{
  var md=navigator.mediaDevices;
  if(md&&md.getUserMedia&&!md.__kleverTabPatched){
    md.__kleverTabPatched=true;
    var orig=md.getUserMedia.bind(md);
    md.getUserMedia=function(c){
      try{
        var m=c&&c.audio&&c.audio.mandatory;
        var sid0=m&&m.chromeMediaSourceId;
        if(m&&m.chromeMediaSource==="tab"&&sid0!=null&&(typeof sid0==="number"||String(sid0).indexOf("klvtab:")===0||/^\d+$/.test(String(sid0)))){
          var api=globalThis.__kleverExtApi;
          var prep=(api&&api.__kleverCapture)?api.__kleverCapture(String(sid0)):Promise.resolve();
          return Promise.resolve(prep).then(function(){
            return md.getDisplayMedia({video:true,audio:true});
          }).then(function(ds){
            var at=ds.getAudioTracks();
            ds.getVideoTracks().forEach(function(t){try{t.stop();}catch(e){}});
            return new MediaStream(at);
          }).catch(function(e){
            console.error("[klever ext] tab capture failed",e);
            return orig(c);
          });
        }
      }catch(e){console.error("[klever ext] capture hook",e);}
      return orig(c);
    };
  }
}catch(e){}
})();</script>`;

function registerExtProtocol() {
  try {
    protocol.handle('klever-ext', (request) => {
      const cors = { 'access-control-allow-origin': '*' };
      try {
        const u = new URL(request.url);
        const host = u.hostname.toLowerCase();
        const ext = folderExtensions.find(x => extRuntimeId(x).toLowerCase() === host || x.id.toLowerCase() === host);
        if (!ext) return new Response('Not found', { status: 404, headers: cors });
        let rel = '';
        try { rel = decodeURIComponent(u.pathname || ''); } catch { rel = u.pathname || ''; }
        rel = rel.replace(/^\/+/, '');
        if (rel === '__klever_bg__.html') {
          const files = Array.isArray(ext.backgroundFiles) ? ext.backgroundFiles : [];
          const tags = files.map((f) => {
            const src = '/' + String(f).replace(/\\/g, '/').replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/');
            return '<script' + (ext.backgroundType === 'module' ? ' type="module"' : '') + ' src="' + src + '"></script>';
          }).join('\n');
          // Для MV3 service_worker прячем document/window — как в настоящем воркере.
          const isSw = !!(ext.manifest && ext.manifest.background && typeof ext.manifest.background.service_worker === 'string');
          const swInject = isSw
            ? '<script>try{Object.defineProperty(globalThis,"document",{value:undefined,configurable:true});}catch(e){}try{Object.defineProperty(globalThis,"window",{value:undefined,configurable:true});}catch(e){}</script>'
            : '';
          const html = '<!doctype html><html><head><meta charset="utf-8"><title>klever-ext-bg</title>' + EXT_HTML_INJECT + swInject + '</head><body>\n' + tags + '\n</body></html>';
          return new Response(html, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
        }
        const root = path.resolve(ext.dir);
        const abs = path.resolve(root, rel);
        if (!rel || !insideExtDir(root, abs)) return new Response('Forbidden', { status: 403, headers: cors });
        let stat = null;
        try { stat = fs.statSync(abs); } catch { stat = null; }
        if (!stat || !stat.isFile()) return new Response('Not found', { status: 404, headers: cors });
        const buf = fs.readFileSync(abs);
        const extName = path.extname(abs).toLowerCase();
        const type = EXT_MIME[extName] || 'application/octet-stream';
        if (extName === '.html' || extName === '.htm') {
          let text = buf.toString('utf8');
          if (/<head[^>]*>/i.test(text)) text = text.replace(/<head[^>]*>/i, (m) => m + EXT_HTML_INJECT);
          else if (/<html[^>]*>/i.test(text)) text = text.replace(/<html[^>]*>/i, (m) => m + EXT_HTML_INJECT);
          else text = EXT_HTML_INJECT + text;
          return new Response(text, {
            status: 200,
            headers: {
              'content-type': 'text/html; charset=utf-8',
              'access-control-allow-origin': '*',
              'cross-origin-resource-policy': 'cross-origin',
              'cache-control': 'no-store'
            }
          });
        }
        return new Response(buf, {
          status: 200,
          headers: {
            'content-type': type,
            'content-length': String(buf.length),
            'access-control-allow-origin': '*',
            'cross-origin-resource-policy': 'cross-origin',
            'cache-control': 'no-store'
          }
        });
      } catch {
        return new Response('Bad request', { status: 400, headers: cors });
      }
    });
  } catch { /* ignore */ }
}

/**
 * Мини-реализация chrome.* для content_scripts в изолированном мире:
 * runtime (id/getURL/getManifest/connect/sendMessage), storage.local/sync/session
 * с onChanged, i18n. Выполняется внутри страницы, поэтому самодостаточна.
 */
function kleverExtShim(info) {
  const listeners = { changed: [] };
  const stores = {
    local: (info.storage && info.storage.local) || {},
    sync: (info.storage && info.storage.sync) || {},
    session: {}
  };
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const clone = (v) => {
    if (v === undefined) return undefined;
    try { return JSON.parse(JSON.stringify(v)); } catch { return v; }
  };
  function fire(changes, areaName) {
    if (!changes || !Object.keys(changes).length) return;
    const payload = clone(changes);
    setTimeout(() => {
      for (const fn of listeners.changed.slice()) {
        try { fn(clone(payload), areaName); } catch { /* ignore */ }
      }
    }, 0);
  }
  function persist() {
    try {
      const detail = JSON.stringify({ extId: info.extId, storage: { local: stores.local, sync: stores.sync } });
      document.dispatchEvent(new CustomEvent('klever-ext-storage', { detail }));
    } catch { /* ignore */ }
  }
  function wrapCallback(promise, cb) {
    if (typeof cb === 'function') {
      promise.then((v) => { try { cb(v); } catch { /* ignore */ } });
      return undefined;
    }
    return promise;
  }
  function makeArea(name, persisted) {
    const bag = stores[name];
    const get = (keys, cb) => {
      let out = {};
      try {
        if (keys == null) out = clone(bag) || {};
        else if (typeof keys === 'string') { if (has(bag, keys)) out[keys] = clone(bag[keys]); }
        else if (Array.isArray(keys)) { for (const k of keys) if (has(bag, k)) out[k] = clone(bag[k]); }
        else if (typeof keys === 'object') {
          for (const k of Object.keys(keys)) out[k] = has(bag, k) ? clone(bag[k]) : clone(keys[k]);
        }
      } catch { out = {}; }
      return wrapCallback(Promise.resolve(out), cb);
    };
    const set = (items, cb) => {
      const changes = {};
      try {
        for (const k of Object.keys(items || {})) {
          const oldValue = has(bag, k) ? clone(bag[k]) : undefined;
          const nv = items[k];
          if (nv === undefined) delete bag[k];
          else bag[k] = clone(nv);
          changes[k] = { oldValue, newValue: has(bag, k) ? clone(bag[k]) : undefined };
        }
      } catch { /* ignore */ }
      fire(changes, name);
      if (persisted) persist();
      return wrapCallback(Promise.resolve(), cb);
    };
    const remove = (keys, cb) => {
      const items = {};
      for (const k of (Array.isArray(keys) ? keys : [keys])) items[k] = undefined;
      return set(items, cb);
    };
    const clear = (cb) => {
      const items = {};
      for (const k of Object.keys(bag)) items[k] = undefined;
      return set(items, cb);
    };
    return { get, set, remove, clear };
  }
  const onChanged = {
    addListener(fn) { if (typeof fn === 'function' && !listeners.changed.includes(fn)) listeners.changed.push(fn); },
    removeListener(fn) { const i = listeners.changed.indexOf(fn); if (i >= 0) listeners.changed.splice(i, 1); },
    hasListener(fn) { return listeners.changed.includes(fn); }
  };
  const noopEvent = { addListener() {}, removeListener() {}, hasListener() { return false; } };
  function makePort() {
    return {
      name: '',
      postMessage() {},
      disconnect() {},
      onMessage: { addListener() {}, removeListener() {} },
      onDisconnect: { addListener() {}, removeListener() {} }
    };
  }
  const msgListeners = [];
  let msgSeq = 0;
  const runtimeOnMessage = {
    addListener(fn) { if (typeof fn === 'function' && !msgListeners.includes(fn)) msgListeners.push(fn); },
    removeListener(fn) { const i = msgListeners.indexOf(fn); if (i >= 0) msgListeners.splice(i, 1); },
    hasListener(fn) { return msgListeners.includes(fn); }
  };
  let msgReqSeq = 0;
  function contentSendMessage(msg, cb) {
    const reqId = 'cs_' + (++msgSeq) + '_' + Math.random().toString(36).slice(2, 8);
    return new Promise((resolve) => {
      let done = false;
      const onRes = (ev) => {
        try {
          const d = JSON.parse(String((ev && ev.detail) || '{}'));
          if (!d || d.reqId !== reqId) return;
          if (done) return; done = true;
          document.removeEventListener('klever-ext-runtime-send-result', onRes);
          resolve(d.ok ? d.response : undefined);
        } catch { /* ignore */ }
      };
      document.addEventListener('klever-ext-runtime-send-result', onRes);
      try { document.dispatchEvent(new CustomEvent('klever-ext-runtime-send', { detail: JSON.stringify({ reqId, extId: info.extId, message: msg === undefined ? null : msg }) })); }
      catch { done = true; document.removeEventListener('klever-ext-runtime-send-result', onRes); resolve(undefined); }
      setTimeout(() => { if (!done) { done = true; document.removeEventListener('klever-ext-runtime-send-result', onRes); resolve(undefined); } }, 9000);
    });
  }
  const runtime = {
    id: info.id,
    lastError: undefined,
    getManifest() { return clone(info.manifest) || {}; },
    getURL(p) {
      const rel = String(p == null ? '' : p).replace(/\\/g, '/').replace(/^\/+/, '');
      return 'klever-ext://' + info.id + '/' + rel;
    },
    sendMessage(msg, cb) {
      if (typeof msg === 'string') { /* sendMessage(extensionId, message) — берём следующий аргумент */ }
      let message = msg;
      if (typeof arguments[0] === 'string' && arguments.length > 1) message = arguments[1];
      let callback = cb;
      if (typeof arguments[arguments.length - 1] === 'function') callback = arguments[arguments.length - 1];
      const p = contentSendMessage(clone(message));
      if (typeof callback === 'function') {
        p.then((v) => { try { callback(v); } catch { /* ignore */ } });
        return undefined;
      }
      return p;
    },
    connect() { return makePort(); },
    onMessage: runtimeOnMessage,
    onConnect: noopEvent,
    onInstalled: noopEvent,
    onStartup: noopEvent,
    onSuspend: noopEvent,
    getPlatformInfo(cb) {
      const r = { os: 'win', arch: 'x86-64', nacl_arch: 'x86-64' };
      if (typeof cb === 'function') { try { cb(r); } catch { /* ignore */ } return undefined; }
      return Promise.resolve(r);
    }
  };
  const i18n = {
    getMessage(key, subs) {
      let m = info.messages ? info.messages[String(key == null ? '' : key).toLowerCase()] : undefined;
      if (m == null) return '';
      m = String(m);
      if (subs != null) {
        const arr = Array.isArray(subs) ? subs : [subs];
        m = m.replace(/\$(\d)/g, (all, n) => (arr[Number(n) - 1] != null ? String(arr[Number(n) - 1]) : all));
      }
      return m;
    },
    getUILanguage() { return 'ru-RU'; }
  };
  const tabs = {
    query(q, cb) {
      if (typeof cb === 'function') { try { cb([]); } catch { /* ignore */ } return undefined; }
      return Promise.resolve([]);
    },
    sendMessage() {
      const last = arguments[arguments.length - 1];
      if (typeof last === 'function') { try { last(undefined); } catch { /* ignore */ } return undefined; }
      return Promise.resolve(undefined);
    },
    onUpdated: noopEvent,
    onActivated: noopEvent,
    onRemoved: noopEvent,
    onCreated: noopEvent
  };
  const chromeObj = {
    runtime,
    storage: {
      local: makeArea('local', true),
      sync: makeArea('sync', true),
      session: makeArea('session', false),
      onChanged
    },
    i18n,
    tabs,
    extension: {
      getURL: (p) => runtime.getURL(p),
      getManifest: () => runtime.getManifest()
    }
  };
  try { Object.defineProperty(globalThis, 'chrome', { value: chromeObj, configurable: true, writable: true }); }
  catch { globalThis.chrome = chromeObj; }

  // изменения хранилища из других вкладок
  try {
    document.addEventListener('klever-ext-storage-sync', (ev) => {
      try {
        const payload = JSON.parse(String(ev && ev.detail || ''));
        if (!payload || payload.extId !== info.extId || !payload.storage) return;
        for (const name of ['local', 'sync']) {
          const next = payload.storage[name] && typeof payload.storage[name] === 'object' ? payload.storage[name] : {};
          const bag = stores[name];
          const changes = {};
          for (const k of Object.keys(bag)) {
            if (!has(next, k)) { changes[k] = { oldValue: clone(bag[k]), newValue: undefined }; delete bag[k]; }
          }
          for (const k of Object.keys(next)) {
            if (JSON.stringify(bag[k]) !== JSON.stringify(next[k])) {
              changes[k] = { oldValue: has(bag, k) ? clone(bag[k]) : undefined, newValue: clone(next[k]) };
              bag[k] = clone(next[k]);
            }
          }
          fire(changes, name);
        }
      } catch { /* ignore */ }
    });
  } catch { /* ignore */ }

  // сообщения из фона/popup к content_scripts (chrome.tabs.sendMessage / runtime.sendMessage)
  try {
    document.addEventListener('klever-ext-runtime-msg', (ev) => {
      let payload;
      try { payload = JSON.parse(String((ev && ev.detail) || '{}')); } catch { return; }
      if (!payload || typeof payload.id !== 'string') return;
      const reply = (response) => {
        try {
          document.dispatchEvent(new CustomEvent('klever-ext-runtime-reply', {
            detail: JSON.stringify({ id: payload.id, response: response === undefined ? null : response })
          }));
        } catch { /* ignore */ }
      };
      const list = msgListeners.slice();
      if (!list.length) { reply(undefined); return; }
      let done = false;
      let asyncExpected = false;
      const sendResponse = (resp) => { if (done) return; done = true; reply(resp); };
      const message = clone(payload.message);
      const sender = payload.sender;
      for (const fn of list) {
        try {
          const ret = fn(message, sender, sendResponse);
          if (ret && typeof ret.then === 'function') { asyncExpected = true; ret.then((v) => { if (v !== undefined) sendResponse(v); }, () => {}); }
          else if (ret === true) asyncExpected = true;
          else if (ret !== undefined && ret !== false) sendResponse(ret);
        } catch { /* ignore */ }
        if (done) break;
      }
      if (!done && !asyncExpected) reply(undefined);
      setTimeout(() => { if (!done) { done = true; reply(undefined); } }, 4500);
    });
  } catch { /* ignore */ }
}

function buildExtBootstrap(ext) {
  const payload = {
    extId: ext.id,
    id: extRuntimeId(ext),
    manifest: ext.manifest || {},
    storage: extStorageFor(ext.id),
    messages: extensions.readLocaleMessages(ext.dir, ['ru', 'en'])
  };
  const json = JSON.stringify(payload)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  return '(' + String(kleverExtShim) + ')(' + json + ');';
}

function syncExtStorageToTabs(ext, exceptWc) {
  const payload = JSON.stringify({ extId: ext.id, storage: extStorageFor(ext.id) })
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  const code = `(function(){try{document.dispatchEvent(new CustomEvent('klever-ext-storage-sync',{detail:${JSON.stringify(payload)}}));}catch(e){}})();`;
  const worldId = extWorldId(ext);
  for (const t of tabs) {
    if (t.hibernated || !t.view) continue;
    const wc = t.view.webContents;
    if (!wc || wc.isDestroyed() || wc === exceptWc) continue;
    const url = wc.getURL();
    if (!/^https?:\/\//i.test(url || '')) continue;
    if (!extensions.matchesAny(ext.matches, url)) continue;
    try { wc.executeJavaScriptInIsolatedWorld(worldId, [{ code }]).catch(() => {}); } catch { /* ignore */ }
  }
}

/**
 * Вставляет в страницу подходящие CSS-правила (конструктор + расширения)
 * и выполняет JS-скрипты расширений в изолированном мире каждого расширения
 * (с мини-реализацией chrome.*), чтобы не ломать сайты и не конфликтовать
 * с их глобальными переменными. При повторном вызове старые стили
 * снимаются и вставляются заново — получается «живое» применение.
 */
async function injectForTab(tab, opts = {}) {
  if (!tab || tab.hibernated || !tab.view) return;
  const wc = tab.view.webContents;
  if (!wc || wc.isDestroyed()) return;
  const url = wc.getURL();
  if (!/^https?:\/\//i.test(url || '')) return;

  const runJs = opts.runJs !== false;

  const old = Array.isArray(tab.cssKeys) ? tab.cssKeys : [];
  tab.cssKeys = [];
  for (const k of old) {
    try { wc.removeInsertedCSS(k).catch(() => {}); } catch { /* ignore */ }
  }

  const gen = (tab.cssGen = (tab.cssGen || 0) + 1);
  const stillValid = () => !tab.hibernated && tab.view && tab.view.webContents === wc && !wc.isDestroyed() && tab.cssGen === gen;

  const addCss = (text) => {
    if (!text || !text.trim()) return;
    wc.insertCSS(text, { cssOrigin: 'user' }).then((k) => {
      if (!stillValid()) {
        try { wc.removeInsertedCSS(k).catch(() => {}); } catch { /* ignore */ }
        return;
      }
      tab.cssKeys.push(k);
    }).catch(() => {});
  };

  const cssCache = new Map();

  // 1) конструктор стилей CSS
  for (const rule of data.extensions.cssRules) {
    if (!rule || rule.enabled === false || !rule.css || !rule.css.trim()) continue;
    if (!extensions.matchesAny(rule.matches, url)) continue;
    addCss(rule.css);
  }

  // 2) установленные расширения (manifest.json → content_scripts)
  for (const ext of folderExtensions) {
    if (!extEnabled(ext)) continue;
    const jsSources = [];
    for (const cs of ext.contentScripts) {
      if (!extensions.matchesAny(cs.matches, url)) continue;
      if (extensions.isExcluded(cs.excludeMatches, url)) continue;
      for (const f of cs.css) addCss(readExtensionCss(f, cssCache));
      if (runJs) {
        for (const f of cs.js) {
          const code = readTextFile(f);
          if (code && code.trim()) jsSources.push({ code, url: pathToFileURL(f).toString() });
        }
      }
    }
    if (runJs && jsSources.length) {
      const worldId = extWorldId(ext);
      try {
        wc.executeJavaScriptInIsolatedWorld(worldId, [{ code: buildExtBootstrap(ext) }, ...jsSources], true).catch(() => {});
      } catch { /* ignore */ }
    }
  }
}

/** Переприменяет CSS на всех открытых вкладках без перезагрузки страниц. */
function reinjectCssAllTabs() {
  for (const t of tabs) {
    if (t.hibernated || !t.view) continue;
    injectForTab(t, { runJs: false }).catch(() => {});
  }
}

function normalizeRuleMatches(input) {
  let raw;
  if (Array.isArray(input)) raw = input.map(x => String(x));
  else raw = String(input || '').split(/[\s,;]+/);
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    const n = extensions.normalizePattern(item);
    if (!n || seen.has(n)) continue;
    seen.add(n);
    out.push(n);
  }
  return out;
}

async function installExtensionFromDialog() {
  if (!win || win.isDestroyed()) return { ok: false, error: 'Окно недоступно' };
  let picked;
  try {
    picked = await dialog.showOpenDialog(win, {
      title: 'Выберите папку расширения (внутри должен быть manifest.json)',
      buttonLabel: 'Установить',
      properties: ['openDirectory']
    });
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
  if (picked.canceled || !picked.filePaths || !picked.filePaths[0]) return { ok: false, canceled: true };
  try {
    const ext = extensions.installFromFolder(picked.filePaths[0], extRoot());
    data.extensions.disabled = data.extensions.disabled.filter(id => id !== ext.id);
    saveData();
    loadFolderExtensions();
    syncExtBackgrounds();
    reinjectCssAllTabs();
    pushInternalState();
    const installed = extById(ext.id) || ext;
    broadcastAllExtEvent('management.onInstalled', [{ id: extRuntimeId(installed), name: installed.name, version: installed.version, enabled: true }]);
    return { ok: true, id: ext.id, name: ext.name, state: extState() };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

async function installExtensionFromStore(input) {
  let parsed;
  try { parsed = extensions.parseStoreInput(input); } catch { parsed = null; }
  if (!parsed) {
    return {
      ok: false,
      error: 'Не удалось распознать ссылку или ID расширения. Вставьте адрес вида https://chromewebstore.google.com/detail/.../<ID> или сам ID (32 буквы a–p).'
    };
  }
  const extId = 'ext_cws' + parsed.id;
  try {
    const downloaded = await extensions.downloadFromStore(parsed.id);
    const ext = extensions.installFromBuffer(downloaded.buffer, extRoot(), {
      id: extId,
      source: 'store',
      storeId: parsed.id
    });
    data.extensions.disabled = data.extensions.disabled.filter(id => id !== ext.id);
    saveData();
    loadFolderExtensions();
    syncExtBackgrounds();
    reinjectCssAllTabs();
    pushInternalState();
    const installed = extById(ext.id) || ext;
    broadcastAllExtEvent('management.onInstalled', [{ id: extRuntimeId(installed), name: installed.name, version: installed.version, enabled: true }]);
    return {
      ok: true,
      name: ext.name,
      version: ext.version,
      contentCount: ext.cssCount + ext.jsCount,
      warnings: ext.warnings || [],
      state: extState()
    };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

function removeExtensionById(id) {
  const extId = String(id || '');
  if (!/^ext_[a-z0-9]+$/i.test(extId)) return { ok: false, error: 'Неверный идентификатор расширения' };
  try {
    fs.rmSync(path.join(extRoot(), extId), { recursive: true, force: true });
    data.extensions.disabled = data.extensions.disabled.filter(x => x !== extId);
    if (data.extensions.storage && typeof data.extensions.storage === 'object') delete data.extensions.storage[extId];
    if (extPageExtId === extId) closeExtPageWin();
    stopExtBackground(extId);
    stopExtOffscreen(extId);
    extClearProxyFor(extId);
    extAlarms.delete(extId);
    extListenerEvents.delete(extId);
    extStorageSession.delete(extId);
    saveData();
    loadFolderExtensions();
    reinjectCssAllTabs();
    pushInternalState();
    broadcastAllExtEvent('management.onUninstalled', [{ id: extId }]);
    return { ok: true, state: extState() };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

function setExtensionEnabled(id, enabled) {
  const extId = String(id || '');
  if (!/^ext_[a-z0-9]+$/i.test(extId)) return { ok: false, error: 'Неверный идентификатор расширения' };
  const list = data.extensions.disabled.filter(x => x !== extId);
  if (enabled === false) list.push(extId);
  data.extensions.disabled = list;
  saveData();
  if (enabled === false) {
    stopExtBackground(extId);
    stopExtOffscreen(extId);
    extClearProxyFor(extId);
    for (const k of [...(extAlarms.get(extId) ? extAlarms.get(extId).keys() : [])]) extAlarmClear(extId, k);
  } else {
    syncExtBackgrounds();
  }
  reinjectCssAllTabs();
  pushInternalState();
  const ext = extById(extId);
  if (ext) broadcastAllExtEvent(enabled === false ? 'management.onDisabled' : 'management.onEnabled', [{ id: extRuntimeId(ext), name: ext.name, version: ext.version, enabled: enabled !== false }]);
  return { ok: true, state: extState() };
}

function openExtensionsPage(tabName, site) {
  const opts = {};
  if (site) opts.site = String(site);
  if (tabName) opts.tabName = String(tabName);
  createTab(EXTENSIONS, true, opts);
}

/* --------------------------------------------------- settings / internal */

function internalState() {
  return {
    settings: { ...data.settings },
    theme: data.theme,
    background: data.background,
    customBackground: data.customBackground || '',
    memory: {
      usedMb: currentMemoryMb(),
      limitMb: Number(data.settings.memLimitMb) || 500,
      guard: data.settings.memGuard !== false,
      processes: (() => { try { return app.getAppMetrics().length; } catch { return 0; } })()
    },
    stats: {
      tabs: tabs.length,
      sleeping: tabs.filter(t => t.hibernated).length,
      sleptTotal
    },
    counts: {
      bookmarks: data.bookmarks.length,
      history: data.history.length,
      passwords: data.passwords.length
    },
    bookmarks: data.bookmarks.map(b => ({ title: b.title, url: b.url, folder: b.folder || '' })),
    history: data.history.slice(0, 300).map(h => ({ url: h.url, title: h.title, visitedAt: h.visitedAt })),
    passwords: data.passwords.map(p => ({ origin: p.origin, username: p.username || '', encrypted: p.secret?.v === 2 || p.secret?.v === 1 }))
  };
}

function pushInternalState() {
  const st = internalState();
  for (const t of tabs) {
    if (t.hibernated || !t.view) continue;
    const wc = t.view.webContents;
    if (wc.isDestroyed()) continue;
    const page = localUiPage(wc.getURL());
    if (page === 'settings' || page === 'extensions') wc.send('internal:state-changed', st);
  }
  pushExtPopup();
}

/* -------------------------------------------------------------------- ipc */

ipcMain.on('ui:ready', () => {
  broadcast();
  broadcastBookmarks();
  push('theme:update', data.theme);
  push('downloads:update', downloadsPayload());
});

ipcMain.on('ui:chrome-height', (_e, h) => {
  if (typeof h !== 'number' || !isFinite(h)) return;
  chromeHeight = Math.max(0, Math.round(h));
  layout();
});

function siteOfTab(tab) {
  if (!tab) return '';
  const url = (tab.view && tab.view.webContents && !tab.view.webContents.isDestroyed() && tab.view.webContents.getURL()) || tab.url || '';
  try { return /^https?:\/\//i.test(url) ? new URL(url).hostname.replace(/^www\./i, '') : ''; } catch { return ''; }
}

ipcMain.on('tabs:create', (_e, url, background) => {
  const target = url || NEWTAB;
  const opts = target === EXTENSIONS ? { site: siteOfTab(activeTab()) } : {};
  createTab(target, !background, opts);
});

ipcMain.on('tabs:close', (_e, id) => closeTab(id));

ipcMain.on('tabs:activate', (_e, id) => activateTab(id));

ipcMain.on('nav:go', (_e, input) => navigate(activeTab(), input));

ipcMain.on('nav:focus-page', () => activeTab()?.view?.webContents.focus());

ipcMain.on('nav:action', (_e, action) => {
  const tab = activeTab();
  const wc = tab?.view?.webContents;
  if (!wc) return;
  switch (action) {
    case 'back': goBack(); break;
    case 'forward': goForward(); break;
    case 'reload': wc.reload(); break;
    case 'hardReload': wc.reloadIgnoringCache(); break;
    case 'stop': wc.stop(); break;
    case 'home': loadInto(wc, NEWTAB, tab); break;
    case 'zoomin': zoomBy(0.5); break;
    case 'zoomout': zoomBy(-0.5); break;
    case 'zoomreset': wc.setZoomLevel(0); break;
  }
});

ipcMain.on('win:minimize', () => win?.minimize());
ipcMain.on('win:maximize', () => (win?.isMaximized() ? win.unmaximize() : win?.maximize()));
ipcMain.on('win:close', () => win?.close());

ipcMain.handle('newtab:links', () => ({ links: data.quickLinks, engine: data.engine }));

/* ------------------------------------------------------ onboarding flow */

function onboardingInfo() {
  return {
    version: onboardingVersion(),
    theme: data.theme,
    background: data.background,
    engine: data.engine,
    bookmarksBar: data.settings.bookmarksBar !== false
  };
}

function applyOnboardingPatch(patch) {
  const p = patch && typeof patch === 'object' ? patch : {};
  if (typeof p.theme === 'string' && THEMES.isValid(p.theme)) setTheme(p.theme);
  if (typeof p.background === 'string') setBackground(p.background);
  if (typeof p.engine === 'string' && ENGINE_URLS[p.engine]) setEngine(p.engine);
  if (typeof p.bookmarksBar === 'boolean') {
    data.settings.bookmarksBar = p.bookmarksBar;
    saveData();
    broadcastBookmarks();
    pushInternalState();
  }
  return onboardingInfo();
}

ipcMain.handle('onboarding:info', (e) => (isInternalSender(e) ? onboardingInfo() : null));

ipcMain.handle('onboarding:apply', (e, patch) => (isInternalSender(e) ? applyOnboardingPatch(patch) : null));

ipcMain.handle('onboarding:finish', (e, payload) => {
  if (!isInternalSender(e)) return null;
  const p = payload && typeof payload === 'object' ? payload : {};
  const provider = typeof p.provider === 'string' && ONBOARDING_PROVIDERS[p.provider] ? p.provider : '';
  data.onboarding = {
    version: onboardingVersion(),
    done: true,
    completedAt: Date.now(),
    provider: provider || 'skip'
  };
  saveData();
  const tab = tabs.find(t => isOnboardingTab(t));
  const only = !!(tab && tabs.length === 1);
  const target = provider ? ONBOARDING_PROVIDERS[provider] : NEWTAB;
  if (tab && only) {
    tab.loading = !!provider;
    tab.url = target;
    tab.title = defaultTitle(target);
    tab.favicon = faviconForUrl(target);
    broadcast();
    navigate(tab, target);
  } else if (tab) {
    closeTab(tab.id);
    if (provider) createTab(ONBOARDING_PROVIDERS[provider], true);
  } else if (provider) {
    createTab(ONBOARDING_PROVIDERS[provider], true);
  }
  return { ok: true, provider: provider || 'skip' };
});

/* ---------------------------------------------------- subscription plans */

function subscriptionState() {
  data.subscription = normalizeSubscription(data.subscription);
  const sub = data.subscription;
  const developer = isDeveloperProfile();
  const tier = developer ? sub.tier : 'free';
  return {
    tier,
    name: (SUBSCRIPTION_TIERS[tier] || SUBSCRIPTION_TIERS.free).name,
    activatedAt: developer ? sub.activatedAt : 0,
    version: app.getVersion(),
    developer
  };
}

ipcMain.handle('plans:state', (e) => (isInternalSender(e) ? subscriptionState() : null));

ipcMain.handle('plans:set', (e, tier) => {
  if (!isInternalSender(e)) return null;
  if (!isDeveloperProfile()) return { ok: false, error: 'Тарифы доступны только разработчику Клевера' };
  const next = typeof tier === 'string' && SUBSCRIPTION_TIERS[tier] ? tier : '';
  if (!next) return { ok: false, error: 'Неизвестный тариф' };
  data.subscription = { tier: next, activatedAt: Date.now() };
  saveData();
  const state = subscriptionState();
  if (menuWin && !menuWin.isDestroyed()) menuWin.webContents.send('plans:update', state);
  return { ok: true, ...state };
});

/* ---------------------------------------------------------- auto-update */

function updateStatePayload() {
  if (updateController) return updateController.getState();
  return {
    status: 'idle',
    currentVersion: app.getVersion(),
    latestVersion: '',
    releaseUrl: '',
    notes: '',
    publishedAt: '',
    progress: 0,
    downloadedBytes: 0,
    totalBytes: 0,
    error: '',
    assetName: '',
    checkedAt: 0,
    canInstall: !!app.isPackaged
  };
}

function broadcastUpdateState(state) {
  const payload = state || updateStatePayload();
  if (menuWin && !menuWin.isDestroyed()) menuWin.webContents.send('update:state', payload);
  for (const t of tabs) {
    if (t.hibernated || !t.view) continue;
    try {
      const u = t.view.webContents.getURL();
      const page = localUiPage(u);
      if (page === 'plans' || page === 'about' || page === 'menu') t.view.webContents.send('update:state', payload);
    } catch { /* ignore */ }
  }
}

function initUpdater() {
  try {
    updateController = new updater.UpdateController({
      currentVersion: app.getVersion(),
      isPackaged: app.isPackaged,
      execPath: process.execPath,
      appPath: app.getAppPath(),
      onState: (state) => broadcastUpdateState(state)
    });
    setTimeout(() => {
      if (updateController) updateController.check({ auto: true }).catch(() => {});
    }, 3500);
    updateCheckTimer = setInterval(() => {
      if (updateController) updateController.check({ auto: true }).catch(() => {});
    }, 4 * 60 * 60 * 1000);
  } catch { /* ignore */ }
}

ipcMain.handle('update:state', (e) => (isInternalSender(e) ? updateStatePayload() : null));

ipcMain.handle('update:check', async (e) => {
  if (!isInternalSender(e)) return null;
  if (!updateController) return updateStatePayload();
  return updateController.check({ auto: false });
});

ipcMain.handle('update:install', async (e) => {
  if (!isInternalSender(e)) return null;
  if (!updateController) return { ok: false, error: 'Автообновление не инициализировано' };
  const res = await updateController.install();
  if (res && res.ok) {
    broadcastUpdateState(updateController.getState());
    setTimeout(() => {
      quitting = true;
      app.quit();
    }, 900);
  }
  return res;
});

/* --------------------------------------------------------- internal pages */

ipcMain.handle('internal:state', (e) => (isInternalSender(e) ? internalState() : null));

ipcMain.handle('internal:set-settings', (e, patch) => {
  if (!isInternalSender(e)) return null;
  const s = data.settings;
  const p = patch && typeof patch === 'object' ? patch : {};

  if (typeof p.theme === 'string' && THEMES.isValid(p.theme)) setTheme(p.theme);
  if (typeof p.customBackground === 'string') setCustomBackground(p.customBackground);
  if (typeof p.background === 'string' && p.background !== data.background) setBackground(p.background);
  if (typeof p.optimize === 'boolean') s.optimize = p.optimize;
  if (typeof p.bookmarksBar === 'boolean') {
    s.bookmarksBar = p.bookmarksBar;
    broadcastBookmarks();
  }
  if (p.optimizeAfterMin !== undefined && OPTIMIZE_TIMES.includes(Number(p.optimizeAfterMin))) {
    s.optimizeAfterMin = Number(p.optimizeAfterMin);
  }
  if (p.optimizeMinTabs !== undefined && OPTIMIZE_COUNTS.includes(Number(p.optimizeMinTabs))) {
    s.optimizeMinTabs = Number(p.optimizeMinTabs);
  }
  if (typeof p.memGuard === 'boolean') s.memGuard = p.memGuard;
  if (p.memLimitMb !== undefined && MEM_LIMITS.includes(Number(p.memLimitMb))) {
    s.memLimitMb = Number(p.memLimitMb);
  }
  saveData();
  runOptimization();
  pushInternalState();
  return internalState();
});

ipcMain.handle('internal:mem-stats', (e) => {
  if (!isInternalSender(e)) return null;
  let processes = 0;
  try { processes = app.getAppMetrics().length; } catch { /* ignore */ }
  return {
    usedMb: memoryUsageMb(),
    limitMb: Number(data.settings.memLimitMb) || 500,
    guard: data.settings.memGuard !== false,
    processes,
    tabs: tabs.length,
    sleeping: tabs.filter(t => t.hibernated).length,
    sleptTotal
  };
});

ipcMain.handle('internal:free-memory', (e) => {
  if (!isInternalSender(e)) return null;
  const freed = hibernateAllBackground();
  return { ...internalState(), freed };
});

ipcMain.on('internal:open', (e, url) => {
  if (!isInternalSender(e)) return;
  const tab = tabs.find(t => t.view && t.view.webContents.id === e.sender.id);
  if (!tab) return;
  const u = String(url || '');
  if (!/^https?:\/\//i.test(u)) return;
  const wc = tab.view.webContents;
  wc.loadURL(u).catch(() => {});
  wc.focus();
});

/* --------------------------------------------------------- extensions ipc */

ipcMain.handle('ext:state', (e) => (isInternalSender(e) ? extState() : null));

ipcMain.handle('ext:open-dialog', async (e) => {
  if (!isInternalSender(e)) return null;
  return installExtensionFromDialog();
});

ipcMain.handle('ext:install-store', async (e, input) => {
  if (!isInternalSender(e)) return null;
  return installExtensionFromStore(String(input || ''));
});

ipcMain.handle('ext:open-store', (e, input) => {
  if (!isInternalSender(e)) return null;
  const parsed = extensions.parseStoreInput(String(input || ''));
  createTab(parsed ? parsed.url : 'https://chromewebstore.google.com/', true);
  return true;
});

ipcMain.handle('ext:store-status', (e) => {
  if (!isStoreSender(e.sender)) return null;
  let parsed = null;
  try { parsed = extensions.parseStoreInput(e.sender.getURL()); } catch { parsed = null; }
  if (!parsed) return { installed: false };
  const extId = 'ext_cws' + parsed.id;
  const ext = folderExtensions.find(x => x.id === extId);
  return ext ? { installed: true, enabled: extEnabled(ext), name: ext.name } : { installed: false };
});

ipcMain.handle('ext:install-from-page', async (e, input) => {
  if (!isStoreSender(e.sender)) return { ok: false, error: 'Установка доступна только на страницах Chrome Web Store' };
  let parsed = null;
  try { parsed = extensions.parseStoreInput(e.sender.getURL()); } catch { parsed = null; }
  if (!parsed) {
    try { parsed = extensions.parseStoreInput(String(input || '')); } catch { parsed = null; }
  }
  if (!parsed) return { ok: false, error: 'Не удалось определить расширение на странице' };
  const res = await installExtensionFromStore(parsed.id);
  if (res && res.ok) {
    push('toast', { text: `Расширение «${res.name}» установлено в Клевер` });
    // показываем компактное окно расширения с разрешениями и меню
    try { openExtWin({ extId: 'ext_cws' + parsed.id, anchor: null }); } catch { /* ignore */ }
  }
  return res;
});

ipcMain.on('ext:store-manage', (e) => {
  if (!isStoreSender(e.sender) && !isInternalSender(e) && !isExtPopupSender(e)) return;
  let extId = '';
  if (isStoreSender(e.sender)) {
    try {
      const parsed = extensions.parseStoreInput(e.sender.getURL());
      if (parsed) extId = 'ext_cws' + parsed.id;
    } catch { /* ignore */ }
  }
  if (extWin && !extWin.isDestroyed()) {
    if (!extId || extFocusId === extId) { closeExtWin(); return; }
    extFocusId = extId;
    pushExtPopup();
    return;
  }
  openExtWin({ extId, anchor: null });
});

ipcMain.on('ext:storage-set', (e, rawExtId, rawStorage) => {
  try {
    const extId = String(rawExtId || '');
    if (!/^ext_[a-z0-9]+$/i.test(extId)) return;
    const ext = folderExtensions.find(x => x.id === extId);
    if (!ext) return;
    if (!e.sender || e.sender.isDestroyed()) return;
    let url = '';
    try { url = e.sender.getURL(); } catch { url = ''; }
    if (!/^https?:\/\//i.test(url || '')) return;
    if (!extensions.matchesAny(ext.matches, url)) return;
    const clean = (o) => (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
    const storage = {
      local: clean(rawStorage && rawStorage.local),
      sync: clean(rawStorage && rawStorage.sync)
    };
    let serialized = '';
    try { serialized = JSON.stringify(storage); } catch { return; }
    if (serialized.length > 6 * 1024 * 1024) return; // ограничение хранилища расширения
    const prev = extStorageAreas(extId);
    if (!data.extensions.storage || typeof data.extensions.storage !== 'object') data.extensions.storage = {};
    data.extensions.storage[extId] = storage;
    saveData();
    for (const areaName of ['local', 'sync']) {
      const changes = {};
      const oldBag = prev[areaName] || {};
      const newBag = storage[areaName] || {};
      for (const k of new Set([...Object.keys(oldBag), ...Object.keys(newBag)])) {
        if (JSON.stringify(oldBag[k]) !== JSON.stringify(newBag[k])) {
          changes[k] = { oldValue: oldBag[k], newValue: newBag[k] };
        }
      }
      if (Object.keys(changes).length) broadcastExtEvent(extId, 'storage.onChanged', [changes, areaName], e.sender);
    }
    syncExtStorageToTabs(ext, e.sender);
    if (extPageWin && !extPageWin.isDestroyed() && extPageExtId === extId) {
      try { extPageWin.webContents.send('extpage:storage-sync', storage); } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
});

ipcMain.on('extpop:open-popup', (e, id) => {
  if (!isExtPopupSender(e)) return;
  const ext = folderExtensions.find(x => x.id === String(id || ''));
  if (!ext) return;
  const page = ext.popup || extOptionsPage(ext);
  if (!page) return;
  const at = extWin && !extWin.isDestroyed() ? extWin.getBounds() : null;
  closeExtWin();
  openExtPageWin(ext, at, page);
});

ipcMain.handle('ext:remove-folder', (e, id) => {
  if (!isInternalSender(e)) return null;
  return removeExtensionById(String(id || ''));
});

ipcMain.handle('ext:toggle-folder', (e, id, enabled) => {
  if (!isInternalSender(e)) return null;
  return setExtensionEnabled(String(id || ''), enabled !== false);
});

ipcMain.handle('ext:save-rule', (e, rule) => {
  if (!isInternalSender(e)) return null;
  try {
    const p = rule && typeof rule === 'object' ? rule : {};
    const css = String(p.css == null ? '' : p.css);
    if (css.length > 200000) return { ok: false, error: 'CSS слишком большой (больше 200 КБ)' };
    const matches = normalizeRuleMatches(p.matches);
    if (!matches.length) return { ok: false, error: 'Укажите хотя бы один сайт (например, example.com)' };
    const id = p.id && /^css_[a-z0-9]+$/i.test(String(p.id))
      ? String(p.id)
      : 'css_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const item = {
      id,
      name: String(p.name || '').trim().slice(0, 120) || 'Мой стиль',
      matches,
      css,
      enabled: p.enabled !== false,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    const idx = data.extensions.cssRules.findIndex(r => r.id === id);
    if (idx === -1) data.extensions.cssRules.push(item);
    else {
      item.createdAt = data.extensions.cssRules[idx].createdAt || item.createdAt;
      data.extensions.cssRules[idx] = item;
    }
    saveData();
    reinjectCssAllTabs();
    pushInternalState();
    return { ok: true, id, state: extState() };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

ipcMain.handle('ext:delete-rule', (e, id) => {
  if (!isInternalSender(e)) return null;
  data.extensions.cssRules = data.extensions.cssRules.filter(r => r.id !== String(id || ''));
  saveData();
  reinjectCssAllTabs();
  pushInternalState();
  return { ok: true, state: extState() };
});

ipcMain.handle('ext:toggle-rule', (e, id, enabled) => {
  if (!isInternalSender(e)) return null;
  const rule = data.extensions.cssRules.find(r => r.id === String(id || ''));
  if (rule) {
    rule.enabled = enabled !== false;
    rule.updatedAt = Date.now();
    saveData();
    reinjectCssAllTabs();
    pushInternalState();
  }
  return { ok: true, state: extState() };
});

ipcMain.handle('ext:open', (e, site) => {
  if (!isInternalSender(e)) return null;
  const s = String(site || '').trim();
  createTab(EXTENSIONS, true, s ? { site: s } : {});
  return true;
});

ipcMain.handle('ext:open-current', (e) => {
  if (!isInternalSender(e)) return null;
  const tab = tabs.find(t => t.view && t.view.webContents.id === e.sender.id);
  const site = siteOfTab(tab);
  createTab(EXTENSIONS, true, site ? { site } : {});
  return true;
});

ipcMain.handle('ext:match', (e, url) => {
  if (!isInternalSender(e)) return null;
  if (!/^https?:\/\//i.test(String(url || ''))) return { usable: false, reason: 'Только для сайтов http:// и https://' };
  return { usable: true };
});

/* ------------------------------------------- среда выполнения расширений */

function extById(id) { return folderExtensions.find(x => x.id === String(id || '')) || null; }

function extContextsFor(extId) {
  const out = [];
  for (const ctx of extContexts.values()) {
    if (ctx && ctx.extId === extId && ctx.wc && !ctx.wc.isDestroyed()) out.push(ctx);
  }
  return out;
}

function extRegisterContext(wc, extId, kind) {
  if (!wc) return;
  extContexts.set(wc.id, { extId, kind, wc });
  wc.once('destroyed', () => {
    extContexts.delete(wc.id);
    for (const [pid, rec] of extPorts) {
      if (rec.origin === wc) {
        for (const t of rec.targets) { try { if (!t.isDestroyed()) t.send('extrt:port-disconnect', pid); } catch { /* ignore */ } }
        extPorts.delete(pid);
      } else if (rec.targets.has(wc)) {
        rec.targets.delete(wc);
        try { if (!rec.origin.isDestroyed()) rec.origin.send('extrt:port-disconnect', pid); } catch { /* ignore */ }
        if (!rec.targets.size) extPorts.delete(pid);
      }
    }
  });
}

function extInitInfo(meta) {
  if (!meta) return null;
  const ext = extById(meta.extId);
  if (!ext) return null;
  return {
    extId: ext.id,
    runtimeId: extRuntimeId(ext),
    manifest: ext.manifest || {},
    messages: extensions.readLocaleMessages(ext.dir, ['ru', 'en']),
    kind: meta.kind || 'page'
  };
}

function extVoiceSenderInfo(ctx) {
  let url = '';
  try { url = ctx.wc.getURL(); } catch { url = ''; }
  let origin = '';
  try { origin = new URL(url).origin === 'null' ? 'klever-ext://' + (extById(ctx.extId) ? extRuntimeId(extById(ctx.extId)) : '') : new URL(url).origin; } catch { origin = ''; }
  const sender = { id: extById(ctx.extId) ? extRuntimeId(extById(ctx.extId)) : '', url, origin };
  if (typeof ctx.tabId === 'number') sender.tab = { id: ctx.tabId, url, title: '' };
  return sender;
}

function extSendEvent(ctx, event, args) {
  try { if (ctx.wc && !ctx.wc.isDestroyed()) ctx.wc.send('extrt:event', { event, args: args || [] }); } catch { /* ignore */ }
}

function broadcastExtEvent(extId, event, args, exceptWc) {
  for (const ctx of extContextsFor(extId)) {
    if (exceptWc && ctx.wc === exceptWc) continue;
    extSendEvent(ctx, event, args);
  }
}

function broadcastAllExtEvent(event, args) {
  for (const ctx of extContexts.values()) extSendEvent(ctx, event, args);
}

/* ------------------------------------------- сообщения между контекстами */

function extDispatch(extId, targets, channel, buildPayload, timeoutMs) {
  return new Promise((resolve) => {
    const list = (targets || []).filter(c => c && c.wc && !c.wc.isDestroyed());
    if (!list.length) { resolve(undefined); return; }
    const reqId = 'r' + (++extReqSeq);
    let left = list.length;
    let settled = false;
    const finish = (responded, response) => {
      if (settled) return;
      if (responded) {
        settled = true;
        clearTimeout(timer);
        extPending.delete(reqId);
        resolve(response);
      } else {
        left--;
        if (left <= 0) {
          settled = true;
          clearTimeout(timer);
          extPending.delete(reqId);
          resolve(undefined);
        }
      }
    };
    const timer = setTimeout(() => {
      if (!settled) { settled = true; extPending.delete(reqId); resolve(undefined); }
    }, timeoutMs || 8000);
    extPending.set(reqId, finish);
    const payload = buildPayload(reqId);
    for (const t of list) {
      try { t.wc.send(channel, payload); } catch { finish(false, undefined); }
    }
  });
}

function extDispatchMessage(extId, senderCtx, message) {
  const targets = extContextsFor(extId).filter(c => c.kind !== 'content' && (!senderCtx || c.wc !== senderCtx.wc));
  const sender = senderCtx ? extVoiceSenderInfo(senderCtx) : { id: extById(extId) ? extRuntimeId(extById(extId)) : '' };
  return extDispatch(extId, targets, 'extrt:message', (reqId) => ({ reqId, message: message === undefined ? null : message, sender }), 8000);
}

async function extSendContentMessage(ext, tab, message) {
  if (!ext || !tab || !tab.view || tab.hibernated) return undefined;
  const wc = tab.view.webContents;
  if (!wc || wc.isDestroyed()) return undefined;
  const url = wc.getURL();
  if (!/^https?:\/\//i.test(url || '')) return undefined;
  if (!extensions.matchesAny(ext.matches, url)) return undefined;
  const sender = { id: extRuntimeId(ext), url: 'klever-ext://' + encodeURIComponent(extRuntimeId(ext)) + '/', tab: { id: tab.id, url, title: tab.title || '' } };
  const payload = JSON.stringify({ id: 'cm' + (++extReqSeq), message: message === undefined ? null : message, sender });
  const code = `(function(){
    var payload = ${payload};
    return new Promise(function(resolve){
      var done = false;
      var onReply = function(ev){
        try {
          var d = JSON.parse(ev.detail || '{}');
          if (!d || d.id !== payload.id) return;
          if (done) return; done = true;
          document.removeEventListener('klever-ext-runtime-reply', onReply);
          resolve(d.response);
        } catch (e) {}
      };
      document.addEventListener('klever-ext-runtime-reply', onReply);
      try { document.dispatchEvent(new CustomEvent('klever-ext-runtime-msg', { detail: JSON.stringify(payload) })); } catch (e) {}
      setTimeout(function(){ if (!done) { document.removeEventListener('klever-ext-runtime-reply', onReply); resolve(undefined); } }, 5000);
    });
  })()`;
  try { return await wc.executeJavaScriptInIsolatedWorld(extWorldId(ext), [{ code }], true); } catch { return undefined; }
}

/* ------------------------------------------------ хранилище расширений */

function extStorageAreas(extId) {
  const all = data.extensions && data.extensions.storage && typeof data.extensions.storage === 'object' ? data.extensions.storage : {};
  const cur = all[extId] && typeof all[extId] === 'object' ? all[extId] : {};
  const clean = (o) => (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
  return { local: clean(cur.local), sync: clean(cur.sync) };
}

function extAreaBag(extId, area) {
  if (area === 'session') {
    if (!extStorageSession.has(extId)) extStorageSession.set(extId, {});
    return extStorageSession.get(extId);
  }
  const areas = extStorageAreas(extId);
  return area === 'sync' ? areas.sync : areas.local;
}

function extStorageGet(extId, area, keys) {
  const bag = extAreaBag(extId, area);
  const has = (k) => Object.prototype.hasOwnProperty.call(bag, k);
  const clone = (v) => { try { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); } catch { return v; } };
  const out = {};
  if (keys == null) { for (const k of Object.keys(bag)) out[k] = clone(bag[k]); }
  else if (typeof keys === 'string') { if (has(keys)) out[keys] = clone(bag[keys]); }
  else if (Array.isArray(keys)) { for (const k of keys) if (has(k)) out[k] = clone(bag[k]); }
  else if (typeof keys === 'object') {
    for (const k of Object.keys(keys)) out[k] = has(k) ? clone(bag[k]) : clone(keys[k]);
  }
  return out;
}

function extStorageMutate(extId, area, items, mode) {
  const bag = extAreaBag(extId, area);
  const changes = {};
  const clone = (v) => { try { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); } catch { return v; } };
  const has = (k) => Object.prototype.hasOwnProperty.call(bag, k);
  const write = (k, nv) => {
    const oldValue = has(k) ? clone(bag[k]) : undefined;
    if (nv === undefined) delete bag[k]; else bag[k] = clone(nv);
    const newValue = has(k) ? clone(bag[k]) : undefined;
    if (JSON.stringify(oldValue) !== JSON.stringify(newValue) || oldValue === undefined !== (newValue === undefined)) {
      changes[k] = { oldValue, newValue };
    }
  };
  if (mode === 'set') {
    for (const k of Object.keys(items || {})) write(k, items[k]);
  } else if (mode === 'remove') {
    for (const k of (Array.isArray(items) ? items : [items])) write(String(k), undefined);
  } else if (mode === 'clear') {
    for (const k of Object.keys(bag)) write(k, undefined);
  }
  if (Object.keys(changes).length) {
    if (area !== 'session') {
      if (!data.extensions.storage || typeof data.extensions.storage !== 'object') data.extensions.storage = {};
      if (!data.extensions.storage[extId] || typeof data.extensions.storage[extId] !== 'object') data.extensions.storage[extId] = { local: {}, sync: {} };
      data.extensions.storage[extId][area] = bag;
      saveData();
      const ext = extById(extId);
      if (ext) syncExtStorageToTabs(ext, null);
    }
    broadcastExtEvent(extId, 'storage.onChanged', [changes, area]);
  }
}

/* ------------------------------------------------------ будильники (alarms) */

function extAlarmClear(extId, name) {
  const map = extAlarms.get(extId);
  if (!map) return false;
  const rec = map.get(String(name));
  if (!rec) return false;
  clearTimeout(rec.timer);
  map.delete(String(name));
  return true;
}

function extAlarmSchedule(extId, name, info) {
  const map = extAlarms.get(extId) || new Map();
  extAlarms.set(extId, map);
  const nm = String(name || '');
  const old = map.get(nm);
  if (old) clearTimeout(old.timer);
  const periodMs = Number(info && info.periodInMinutes) > 0 ? Number(info.periodInMinutes) * 60000 : 0;
  const now = Date.now();
  let when = info && Number(info.when) ? Number(info.when) : 0;
  const delay = info && Number(info.delayInMinutes) ? Number(info.delayInMinutes) * 60000 : 0;
  if (!when || when < now) when = now + (delay > 0 ? delay : periodMs);
  const alarmInfo = { name: nm, scheduledTime: when };
  if (periodMs) alarmInfo.periodInMinutes = periodMs / 60000;
  const fire = () => {
    const cur = map.get(nm);
    if (!cur) return;
    broadcastExtEvent(extId, 'alarms.onAlarm', [{ name: nm, scheduledTime: Date.now(), periodInMinutes: periodMs ? periodMs / 60000 : undefined }]);
    if (periodMs > 0 && map.has(nm)) {
      const next = map.get(nm);
      next.info = { ...next.info, scheduledTime: Date.now() + periodMs };
      next.timer = setTimeout(fire, periodMs);
    } else {
      map.delete(nm);
    }
  };
  const rec = { info: alarmInfo, periodMs, timer: setTimeout(fire, Math.max(0, when - now)) };
  map.set(nm, rec);
  void periodMs;
}

/* ------------------------------------------------------- прокси (proxy) */

function extProxyToElectron(value) {
  if (!value || typeof value !== 'object') return { mode: 'system' };
  const mode = String(value.mode || 'system');
  if (mode === 'direct') return { mode: 'direct' };
  if (mode === 'auto_detect') return { mode: 'auto_detect' };
  if (mode === 'system') return { mode: 'system' };
  if (mode === 'pac_script') {
    const pac = value.pacScript && typeof value.pacScript === 'object' ? value.pacScript : {};
    if (pac.url) return { pacScript: String(pac.url) };
    if (pac.data) {
      const b64 = Buffer.from(String(pac.data), 'utf8').toString('base64');
      return { pacScript: 'data:application/x-ns-proxy-autoconfig;base64,' + b64 };
    }
    return { mode: 'system' };
  }
  if (mode === 'fixed_servers') {
    const r = value.rules && typeof value.rules === 'object' ? value.rules : {};
    const fmt = (p) => {
      if (!p || !p.host) return '';
      const scheme = p.scheme || 'http';
      const port = Number(p.port) || (scheme === 'https' ? 443 : 80);
      return scheme + '://' + p.host + ':' + port;
    };
    const bypass = Array.isArray(r.bypassList) ? r.bypassList.join(';') : '';
    if (r.singleProxy && r.singleProxy.host) {
      return { proxyRules: fmt(r.singleProxy), proxyBypassRules: bypass };
    }
    const parts = [];
    if (r.proxyForHttp && r.proxyForHttp.host) parts.push('http=' + fmt(r.proxyForHttp));
    if (r.proxyForHttps && r.proxyForHttps.host) parts.push('https=' + fmt(r.proxyForHttps));
    if (r.proxyForFtp && r.proxyForFtp.host) parts.push('ftp=' + fmt(r.proxyForFtp));
    if (!parts.length) return { mode: 'system' };
    return { proxyRules: parts.join(';'), proxyBypassRules: bypass };
  }
  return { mode: 'system' };
}

async function extApplyProxy() {
  const ses = session.defaultSession;
  if (!ses) return;
  const cur = extProxyOwner ? extProxySettings.get(extProxyOwner) : null;
  const cfg = cur ? extProxyToElectron(cur.value) : { mode: 'system' };
  try { await ses.setProxy(cfg); } catch (e) { console.error('[klever ext] setProxy', e); }
  try { await ses.closeAllConnections(); } catch { /* ignore */ }
}

function extClearProxyFor(extId) {
  if (!extProxySettings.has(extId)) return;
  extProxySettings.delete(extId);
  if (extProxyOwner === extId) {
    extProxyOwner = '';
    extApplyProxy().catch(() => {});
  }
}

/* --------------------------------------------------- webRequest (login) */

function extAnyAuthListener() {
  for (const [extId, set] of extListenerEvents) {
    if (!set || !set.has('webRequest.onAuthRequired')) continue;
    const ext = extById(extId);
    if (ext && extEnabled(ext)) return extId;
  }
  return '';
}

function extHookLogin() {
  if (extLoginHooked) return;
  extLoginHooked = true;
  app.on('login', (event, _wc, details, authInfo, callback) => {
    const extId = extAnyAuthListener();
    if (!extId) return; // пусть стандартная обработка
    event.preventDefault();
    const d = details || {};
    const ai = authInfo || {};
    const chromeDetails = {
      requestId: 'auth_' + Date.now(),
      url: d.url || '',
      method: d.method || 'GET',
      scheme: ai.scheme || 'basic',
      host: ai.host || '',
      port: ai.port || 0,
      realm: ai.realm || '',
      isProxy: !!ai.isProxy,
      challenger: { host: ai.host || '', port: ai.port || 0 },
      statusLine: '',
      responseHeaders: [],
      tabId: -1
    };
    const targets = extContextsFor(extId).filter(c => c.kind !== 'content');
    const sender = { id: extRuntimeId(extById(extId)), url: 'klever-ext://' + encodeURIComponent(extRuntimeId(extById(extId))) + '/' };
    extDispatch(extId, targets, 'extrt:webrequest', (reqId) => ({ reqId, eventName: 'webRequest.onAuthRequired', details: chromeDetails, sender }), 7000)
      .then((resp) => {
        const creds = resp && resp.authCredentials;
        if (creds && creds.username != null) callback(String(creds.username), String(creds.password == null ? '' : creds.password));
        else callback();
      })
      .catch(() => callback());
  });
}

/* ------------------------------------------------- данные для chrome.tabs */

function extTabUrl(t) {
  if (!t) return '';
  if (t.hibernated) return t.url || '';
  try { return (t.view && t.view.webContents && t.view.webContents.getURL()) || t.url || ''; } catch { return t.url || ''; }
}

function extTabInfo(t, index) {
  const url = extTabUrl(t);
  return {
    id: Number(t.id) || 0,
    index: typeof index === 'number' ? index : Math.max(0, tabs.indexOf(t)),
    windowId: 1,
    active: t.id === activeId,
    highlighted: t.id === activeId,
    selected: t.id === activeId,
    pinned: false,
    url,
    title: t.title || url,
    status: t.hibernated ? 'unloaded' : 'complete',
    incognito: false,
    audible: false,
    discarded: !!t.hibernated,
    autoDiscardable: false
  };
}

function extFindTab(tabId) {
  const id = Number(tabId);
  return tabs.find(t => Number(t.id) === id) || null;
}

function extTabQuery(q) {
  const qi = q && typeof q === 'object' ? q : {};
  let list = tabs.map((t, i) => extTabInfo(t, i));
  if (qi.active === true) list = list.filter(x => x.active);
  if (qi.active === false) list = list.filter(x => !x.active);
  if (qi.discarded === true) list = list.filter(x => x.discarded);
  if (qi.discarded === false) list = list.filter(x => !x.discarded);
  if (qi.pinned === true) list = list.filter(x => x.pinned);
  if (qi.pinned === false) list = list.filter(x => !x.pinned);
  if (qi.title) {
    try {
      const re = qi.title.includes('*') ? new RegExp('^' + qi.title.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$') : null;
      list = list.filter(x => (re ? re.test(x.title || '') : x.title === qi.title));
    } catch { /* ignore */ }
  }
  if (qi.url) {
    let pats = Array.isArray(qi.url) ? qi.url : [qi.url];
    list = list.filter(x => pats.some((p) => {
      const s = String(p || '');
      if (!s) return false;
      try {
        if (s.includes('*')) return new RegExp('^' + s.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$').test(x.url || '');
        return x.url === s;
      } catch { return false; }
    }));
  }
  return list;
}

/* ------------------------------------------------------ cookies helpers */

function extCookieToChrome(c) {
  const ss = c.sameSite == null ? 'unspecified' : (typeof c.sameSite === 'string' ? c.sameSite : (c.sameSite === 1 ? 'no_restriction' : c.sameSite === 2 ? 'lax' : 'strict'));
  const sameSiteMap = { no_restriction: 'no_restriction', lax: 'lax', strict: 'strict', unspecified: 'unspecified', none: 'no_restriction' };
  return {
    name: c.name,
    value: c.value,
    domain: c.domain,
    hostOnly: !String(c.domain || '').startsWith('.'),
    path: c.path,
    secure: !!c.secure,
    httpOnly: !!c.httpOnly,
    sameSite: sameSiteMap[ss] || 'unspecified',
    session: !!c.session,
    expirationDate: c.expirationDate,
    storeId: '0'
  };
}

function extChromeToCookie(details) {
  const d = details && typeof details === 'object' ? details : {};
  let url = '';
  try { url = d.url ? new URL(String(d.url)) : null; } catch { url = null; }
  if (!d.name && !d.url) throw new Error('cookies.set: нужен url или domain');
  const out = {
    url: d.url || (d.secure ? 'https://' : 'http://') + String(d.domain || '').replace(/^\./, '') + (d.path || '/'),
    name: String(d.name || ''),
    value: String(d.value == null ? '' : d.value),
    domain: d.domain || (url ? url.hostname : undefined),
    path: d.path || (url ? url.pathname : '/'),
    secure: d.secure !== undefined ? !!d.secure : (url ? url.protocol === 'https:' : false),
    httpOnly: !!d.httpOnly
  };
  if (d.expirationDate) out.expirationDate = Number(d.expirationDate);
  if (d.sameSite) {
    const ssMap = { no_restriction: 'no_restriction', lax: 'lax', strict: 'strict', unsafe: 'unspecified', unspecified: 'unspecified' };
    const ssm = ssMap[String(d.sameSite)] || String(d.sameSite);
    if (ssm !== 'unspecified') out.sameSite = ssm;
  }
  return out;
}

/* --------------------------------------------------- фоновые страницы */

function stopExtOffscreen(extId) {
  const map = extOffscreenWins.get(extId);
  extOffscreenWins.delete(extId);
  if (!map) return;
  for (const w of map.values()) {
    try { if (w && !w.isDestroyed()) w.destroy(); } catch { /* ignore */ }
  }
  for (const [sid, rec] of [...extCaptureStreams]) { if (rec && rec.extId === extId) extCaptureStreams.delete(sid); }
  if (extPendingCapture && extPendingCapture.extId === extId) extPendingCapture = null;
}

function extOffscreenCreate(ext, options) {
  const opts = options && typeof options === 'object' ? options : {};
  let rel = String(opts.url || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!rel) throw new Error('offscreen.createDocument: не указан url');
  const root = path.resolve(ext.dir);
  const abs = path.resolve(root, rel);
  if (!insideExtDir(root, abs) || !fs.existsSync(abs)) throw new Error('Файл offscreen-страницы не найден: ' + rel);
  let map = extOffscreenWins.get(ext.id);
  if (!map) { map = new Map(); extOffscreenWins.set(ext.id, map); }
  if (map.has(rel)) { const old = map.get(rel); if (old && !old.isDestroyed()) return undefined; map.delete(rel); }
  const w = new BrowserWindow({
    show: false,
    width: 480,
    height: 360,
    skipTaskbar: true,
    webPreferences: {
      preload: path.join(ROOT, 'preload-extpage.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: false,
      backgroundThrottling: false
    }
  });
  map.set(rel, w);
  const wc = w.webContents;
  extRegisterContext(wc, ext.id, 'offscreen');
  wc.on('console-message', (_e, level, message, line, sourceId) => {
    if (level >= 2) console.log(`[ext ${ext.name} offscreen] ${message} (${sourceId || ''}:${line})`);
  });
  w.on('closed', () => {
    const m = extOffscreenWins.get(ext.id);
    if (m && m.get(rel) === w) m.delete(rel);
  });
  w.loadURL(extPopupUrl(ext, rel)).catch((e) => {
    console.error('[klever ext] offscreen не загрузился:', ext.name, rel, e && e.message);
  });
  return undefined;
}

function extHookDisplayMedia() {
  try {
    session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
      try {
        const frameUrl = (request && request.frame && request.frame.url) || '';
        const origin = String((request && request.securityOrigin) || '');
        if (!/^klever-ext:\/\//i.test(frameUrl) && !/^klever-ext:\/\//i.test(origin)) {
          callback(null);
          return;
        }
        const pending = extPendingCapture;
        extPendingCapture = null;
        if (!pending || Date.now() - pending.at > 15000) { callback(null); return; }
        const tab = extFindTab(pending.tabId);
        const targetWc = tab && tab.view && tab.view.webContents ? tab.view.webContents : null;
        if (!targetWc || targetWc.isDestroyed()) { callback(null); return; }
        // Захват видео и звука вкладки; локальное воспроизведение вкладки
        // глушится (enableLocalEcho=false), звук идёт через offscreen-страницу расширения.
        callback({ video: targetWc.mainFrame, audio: targetWc.mainFrame, enableLocalEcho: false });
      } catch (e) {
        console.error('[klever ext] display media:', e);
        try { callback(null); } catch { /* ignore */ }
      }
    });
  } catch (e) {
    console.error('[klever ext] setDisplayMediaRequestHandler:', e);
  }
}

function stopExtBackground(extId) {
  const w = extBgWins.get(extId);
  extBgWins.delete(extId);
  if (w && !w.isDestroyed()) {
    const wc = w.webContents;
    try { extContexts.delete(wc.id); } catch { /* ignore */ }
    try { w.destroy(); } catch { /* ignore */ }
  }
}

function startExtBackground(ext) {
  if (!ext) return;
  const hasScripts = Array.isArray(ext.backgroundFiles) && ext.backgroundFiles.length > 0;
  const hasPage = !!ext.backgroundPage;
  if (!hasScripts && !hasPage) return;
  if (!extEnabled(ext)) return;
  if (extBgWins.has(ext.id)) return;
  try {
    const w = new BrowserWindow({
      show: false,
      width: 420,
      height: 320,
      skipTaskbar: true,
      webPreferences: {
        preload: path.join(ROOT, 'preload-extbg.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        webSecurity: false,
        backgroundThrottling: false,
        additionalArguments: ['--klever-ext-id=' + ext.id]
      }
    });
    extBgWins.set(ext.id, w);
    const wc = w.webContents;
    extRegisterContext(wc, ext.id, 'background');
    wc.on('console-message', (_e, level, message, line, sourceId) => {
      if (level >= 2) console.log(`[ext ${ext.name}] ${message} (${sourceId || ''}:${line})`);
    });
    wc.on('render-process-gone', () => {
      if (extBgWins.get(ext.id) === w) {
        extBgWins.delete(ext.id);
        setTimeout(() => { try { startExtBackground(extById(ext.id) || ext); } catch { /* ignore */ } }, 1500);
      }
    });
    w.on('closed', () => { if (extBgWins.get(ext.id) === w) extBgWins.delete(ext.id); });
    const bgUrl = ext.backgroundPage
      ? extPopupUrl(ext, ext.backgroundPage)
      : 'klever-ext://' + encodeURIComponent(extRuntimeId(ext)) + '/__klever_bg__.html';
    w.loadURL(bgUrl).catch((e) => {
      console.error('[klever ext] фоновая страница не загрузилась:', ext.name, e && e.message);
    });
  } catch (e) {
    console.error('[klever ext] startExtBackground', e);
  }
}

function syncExtBackgrounds() {
  const wanted = new Set();
  for (const ext of folderExtensions) {
    if (extEnabled(ext) && ((Array.isArray(ext.backgroundFiles) && ext.backgroundFiles.length) || ext.backgroundPage)) wanted.add(ext.id);
  }
  for (const id of [...extBgWins.keys()]) {
    if (!wanted.has(id)) stopExtBackground(id);
  }
  for (const ext of folderExtensions) {
    if (wanted.has(ext.id) && !extBgWins.has(ext.id)) startExtBackground(ext);
  }
}

/* ---------------------------------------------------- обработчик вызовов */

async function extHandleCall(meta, api, method, args) {
  const ext = extById(meta.extId);
  if (!ext) throw new Error('Расширение не найдено');
  const a = Array.isArray(args) ? args : [];
  switch (api) {
    case 'storage': {
      const area = String(a[0] || 'local');
      if (method === 'get') return extStorageGet(ext.id, area, a[1]);
      if (method === 'set') { extStorageMutate(ext.id, area, a[1], 'set'); return undefined; }
      if (method === 'remove') { extStorageMutate(ext.id, area, a[1], 'remove'); return undefined; }
      if (method === 'clear') { extStorageMutate(ext.id, area, null, 'clear'); return undefined; }
      if (method === 'getBytesInUse') {
        const v = extStorageGet(ext.id, area, a[1]);
        return Buffer.byteLength(JSON.stringify(v || {}), 'utf8');
      }
      return undefined;
    }
    case 'alarms': {
      const map = extAlarms.get(ext.id) || new Map();
      const first = a[0];
      if (method === 'create') {
        let name = '';
        let info = {};
        if (typeof first === 'string') { name = first; info = a[1] && typeof a[1] === 'object' ? a[1] : {}; }
        else if (first && typeof first === 'object') { info = first; name = typeof first.name === 'string' ? first.name : ''; }
        extAlarmSchedule(ext.id, name, info);
        return undefined;
      }
      if (method === 'clear') { extAlarmClear(ext.id, typeof first === 'string' ? first : ''); return true; }
      if (method === 'clearAll') { for (const k of [...map.keys()]) extAlarmClear(ext.id, k); return true; }
      if (method === 'get') { const rec = map.get(typeof first === 'string' ? first : ''); return rec ? { ...rec.info } : undefined; }
      if (method === 'getAll') return [...map.values()].map(r => ({ ...r.info }));
      return undefined;
    }
    case 'proxy': {
      if (method === 'set') {
        const d = a[0] && typeof a[0] === 'object' ? a[0] : {};
        const value = d.value && typeof d.value === 'object' ? d.value : { mode: 'system' };
        extProxySettings.set(ext.id, { value, scope: d.scope || 'regular' });
        extProxyOwner = ext.id;
        await extApplyProxy();
        broadcastExtEvent(ext.id, 'proxy.onChange', [{ levelOfControl: 'controlled_by_this_extension', value }]);
        return undefined;
      }
      if (method === 'get') {
        const owned = extProxyOwner === ext.id && extProxySettings.has(ext.id);
        return { levelOfControl: owned ? 'controlled_by_this_extension' : 'not_controllable', value: owned ? extProxySettings.get(ext.id).value : { mode: 'system' } };
      }
      if (method === 'clear') {
        extProxySettings.delete(ext.id);
        if (extProxyOwner === ext.id) { extProxyOwner = ''; await extApplyProxy(); }
        broadcastExtEvent(ext.id, 'proxy.onChange', [{ levelOfControl: 'not_controllable', value: { mode: 'system' } }]);
        return undefined;
      }
      return undefined;
    }
    case 'tabs': {
      if (method === 'query') return extTabQuery(a[0]);
      if (method === 'get') { const t = extFindTab(a[0]); if (!t) throw new Error('Нет вкладки с id ' + a[0]); return extTabInfo(t); }
      if (method === 'create') {
        const o = a[0] && typeof a[0] === 'object' ? a[0] : {};
        let url = typeof o.url === 'string' && o.url ? o.url : NEWTAB;
        if (/^(klever-ext|chrome-extension):\/\//i.test(url)) {
          const m = /^[a-z-]+:\/\/[^/]+\/(.*)$/i.exec(url);
          if (m) url = 'klever-ext://' + encodeURIComponent(extRuntimeId(ext)) + '/' + m[1];
        }
        const tab = createTab(url, o.active !== false);
        return tab ? extTabInfo(tab) : undefined;
      }
      if (method === 'update') {
        const t = extFindTab(a[0]);
        if (!t) throw new Error('Нет вкладки с id ' + a[0]);
        const o = a[1] && typeof a[1] === 'object' ? a[1] : {};
        if (typeof o.url === 'string' && o.url) {
          if (/^(klever-ext|chrome-extension):\/\//i.test(o.url)) {
            const m = /^[a-z-]+:\/\/[^/]+\/(.*)$/i.exec(o.url);
            if (m) o.url = 'klever-ext://' + encodeURIComponent(extRuntimeId(ext)) + '/' + m[1];
            navigate(t, o.url);
          } else navigate(t, o.url);
        }
        if (o.active === true) activateTab(t.id);
        return extTabInfo(t);
      }
      if (method === 'reload') {
        const t = a[0] != null ? extFindTab(a[0]) : activeTab();
        if (t && t.view && !t.hibernated) t.view.webContents.reload();
        return undefined;
      }
      if (method === 'remove') {
        const ids = Array.isArray(a[0]) ? a[0].map(Number) : [Number(a[0])];
        for (const id of ids) { const t = extFindTab(id); if (t) closeTab(t.id); }
        return undefined;
      }
      if (method === 'sendMessage') {
        const t = extFindTab(a[0]);
        if (!t) return Promise.reject(new Error('Нет вкладки с id ' + a[0]));
        return await extSendContentMessage(ext, t, a[1]);
      }
      if (method === 'executeScript') {
        const d = a[0] && typeof a[0] === 'object' ? a[0] : {};
        const t = extFindTab(d.target && d.target.tabId);
        if (!t || !t.view || t.hibernated) return [];
        const wc = t.view.webContents;
        if (typeof d.func === 'function') {
          const code = '(' + d.func.toString() + ')(' + (Array.isArray(d.args) ? d.args.map(x => JSON.stringify(x)).join(',') : '') + ')';
          const result = await wc.executeJavaScript(code).catch(() => undefined);
          return [{ frameId: 0, result }];
        }
        if (Array.isArray(d.files)) {
          const out = [];
          for (const rel of d.files) {
            const abs = path.resolve(ext.dir, String(rel));
            if (!insideExtDir(ext.dir, abs)) continue;
            const code = readTextFile(abs);
            if (code) { const result = await wc.executeJavaScript(code).catch(() => undefined); out.push({ frameId: 0, result }); }
          }
          return out;
        }
        return [];
      }
      return undefined;
    }
    case 'windows': {
      const info = { id: 1, focused: true, top: 0, left: 0, width: 1280, height: 800, incognito: false, type: 'normal', state: 'normal', alwaysOnTop: false };
      if (method === 'getCurrent' || method === 'get') return info;
      if (method === 'getAll') return [info];
      if (method === 'update' || method === 'create') return info;
      return undefined;
    }
    case 'cookies': {
      const ses = session.defaultSession;
      if (method === 'get') {
        const d = a[0] || {};
        const filter = { url: d.url, name: d.name };
        const list = await ses.cookies.get(filter);
        return list.length ? extCookieToChrome(list[0]) : null;
      }
      if (method === 'getAll') {
        const d = a[0] || {};
        const filter = {};
        for (const k of ['url', 'name', 'domain', 'path', 'secure', 'session']) if (d[k] !== undefined) filter[k] = d[k];
        const list = await ses.cookies.get(filter);
        return list.map(extCookieToChrome);
      }
      if (method === 'set') {
        const cookie = extChromeToCookie(a[0]);
        await ses.cookies.set(cookie);
        return extCookieToChrome(await ses.cookies.get({ url: cookie.url, name: cookie.name }).then(l => l[0] || cookie));
      }
      if (method === 'remove') {
        const d = a[0] || {};
        await ses.cookies.remove(d.url, d.name);
        return undefined;
      }
      if (method === 'getAllCookieStores') return [{ id: '0', tabIds: tabs.map(t => Number(t.id) || 0) }];
      return undefined;
    }
    case 'management': {
      const toMgmt = (x) => ({
        id: extRuntimeId(x),
        name: x.name,
        shortName: x.name,
        description: x.description || '',
        version: x.version,
        enabled: extEnabled(x),
        mayDisable: true,
        type: 'extension',
        installType: x.id.startsWith('ext_cws') ? 'normal' : 'development',
        homepageUrl: '',
        permissions: Array.isArray(x.permissions) ? x.permissions : [],
        hostPermissions: Array.isArray(x.hostPermissions) ? x.hostPermissions : [],
        icons: []
      });
      if (method === 'getAll') return folderExtensions.map(toMgmt);
      if (method === 'get' || method === 'getSelf') {
        const want = method === 'getSelf' ? '.' : String(a[0] || '');
        const x = method === 'getSelf' ? ext : folderExtensions.find(f => extRuntimeId(f) === want || f.id === want);
        if (!x) return undefined;
        return toMgmt(x);
      }
      if (method === 'setEnabled') {
        const x = folderExtensions.find(f => extRuntimeId(f) === String(a[0]) || f.id === String(a[0]));
        if (x) setExtensionEnabled(x.id, a[1] !== false);
        return undefined;
      }
      if (method === 'uninstall') return undefined;
      return undefined;
    }
    case 'action': {
      const st = extActionState.get(ext.id) || { badgeText: '', badgeColor: '', title: ext.actionTitle || '' };
      extActionState.set(ext.id, st);
      const d = a[0] && typeof a[0] === 'object' ? a[0] : {};
      if (method === 'setBadgeText') { st.badgeText = String(d.text == null ? '' : d.text); return undefined; }
      if (method === 'getBadgeText') return st.badgeText;
      if (method === 'setBadgeBackgroundColor') { st.badgeColor = d.color; return undefined; }
      if (method === 'setTitle') { st.title = String(d.title || ''); return undefined; }
      if (method === 'getTitle') return st.title || ext.name;
      if (method === 'setIcon' || method === 'setBadgeTextColor' || method === 'setPopup' || method === 'enable' || method === 'disable') return undefined;
      if (method === 'getPopup') return ext.popup ? extPopupUrl(ext, ext.popup) : '';
      if (method === 'isEnabled') return true;
      if (method === 'openPopup') return undefined;
      return undefined;
    }
    case 'scripting': {
      const d = a[0] && typeof a[0] === 'object' ? a[0] : {};
      const tabId = d.target && d.target.tabId;
      const t = extFindTab(tabId);
      if (!t || !t.view || t.hibernated) return [];
      const wc = t.view.webContents;
      if (method === 'insertCSS') {
        let css = typeof d.css === 'string' ? d.css : '';
        if (Array.isArray(d.files)) for (const rel of d.files) { const abs = path.resolve(ext.dir, String(rel)); if (insideExtDir(ext.dir, abs)) css += '\n' + readTextFile(abs); }
        if (!css.trim()) return '';
        try { return await wc.insertCSS(css, { cssOrigin: 'user' }); } catch { return ''; }
      }
      if (method === 'removeCSS') { try { if (d.css) await wc.removeInsertedCSS(d.css); } catch { /* ignore */ } return undefined; }
      if (method === 'executeScript') {
        if (typeof d.func === 'function') {
          const code = '(' + d.func.toString() + ')(' + (Array.isArray(d.args) ? d.args.map(x => JSON.stringify(x)).join(',') : '') + ')';
          const result = await wc.executeJavaScript(code).catch(() => undefined);
          return [{ frameId: 0, result }];
        }
        if (Array.isArray(d.files)) {
          for (const rel of d.files) {
            const abs = path.resolve(ext.dir, String(rel));
            if (!insideExtDir(ext.dir, abs)) continue;
            const code = readTextFile(abs);
            if (code) await wc.executeJavaScript(code).catch(() => {});
          }
        }
        return [];
      }
      return undefined;
    }
    case 'notifications': {
      if (method === 'create') {
        const id = typeof a[0] === 'string' ? a[0] : (a[0] && a[0].id) || ('n' + Date.now());
        const o = (typeof a[0] === 'string' ? a[1] : a[0]) || {};
        try {
          const { Notification } = require('electron');
          if (Notification && Notification.isSupported()) {
            new Notification({ title: String(o.title || ext.name), body: String(o.message || '') }).show();
          }
        } catch { /* ignore */ }
        return id;
      }
      if (method === 'clear') return true;
      return undefined;
    }
    case 'offscreen': {
      if (method === 'createDocument') { extOffscreenCreate(ext, a[0]); return undefined; }
      if (method === 'closeDocument') { stopExtOffscreen(ext.id); return undefined; }
      if (method === 'hasDocument') {
        const m = extOffscreenWins.get(ext.id);
        return !!(m && [...m.values()].some(w => w && !w.isDestroyed()));
      }
      return undefined;
    }
    case 'tabCapture': {
      if (method === 'getMediaStreamId') {
        const d = a[0] && typeof a[0] === 'object' ? a[0] : {};
        let tabId = d.targetTabId != null ? d.targetTabId : d.consumerTabId;
        const tab = tabId != null ? extFindTab(tabId) : activeTab();
        if (!tab) throw new Error('tabCapture.getMediaStreamId: вкладка не найдена');
        const sid = 'klvtab:' + tab.id + ':' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
        extCaptureStreams.set(sid, { extId: ext.id, tabId: tab.id });
        if (extCaptureStreams.size > 200) { const first = extCaptureStreams.keys().next().value; extCaptureStreams.delete(first); }
        return sid;
      }
      if (method === 'getCapturedTabs') return [];
      if (method === 'capture') return undefined;
      return undefined;
    }
    case 'runtime': {
      if (method === 'getContexts') {
        const filter = a[0] && typeof a[0] === 'object' ? a[0] : {};
        const types = Array.isArray(filter.contextTypes) ? filter.contextTypes.map(String) : null;
        const docUrls = Array.isArray(filter.documentUrls) ? filter.documentUrls.map(String) : null;
        const out = [];
        for (const ctx of extContextsFor(ext.id)) {
          if (ctx.kind === 'content') continue;
          let documentUrl = '';
          try { documentUrl = ctx.wc.getURL(); } catch { documentUrl = ''; }
          const contextType = ctx.kind === 'background' ? 'BACKGROUND' : ctx.kind === 'offscreen' ? 'OFFSCREEN_DOCUMENT' : 'POPUP';
          if (types && !types.includes(contextType)) continue;
          if (docUrls && !docUrls.some((u) => u === documentUrl || documentUrl.split('?')[0] === u.split('?')[0])) continue;
          out.push({
            contextId: String(ctx.wc.id),
            contextType,
            documentUrl,
            documentOrigin: 'klever-ext://' + encodeURIComponent(extRuntimeId(ext)),
            extensionId: extRuntimeId(ext),
            frameId: 0,
            tabId: -1,
            windowId: -1,
            incognito: false
          });
        }
        return out;
      }
      if (method === 'openOptionsPage') {
        const page = extOptionsPage(ext) || ext.popup;
        if (page) createTab(extPopupUrl(ext, page), true);
        return undefined;
      }
      return undefined;
    }
    default:
      return undefined;
  }
}

/* ---------------------------------------------------------- IPC среды */

ipcMain.on('extrt:init', (e, requestedExtId) => {
  try {
    let meta = extContexts.get(e.sender.id) || null;
    if (!meta && requestedExtId) {
      const ext = extById(String(requestedExtId));
      if (ext) {
        meta = { extId: ext.id, kind: 'background', wc: e.sender };
        extRegisterContext(e.sender, ext.id, 'background');
      }
    }
    e.returnValue = meta ? extInitInfo(meta) : null;
  } catch { e.returnValue = null; }
});

ipcMain.handle('extrt:call', async (e, api, method, args) => {
  const meta = extContexts.get(e.sender.id);
  if (!meta) return { ok: false, error: 'Недоступно вне расширения' };
  try {
    const result = await extHandleCall(meta, String(api || ''), String(method || ''), Array.isArray(args) ? args : []);
    return { ok: true, result: result === undefined ? null : result };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

ipcMain.on('extrt:listener', (e, eventName, added) => {
  const meta = extContexts.get(e.sender.id);
  if (!meta) return;
  let set = extListenerEvents.get(meta.extId);
  if (!set) { set = new Set(); extListenerEvents.set(meta.extId, set); }
  if (added) set.add(String(eventName)); else {
    // событие могло остаться у другого контекста расширения
    let still = false;
    for (const ctx of extContextsFor(meta.extId)) {
      if (ctx.wc !== e.sender && ctx.wc && !ctx.wc.isDestroyed()) {
        // проверить наличие слушателя в другом контексте мы не можем — оставляем событие
        if (ctx.kind === 'background' || ctx.kind === 'page') { still = true; if (String(eventName) === 'webRequest.onAuthRequired') break; }
      }
    }
    if (String(eventName).startsWith('webRequest.') && still) { /* оставляем */ }
    else if (String(eventName) === 'webRequest.onAuthRequired') set.delete(String(eventName));
  }
});

ipcMain.handle('extrt:send-message', async (e, message) => {
  const meta = extContexts.get(e.sender.id);
  if (!meta) return { ok: false, error: 'Недоступно вне расширения' };
  try {
    const result = await extDispatchMessage(meta.extId, meta, message);
    return { ok: true, result: result === undefined ? null : result };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

ipcMain.handle('extrt:content-send', async (e, rawExtId, message) => {
  const tab = tabs.find(t => t.view && t.view.webContents && t.view.webContents.id === e.sender.id);
  const ext = extById(String(rawExtId || ''));
  if (!tab || !ext || !extEnabled(ext)) return { ok: false, error: 'Недоступно' };
  const url = extTabUrl(tab);
  if (!/^https?:\/\//i.test(url || '') || !extensions.matchesAny(ext.matches, url)) return { ok: false, error: 'Нет доступа к этой странице' };
  const meta = { extId: ext.id, kind: 'content', wc: e.sender, tabId: tab.id };
  const result = await extDispatchMessage(ext.id, meta, message);
  return { ok: true, result: result === undefined ? null : result };
});

ipcMain.on('extrt:dispatch-result', (_e, reqId, res) => {
  const fn = extPending.get(String(reqId));
  if (fn) fn(!!(res && res.responded), res && res.response);
});

ipcMain.on('extrt:connect', (e, portId, name) => {
  const meta = extContexts.get(e.sender.id);
  if (!meta) return;
  const pid = String(portId || '');
  const targets = extContextsFor(meta.extId).filter(c => c.wc !== e.sender && c.kind !== 'content');
  const rec = { origin: e.sender, targets: new Set(targets.map(t => t.wc)), name: String(name || '') };
  extPorts.set(pid, rec);
  const payload = { portId: pid, name: rec.name, sender: extVoiceSenderInfo(meta) };
  for (const t of targets) {
    try { t.wc.send('extrt:connect-incoming', payload); } catch { /* ignore */ }
  }
});

ipcMain.on('extrt:port-post', (e, portId, message) => {
  const rec = extPorts.get(String(portId));
  if (!rec) return;
  if (rec.origin === e.sender) {
    for (const t of rec.targets) { try { if (!t.isDestroyed()) t.send('extrt:port-message', String(portId), message); } catch { /* ignore */ } }
  } else if (rec.targets.has(e.sender)) {
    try { if (!rec.origin.isDestroyed()) rec.origin.send('extrt:port-message', String(portId), message); } catch { /* ignore */ }
  }
});

ipcMain.on('extrt:port-disconnect', (e, portId) => {
  const pid = String(portId || '');
  const rec = extPorts.get(pid);
  if (!rec) return;
  extPorts.delete(pid);
  if (rec.origin === e.sender) {
    for (const t of rec.targets) { try { if (!t.isDestroyed()) t.send('extrt:port-disconnect', pid); } catch { /* ignore */ } }
  } else {
    try { if (!rec.origin.isDestroyed()) rec.origin.send('extrt:port-disconnect', pid); } catch { /* ignore */ }
  }
});

ipcMain.handle('extrt:capture-request', (e, streamId) => {
  const meta = extContexts.get(e.sender.id);
  const sid = String(streamId || '');
  const ext = meta ? extById(meta.extId) : null;
  if (!meta || !ext) return { ok: false };
  if (meta.kind !== 'offscreen' && meta.kind !== 'background' && meta.kind !== 'page') return { ok: false };
  if (!extEnabled(ext)) return { ok: false };
  let rec = extCaptureStreams.get(sid);
  if (rec && rec.extId !== meta.extId) rec = null;
  // Некоторые расширения (например, Volume Master для Bass boost) передают
  // в chromeMediaSourceId просто tabId вместо потока из getMediaStreamId.
  if (!rec && /^\d+$/.test(sid) && Array.isArray(ext.permissions) && ext.permissions.includes('tabCapture')) {
    const tab = extFindTab(Number(sid));
    if (tab) rec = { extId: meta.extId, tabId: tab.id };
  }
  if (!rec) return { ok: false };
  extPendingCapture = { streamId: sid, extId: meta.extId, tabId: rec.tabId, at: Date.now() };
  return { ok: true, tabId: rec.tabId };
});

ipcMain.on('extrt:reload', (e) => {
  const meta = extContexts.get(e.sender.id);
  if (!meta) return;
  const ext = extById(meta.extId);
  if (!ext) return;
  stopExtBackground(ext.id);
  stopExtOffscreen(ext.id);
  setTimeout(() => { try { syncExtBackgrounds(); } catch { /* ignore */ } }, 120);
  if (extPageWin && !extPageWin.isDestroyed() && extPageExtId === ext.id) closeExtPageWin();
});

/* ---------------------------------------------------------------- themes ipc */

ipcMain.handle('theme:current', (e) => {
  const ok = (win && e.sender === win.webContents) || isInternalSender(e) ||
    (suggestWin && !suggestWin.isDestroyed() && e.sender === suggestWin.webContents);
  return ok ? data.theme : null;
});

/* -------------------------------------------------------------- downloads ipc */

ipcMain.handle('dl:state', (e) => (isInternalSender(e) ? downloadsPayload() : null));

ipcMain.handle('dl:pause', (e, id) => {
  if (!isInternalSender(e)) return null;
  const rec = findDownload(id);
  const item = activeDownloads.get(String(id || ''));
  if (rec && item) {
    try { item.pause(); } catch { /* ignore */ }
    rec.paused = true;
    rec.state = 'paused';
    rec.speed = 0;
    broadcastDownloads();
  }
  return { ok: !!rec, state: downloadsPayload() };
});

ipcMain.handle('dl:resume', (e, id) => {
  if (!isInternalSender(e)) return null;
  const rec = findDownload(id);
  const item = activeDownloads.get(String(id || ''));
  if (rec && item) {
    try { item.resume(); } catch { /* ignore */ }
    rec.paused = false;
    rec.state = 'progressing';
    broadcastDownloads();
  }
  return { ok: !!rec, state: downloadsPayload() };
});

ipcMain.handle('dl:cancel', (e, id) => {
  if (!isInternalSender(e)) return null;
  const item = activeDownloads.get(String(id || ''));
  const rec = findDownload(id);
  if (item) {
    try { item.cancel(); } catch { /* ignore */ }
  } else if (rec && (rec.state === 'progressing' || rec.state === 'paused')) {
    rec.state = 'cancelled';
    rec.paused = false;
    rec.finishedAt = Date.now();
    saveData();
    broadcastDownloads();
  }
  return { ok: true, state: downloadsPayload() };
});

ipcMain.handle('dl:remove', (e, id) => {
  if (!isInternalSender(e)) return null;
  const key = String(id || '');
  if (activeDownloads.has(key)) return { ok: false, error: 'Сначала отмените загрузку', state: downloadsPayload() };
  data.downloads = data.downloads.filter(d => d.id !== key);
  saveData();
  broadcastDownloads();
  return { ok: true, state: downloadsPayload() };
});

ipcMain.handle('dl:clear', (e) => {
  if (!isInternalSender(e)) return null;
  data.downloads = data.downloads.filter(d => activeDownloads.has(d.id) || d.state === 'progressing' || d.state === 'paused');
  saveData();
  broadcastDownloads();
  return { ok: true, state: downloadsPayload() };
});

ipcMain.handle('dl:open', async (e, id) => {
  if (!isInternalSender(e)) return null;
  const rec = findDownload(id);
  if (!rec || !rec.savePath) return { ok: false, error: 'Файл не найден' };
  if (rec.state !== 'completed' || !fs.existsSync(rec.savePath)) {
    push('toast', { text: 'Файл не найден на диске' });
    return { ok: false, error: 'Файл не найден' };
  }
  const err = await shell.openPath(rec.savePath);
  if (err) push('toast', { text: 'Не удалось открыть файл' });
  return { ok: !err };
});

ipcMain.handle('dl:show', (e, id) => {
  if (!isInternalSender(e)) return null;
  const rec = findDownload(id);
  if (!rec || !rec.savePath || !fs.existsSync(rec.savePath)) {
    push('toast', { text: 'Файл не найден на диске' });
    return { ok: false };
  }
  shell.showItemInFolder(rec.savePath);
  return { ok: true };
});

ipcMain.handle('dl:open-folder', async (e) => {
  if (!isInternalSender(e)) return null;
  try {
    const dir = app.getPath('downloads');
    fs.mkdirSync(dir, { recursive: true });
    await shell.openPath(dir);
    return { ok: true };
  } catch { return { ok: false }; }
});

ipcMain.handle('dl:retry', (e, id) => {
  if (!isInternalSender(e)) return null;
  const rec = findDownload(id);
  if (!rec || !rec.url) return { ok: false, error: 'Нет ссылки для повтора', state: downloadsPayload() };
  if (rec.state === 'progressing' || rec.state === 'paused' || activeDownloads.has(rec.id)) {
    return { ok: false, error: 'Загрузка уже идёт', state: downloadsPayload() };
  }
  data.downloads = data.downloads.filter(d => d.id !== rec.id);
  saveData();
  broadcastDownloads();
  try {
    session.defaultSession.downloadURL(rec.url);
    return { ok: true, state: downloadsPayload() };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err), state: downloadsPayload() };
  }
});

/* -------------------------------------------------------------- suggest ipc */

ipcMain.handle('suggest:query', async (e, raw) => {
  const ok = (win && e.sender === win.webContents) || isInternalSender(e);
  if (!ok) return { engine: data.engine, suggestions: [], local: [] };
  const q = String(raw || '').trim().slice(0, 200);
  const engine = ENGINE_URLS[data.engine] ? data.engine : 'google';
  if (!q) return { engine, suggestions: [], local: [] };
  const local = suggest.localMatches(data, q);
  let suggestions = [];
  try { suggestions = await suggest.fetchSuggestions(engine, q); } catch { suggestions = []; }
  return { engine, suggestions, local };
});

function ensureSuggestWin() {
  if (suggestWin && !suggestWin.isDestroyed()) return suggestWin;
  if (!win || win.isDestroyed()) return null;
  suggestWin = new BrowserWindow({
    width: 520,
    height: 120,
    parent: win,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    skipTaskbar: true,
    show: false,
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(ROOT, 'preload-suggest.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false
    }
  });
  suggestWin.webContents.once('did-finish-load', () => {
    if (!suggestWin || suggestWin.isDestroyed()) return;
    if (suggestPending) {
      const p = suggestPending;
      suggestPending = null;
      suggestWin.webContents.send('suggest:render', p);
    }
    if (suggestShowPending) {
      suggestShowPending = false;
      suggestWin.showInactive();
    }
  });
  suggestWin.loadFile(path.join(ROOT, 'ui', 'suggest.html'));
  suggestWin.on('closed', () => { suggestWin = null; suggestLast = null; suggestPending = null; suggestShowPending = false; });
  return suggestWin;
}

function hideSuggestWin() {
  suggestPending = null;
  suggestShowPending = false;
  if (suggestWin && !suggestWin.isDestroyed()) suggestWin.hide();
}

ipcMain.on('suggest:show', (e, p) => {
  if (!win || win.isDestroyed() || e.sender !== win.webContents) return;
  const rawItems = (p && Array.isArray(p.items)) ? p.items : [];
  if (!rawItems.length) { hideSuggestWin(); return; }
  const items = rawItems.slice(0, 10).map(x => ({
    kind: String((x && x.kind) || 'search'),
    text: String((x && x.text) || ''),
    sub: String((x && x.sub) || ''),
    value: String((x && x.value) || '')
  }));
  let index = Number.isInteger(p.index) ? p.index : 0;
  if (index < 0 || index >= items.length) index = 0;
  suggestLast = { items, index };
  const w = ensureSuggestWin();
  if (!w) return;
  const cb = win.getContentBounds();
  const width = Math.max(260, Math.min(920, Math.round(Number(p.width) || 520)));
  const height = Math.max(54, Math.min(420, items.length * 32 + 26));
  w.setBounds({
    x: Math.round(cb.x + (Number(p.x) || 0)),
    y: Math.round(cb.y + (Number(p.y) || 0)),
    width,
    height
  });
  const payload = { items, index, query: String(p.query || '') };
  if (w.webContents.isLoading()) {
    suggestPending = payload;
    suggestShowPending = true;
  } else {
    w.webContents.send('suggest:render', payload);
    if (!w.isVisible()) w.showInactive();
  }
});

ipcMain.on('suggest:hide', (e) => {
  if (win && e.sender === win.webContents) hideSuggestWin();
});

ipcMain.on('suggest:highlight', (e, index) => {
  if (!win || e.sender !== win.webContents) return;
  if (!suggestLast) return;
  const i = Number(index);
  if (!Number.isInteger(i)) return;
  suggestLast.index = i;
  if (suggestWin && !suggestWin.isDestroyed()) suggestWin.webContents.send('suggest:highlight', i);
});

ipcMain.on('suggest:size', (e, h) => {
  if (!suggestWin || suggestWin.isDestroyed() || e.sender !== suggestWin.webContents) return;
  if (typeof h !== 'number' || !isFinite(h)) return;
  const b = suggestWin.getBounds();
  const nh = Math.max(54, Math.min(460, Math.round(h)));
  if (nh !== b.height) suggestWin.setBounds({ height: nh });
});

ipcMain.on('suggest:pick', (e, index) => {
  if (!suggestWin || suggestWin.isDestroyed() || e.sender !== suggestWin.webContents) return;
  const idx = Number(index);
  const item = suggestLast && Number.isInteger(idx) ? suggestLast.items[idx] : null;
  if (!item) return;
  hideSuggestWin();
  if (win && !win.isDestroyed()) win.focus();
  push('suggest:pick', { index: idx, item });
});

/* ------------------------------------------------------------------ import */

ipcMain.handle('import:detect', (e) => {
  if (!isInternalSender(e)) return [];
  try { return importer.detectBrowsers(); } catch { return []; }
});

ipcMain.handle('import:run', async (e, browserId, profileDir, what) => {
  if (!isInternalSender(e)) return null;
  try {
    return await runImport(browserId, String(profileDir || ''), what && typeof what === 'object' ? what : {});
  } catch (err) {
    return {
      bookmarks: 0, history: 0, cookies: 0, passwords: 0,
      protectedCookies: 0, protectedPasswords: 0, cookiesFailed: 0,
      errors: [{ kind: 'all', reason: 'failed', message: String(err && err.message || err) }],
      notes: []
    };
  }
});

ipcMain.handle('import:csv', (e, text) => {
  if (!isInternalSender(e)) return null;
  try {
    const list = importer.parsePasswordsCsv(String(text || ''));
    const added = mergePasswords(list);
    saveData();
    broadcastData();
    return { found: list.length, added };
  } catch (err) {
    return { found: 0, added: 0, error: String(err && err.message || err) };
  }
});

ipcMain.handle('import:cookies-txt', async (e, text) => {
  if (!isInternalSender(e)) return null;
  try {
    const list = importer.parseCookiesTxt(String(text || ''));
    const r = await applyCookies(list);
    return { found: list.length, applied: r.applied, failed: r.failed };
  } catch (err) {
    return { found: 0, applied: 0, failed: 0, error: String(err && err.message || err) };
  }
});

ipcMain.handle('import:clear', (e, type) => {
  if (!isInternalSender(e)) return null;
  const t = typeof type === 'string' ? type : 'all';
  if (t === 'bookmarks' || t === 'all') data.bookmarks = [];
  if (t === 'history' || t === 'all') data.history = [];
  if (t === 'passwords' || t === 'all') data.passwords = [];
  saveData();
  broadcastData();
  return internalState();
});

/* ------------------------------------------------------- password autofill */

ipcMain.handle('creds:find', (e) => {
  let pageHost = '', protocol = '';
  try {
    const u = new URL(e.senderFrame?.url || e.sender.getURL());
    pageHost = u.hostname;
    protocol = u.protocol;
  } catch { return []; }
  if (protocol !== 'https:' && protocol !== 'http:') return [];
  if (!pageHost) return [];
  const out = [];
  for (const p of data.passwords) {
    const h = hostOf(p.origin);
    if (!h) continue;
    if (h !== pageHost && !pageHost.endsWith('.' + h) && !h.endsWith('.' + pageHost)) continue;
    const password = decryptSecret(p.secret);
    if (password) out.push({ username: p.username || '', password });
    if (out.length >= 5) break;
  }
  return out;
});

/* ----------------------------------------------------------- voice search */

function dropVoiceSession() {
  if (voiceSession) { try { voiceSession.cancel(); } catch { /* ignore */ } }
  voiceSession = null;
  voiceSender = null;
}

ipcMain.handle('voice:start', (e) => {
  const isTabPage = !!(e.sender && tabs.some(t => t.view && !t.hibernated && t.view.webContents === e.sender));
  if (!isInternalSender(e) && !isTabPage) return { ok: false, error: 'Доступно только на страницах Клевера' };
  try {
    dropVoiceSession();
    const sender = e.sender;
    const session = new voice.VoiceSession({
      onPartial: (text) => {
        if (voiceSession === session && sender && !sender.isDestroyed()) sender.send('voice:partial', { text });
      },
      onFinal: (res) => {
        if (voiceSession === session) { voiceSession = null; voiceSender = null; }
        if (sender && !sender.isDestroyed()) sender.send('voice:result', res);
      }
    });
    session.start();
    voiceSession = session;
    voiceSender = sender;
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

ipcMain.on('voice:audio', (e, samples) => {
  if (!voiceSession || e.sender !== voiceSender) return;
  try {
    voiceSession.accept(samples);
  } catch (err) {
    const sender = voiceSender;
    dropVoiceSession();
    if (sender && !sender.isDestroyed()) sender.send('voice:error', { error: String((err && err.message) || err) });
  }
});

ipcMain.handle('voice:stop', (e) => {
  if (!voiceSession || e.sender !== voiceSender) return { text: '' };
  const session = voiceSession;
  voiceSession = null;
  voiceSender = null;
  try {
    return session.finish(false) || { text: '' };
  } catch {
    return { text: '' };
  }
});

ipcMain.on('voice:cancel', (e) => {
  if (voiceSession && e.sender === voiceSender) dropVoiceSession();
});

/* ------------------------------------------------------------- menu tab */

function isMenuTab(tab) {
  return !!tab && (tab.url === MENU || localUiPage(tab.url) === 'menu');
}

function findMenuTab() {
  return tabs.find(isMenuTab) || null;
}

function returnTabFor(menuTab) {
  const back = tabById(menuReturnId);
  if (back && back.id !== menuTab.id) return back;
  const others = tabs.filter(t => t.id !== menuTab.id);
  return others[others.length - 1] || null;
}

function openMenuTab() {
  const existing = findMenuTab();
  if (existing) {
    if (existing.id === activeId) closeMenuTab(existing);
    else activateTab(existing.id);
    return;
  }
  const prev = activeTab();
  menuReturnId = prev ? prev.id : null;
  createTab(MENU, true);
}

function closeMenuWindow() {
  if (menuWin && !menuWin.isDestroyed()) menuWin.close();
  menuWin = null;
}

function openMenuWindow() {
  if (!win || win.isDestroyed()) return;
  if (menuWin && !menuWin.isDestroyed()) { closeMenuWindow(); return; }
  const b = win.getContentBounds();
  const width = 620;
  const height = 670;
  let x = b.x + b.width - width - 12;
  let y = b.y + chromeHeight + 6;
  try {
    const area = screen.getDisplayNearestPoint({ x, y }).workArea;
    x = Math.max(area.x + 8, Math.min(x, area.x + area.width - width - 8));
    y = Math.max(area.y + 8, Math.min(y, area.y + area.height - height - 8));
  } catch { /* ignore */ }
  menuWin = new BrowserWindow({ width, height, x, y, parent: win, frame: false,
    transparent: true, resizable: false, movable: false, skipTaskbar: true, show: false,
    hasShadow: false, backgroundColor: '#00000000',
    webPreferences: { preload: path.join(ROOT, 'preload-tab.js'), contextIsolation: true, nodeIntegration: false, sandbox: false }
  });
  menuShownAt = Date.now();
  if (updateController && updateController.getState().status === 'idle') {
    updateController.check({ auto: true }).catch(() => {});
  }
  menuWin.loadFile(MENU_FILE);
  menuWin.once('ready-to-show', () => { if (menuWin && !menuWin.isDestroyed()) { menuWin.show(); menuWin.focus(); } });
  menuWin.on('blur', () => { if (Date.now() - menuShownAt > 350) closeMenuWindow(); });
  menuWin.on('closed', () => { menuWin = null; });
}

function closeMenuTab(menuTab) {
  const t = menuTab || findMenuTab();
  if (!t) return;
  const back = returnTabFor(t);
  if (back) activateTab(back.id);
  closeTab(t.id);
}

function setEngine(engine) {
  if (!ENGINE_URLS[engine] || engine === data.engine) return;
  data.engine = engine;
  saveData();
  for (const t of tabs) {
    if (t.hibernated || !t.view) continue;
    if (isInternalUrl(t.url) && /newtab/.test(t.url)) t.view.webContents.reload();
  }
}

ipcMain.on('menu:toggle', (e) => {
  if (win && !win.isDestroyed() && e.sender === win.webContents) openMenuWindow();
});

ipcMain.handle('menu:state', () => ({
  engine: data.engine,
  theme: data.theme,
  background: data.background,
  customBackground: data.customBackground || '',
  version: app.getVersion(),
  developer: isDeveloperProfile(),
  plan: subscriptionState()
}));
ipcMain.handle('background:current', () => backgroundPayload());

ipcMain.on('menu:tab-act', (e, rawAct) => {
  if (menuWin && !menuWin.isDestroyed() && e.sender === menuWin.webContents) {
    const act = String(rawAct || '');
    if (act.startsWith('theme:')) setTheme(act.slice(6));
    else if (act.startsWith('background:')) setBackground(act.slice(11));
    else if (act.startsWith('engine:')) setEngine(act.slice(7));
    else if (act === 'newtab') createTab(NEWTAB, true);
    else if (act === 'quit') { quitting = true; app.quit(); return; }
    else if (act === 'downloads') openDownloadsTab();
    else if (act === 'extensions') openExtensionsPage('folder', siteOfTab(activeTab()));
    else if (act === 'settings') createTab(SETTINGS, true);
    else if (act === 'plans') { if (isDeveloperProfile()) createTab(PLANS, true); }
    else if (act === 'about') createTab(ABOUT, true);
    else if (act === 'reload') activeTab()?.view?.webContents.reload();
    else if (act === 'devtools') { if (isDeveloperProfile()) activeTab()?.view?.webContents.toggleDevTools(); }
    else if (act === 'zoomin') zoomBy(.5);
    else if (act === 'zoomout') zoomBy(-.5);
    else if (act === 'zoomreset') activeTab()?.view?.webContents.setZoomLevel(0);
    if (act !== 'quit') closeMenuWindow();
    return;
  }
  const tab = tabs.find(t => t.view && t.view.webContents.id === e.sender.id);
  if (!tab || !tab.view) return;
  let cur = '';
  try { cur = e.sender.getURL(); } catch { /* ignore */ }
  if (!(isMenuTab(tab) || localUiPage(cur) === 'menu')) return;
  const act = String(rawAct || '');

  if (act.startsWith('theme:')) { setTheme(act.slice(6)); return; }
  if (act.startsWith('background:')) { setBackground(act.slice(11)); return; }
  if (act.startsWith('engine:')) { setEngine(act.slice(7)); return; }
  if (act === 'newtab') {
    createTab(NEWTAB, true);
    closeTab(tab.id);
    return;
  }
  if (act === 'quit') { quitting = true; app.quit(); return; }

  if (act === 'plans' && !isDeveloperProfile()) return;
  const goTo = { downloads: DOWNLOADS, extensions: EXTENSIONS, settings: SETTINGS, plans: PLANS, about: ABOUT }[act];
  if (goTo) {
    if (goTo === EXTENSIONS) tab.site = siteOfTab(returnTabFor(tab));
    loadInto(tab.view.webContents, goTo, tab);
    tab.view.webContents.focus();
    return;
  }

  const back = returnTabFor(tab);
  if (!back) return;
  activateTab(back.id);
  closeTab(tab.id);
  const wc = back.view?.webContents;
  if (!wc) return;
  if (act === 'reload') wc.reload();
  else if (act === 'zoomin') zoomBy(0.5);
  else if (act === 'zoomout') zoomBy(-0.5);
  else if (act === 'zoomreset') wc.setZoomLevel(0);
  else if (act === 'devtools') { if (isDeveloperProfile()) wc.toggleDevTools(); }
});

/* ---------------------------------------------------------- downloads popup */

function closeDlWin() {
  if (dlWin && !dlWin.isDestroyed()) dlWin.close();
  dlWin = null;
  lastDlClosedAt = Date.now();
}

function openDlWin(anchor) {
  if (!win || win.isDestroyed()) return;
  if (dlWin && !dlWin.isDestroyed()) return;
  if (Date.now() - lastDlClosedAt < 260) return; // click on the button while open
  hideSuggestWin();

  const cb = win.getContentBounds();
  const width = 388;
  const right = Number(anchor && anchor.right);
  const bottom = Number(anchor && anchor.bottom);
  let x = cb.x + (Number.isFinite(right) ? Math.round(right) : cb.width) - width;
  let y = cb.y + (Number.isFinite(bottom) ? Math.round(bottom) : CHROME_FALLBACK) + 4;
  try {
    const area = screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) }).workArea;
    x = Math.max(area.x + 8, Math.min(x, area.x + area.width - width - 8));
  } catch { /* ignore */ }
  y = Math.max(cb.y + 40, Math.round(y));

  dlWin = new BrowserWindow({
    width,
    height: 260,
    x: Math.round(x),
    y,
    parent: win,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    show: false,
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(ROOT, 'preload-tab.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false
    }
  });

  dlShownAt = Date.now();
  dlWin.loadFile(DLPOP_FILE);
  dlWin.once('ready-to-show', () => {
    if (!dlWin || dlWin.isDestroyed()) return;
    dlWin.show();
    dlWin.focus();
    dlShownAt = Date.now();
  });
  dlWin.webContents.on('before-input-event', (ev, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape') {
      ev.preventDefault();
      closeDlWin();
    }
  });
  dlWin.on('blur', () => {
    if (Date.now() - dlShownAt < 400) return;
    closeDlWin();
  });
  dlWin.on('closed', () => { dlWin = null; });
}

ipcMain.on('dl:popup', (e, anchor) => {
  if (!win || win.isDestroyed() || e.sender !== win.webContents) return;
  if (dlWin && !dlWin.isDestroyed()) { closeDlWin(); return; }
  openDlWin(anchor);
});

ipcMain.on('dl:popup-size', (e, h) => {
  if (!dlWin || dlWin.isDestroyed() || e.sender !== dlWin.webContents) return;
  if (typeof h !== 'number' || !isFinite(h)) return;
  const nh = Math.max(110, Math.min(560, Math.round(h)));
  const b = dlWin.getBounds();
  if (nh !== b.height) dlWin.setBounds({ height: nh });
});

ipcMain.on('dl:popup-close', (e) => {
  if (dlWin && !dlWin.isDestroyed() && e.sender === dlWin.webContents) closeDlWin();
});

ipcMain.on('dl:open-page', (e) => {
  if (!isInternalSender(e)) return;
  if (dlWin && !dlWin.isDestroyed() && e.sender === dlWin.webContents) closeDlWin();
  openDownloadsTab();
});

/* ------------------------------------------------------- extension popup */

function isExtPopupSender(e) {
  return !!(extWin && !extWin.isDestroyed() && e && e.sender === extWin.webContents);
}

function pushExtPopup() {
  if (!extWin || extWin.isDestroyed()) return;
  try { extWin.webContents.send('extpop:update', { state: extState(), focusId: extFocusId }); } catch { /* ignore */ }
}

function closeExtWin() {
  if (extWin && !extWin.isDestroyed()) extWin.close();
  extWin = null;
  extFocusId = '';
  lastExtClosedAt = Date.now();
}

function openExtWin(opts) {
  if (!win || win.isDestroyed()) return;
  const options = opts || {};
  const anchor = options.anchor || null;
  if (extWin && !extWin.isDestroyed()) {
    if (options.extId) {
      extFocusId = String(options.extId);
      pushExtPopup();
      if (extWin.isMinimized()) extWin.restore();
      extWin.show();
      extWin.focus();
    }
    return;
  }
  const cb = win.getContentBounds();
  const width = 372;
  let x;
  let y;
  if (anchor && Number.isFinite(Number(anchor.right))) {
    x = cb.x + Math.round(Number(anchor.right)) - width;
    y = cb.y + (Number.isFinite(Number(anchor.bottom)) ? Math.round(Number(anchor.bottom)) : CHROME_FALLBACK) + 4;
  } else {
    x = cb.x + cb.width - width - 12;
    y = cb.y + chromeHeight + 6;
  }
  try {
    const area = screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) }).workArea;
    x = Math.max(area.x + 8, Math.min(Math.round(x), area.x + area.width - width - 8));
  } catch { /* ignore */ }
  y = Math.max(cb.y + 40, Math.round(y));
  extFocusId = options.extId ? String(options.extId) : '';

  extWin = new BrowserWindow({
    width,
    height: 260,
    x: Math.round(x),
    y,
    parent: win,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    show: false,
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(ROOT, 'preload-tab.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false
    }
  });

  extShownAt = Date.now();
  extWin.loadFile(EXTPOP_FILE);
  extWin.once('ready-to-show', () => {
    if (!extWin || extWin.isDestroyed()) return;
    extWin.show();
    extWin.focus();
    extShownAt = Date.now();
  });
  extWin.webContents.on('before-input-event', (ev, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape') {
      ev.preventDefault();
      closeExtWin();
    }
  });
  extWin.on('blur', () => {
    if (extDialogOpen) return;
    if (Date.now() - extShownAt < 400) return;
    closeExtWin();
  });
  extWin.on('closed', () => { extWin = null; extFocusId = ''; });
}

/* ------------------------------ собственное меню расширения (default_popup) */

function isExtPageSender(e) {
  return !!(extPageWin && !extPageWin.isDestroyed() && e && e.sender === extPageWin.webContents);
}

function extPageExt() {
  return folderExtensions.find(x => x.id === extPageExtId) || null;
}

function closeExtPageWin() {
  if (extPageWin && !extPageWin.isDestroyed()) extPageWin.close();
  extPageWin = null;
  extPageExtId = '';
}

function extPopupUrl(ext, page) {
  const rel = String(page || ext.popup || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const enc = rel.split('/').map(s => encodeURIComponent(s)).join('/');
  return 'klever-ext://' + encodeURIComponent(extRuntimeId(ext)) + '/' + enc;
}

function openExtPageWin(ext, at, page) {
  const relPage = String(page || ext?.popup || '').trim();
  if (!win || win.isDestroyed() || !ext || !relPage) return;
  closeExtPageWin();
  const cb = win.getContentBounds();
  const width = 360;
  let x = cb.x + cb.width - width - 12;
  let y = cb.y + chromeHeight + 6;
  if (at && Number.isFinite(Number(at.x))) {
    x = Number(at.x);
    y = Number(at.y);
  }
  try {
    const area = screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) }).workArea;
    x = Math.max(area.x + 8, Math.min(Math.round(x), area.x + area.width - width - 8));
    y = Math.max(area.y + 8, Math.min(Math.round(y), area.y + area.height - 120));
  } catch { /* ignore */ }
  extPageExtId = ext.id;

  extPageWin = new BrowserWindow({
    width,
    height: 240,
    x: Math.round(x),
    y: Math.round(y),
    parent: win,
    frame: false,
    transparent: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    show: false,
    hasShadow: false,
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: path.join(ROOT, 'preload-extpage.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: false,
      backgroundThrottling: false
    }
  });
  extRegisterContext(extPageWin.webContents, ext.id, 'page');

  extPageShownAt = Date.now();
  extPageWin.loadURL(extPopupUrl(ext, relPage)).catch(() => {});
  extPageWin.once('ready-to-show', () => {
    if (!extPageWin || extPageWin.isDestroyed()) return;
    extPageWin.show();
    extPageWin.focus();
    extPageShownAt = Date.now();
  });
  extPageWin.webContents.on('did-fail-load', (_ev, code) => {
    if (code === -3) return; // прервано новой навигацией
    push('toast', { text: 'Не удалось открыть меню расширения' });
    closeExtPageWin();
  });
  extPageWin.webContents.on('before-input-event', (ev, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape') {
      ev.preventDefault();
      closeExtPageWin();
    }
  });
  extPageWin.on('blur', () => {
    if (Date.now() - extPageShownAt < 400) return;
    closeExtPageWin();
  });
  extPageWin.on('closed', () => { extPageWin = null; extPageExtId = ''; });
}

ipcMain.on('extpage:init', (e) => {
  if (!isExtPageSender(e)) { e.returnValue = null; return; }
  const ext = extPageExt();
  if (!ext) { e.returnValue = null; return; }
  try {
    e.returnValue = {
      extId: ext.id,
      runtimeId: extRuntimeId(ext),
      manifest: ext.manifest || {},
      messages: extensions.readLocaleMessages(ext.dir, ['ru', 'en']),
      storage: extStorageFor(ext.id),
      optionsPage: extOptionsPage(ext)
    };
  } catch { e.returnValue = null; }
});

function extOptionsPage(ext) {
  const m = (ext && ext.manifest) || {};
  const p = (m.options_ui && typeof m.options_ui === 'object' && m.options_ui.page) || m.options_page || '';
  if (typeof p !== 'string' || !p.trim()) return '';
  const rel = p.trim().replace(/\\/g, '/').replace(/^\/+/, '');
  const root = path.resolve(ext.dir);
  const abs = path.resolve(root, rel);
  if (!insideExtDir(root, abs)) return '';
  try {
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return '';
  } catch { return ''; }
  return rel;
}

ipcMain.handle('extpage:storage-set', (e, rawStorage) => {
  if (!isExtPageSender(e)) return false;
  const ext = extPageExt();
  if (!ext) return false;
  const clean = (o) => (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
  const storage = {
    local: clean(rawStorage && rawStorage.local),
    sync: clean(rawStorage && rawStorage.sync)
  };
  let serialized = '';
  try { serialized = JSON.stringify(storage); } catch { return false; }
  if (serialized.length > 6 * 1024 * 1024) return false;
  if (!data.extensions.storage || typeof data.extensions.storage !== 'object') data.extensions.storage = {};
  data.extensions.storage[ext.id] = storage;
  saveData();
  syncExtStorageToTabs(ext, null);
  return true;
});

ipcMain.on('extpage:size', (e, w, h) => {
  if (!isExtPageSender(e)) return;
  const nw = Math.round(Number(w) || 0);
  const nh = Math.round(Number(h) || 0);
  if (nw <= 0 || nh <= 0) return;
  const width = Math.max(160, Math.min(820, nw));
  const height = Math.max(80, Math.min(620, nh));
  const b = extPageWin.getBounds();
  if (b.width === width && b.height === height) return;
  let x = b.x;
  let y = b.y;
  try {
    const area = screen.getDisplayNearestPoint({ x: b.x, y: b.y }).workArea;
    if (x + width > area.x + area.width - 8) x = Math.max(area.x + 8, area.x + area.width - width - 8);
    if (y + height > area.y + area.height - 8) y = Math.max(area.y + 8, area.y + area.height - height - 8);
  } catch { /* ignore */ }
  extPageWin.setBounds({ x: Math.round(x), y: Math.round(y), width, height });
});

ipcMain.on('extpage:close', (e) => {
  if (isExtPageSender(e)) closeExtPageWin();
});

ipcMain.handle('extpage:tabs-query', (e, q) => {
  if (!isExtPageSender(e)) return [];
  const qo = q && typeof q === 'object' ? q : {};
  const out = [];
  for (const t of tabs) {
    if (!t) continue;
    const url = t.hibernated ? (t.url || '') : ((t.view && t.view.webContents && t.view.webContents.getURL()) || t.url || '');
    out.push({
      id: Number(t.id) || 0,
      index: out.length,
      url,
      title: t.title || url,
      active: t.id === activeId,
      windowId: 1,
      incognito: false
    });
  }
  let res = out;
  if (qo.active === true) res = res.filter(x => x.active);
  if (typeof qo.url === 'string' && qo.url) {
    try {
      const src = qo.url.includes('*')
        ? '^' + qo.url.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$'
        : null;
      const re = src ? new RegExp(src) : null;
      res = res.filter(x => (re ? re.test(x.url) : x.url === qo.url));
    } catch { /* ignore */ }
  }
  return res;
});

ipcMain.handle('extpage:tabs-create', (e, opts) => {
  if (!isExtPageSender(e)) return null;
  let url = '';
  if (typeof opts === 'string') url = opts;
  else if (opts && typeof opts === 'object' && typeof opts.url === 'string') url = opts.url;
  const ext = extPageExt();
  if (url && /^(klever-ext|chrome-extension):\/\//i.test(url) && ext) {
    const m = /^[a-z-]+:\/\/[^/]+\/(.*)$/i.exec(url);
    if (m) url = 'klever-ext://' + encodeURIComponent(extRuntimeId(ext)) + '/' + m[1];
  }
  closeExtPageWin();
  if (!url) return null;
  const tab = createTab(url, true);
  return { id: (tab && tab.id) || 0, url };
});

ipcMain.on('ext:popup', (e, anchor) => {
  if (!win || win.isDestroyed() || e.sender !== win.webContents) return;
  if (extWin && !extWin.isDestroyed()) { closeExtWin(); return; }
  if (extPageWin && !extPageWin.isDestroyed()) { closeExtPageWin(); return; }
  if (Date.now() - lastExtClosedAt < 260) return; // click on the button while open
  hideSuggestWin();
  openExtWin({ extId: '', anchor });
});

ipcMain.handle('extpop:state', (e) => {
  if (!isExtPopupSender(e)) return null;
  return { state: extState(), focusId: extFocusId };
});

ipcMain.on('extpop:size', (e, h) => {
  if (!isExtPopupSender(e)) return;
  if (typeof h !== 'number' || !isFinite(h)) return;
  const nh = Math.max(120, Math.min(640, Math.round(h)));
  const b = extWin.getBounds();
  if (nh === b.height) return;
  let y = b.y;
  try {
    const area = screen.getDisplayNearestPoint({ x: b.x, y: b.y }).workArea;
    const maxY = area.y + area.height - nh - 8;
    if (y > maxY) y = Math.max(area.y + 8, maxY);
  } catch { /* ignore */ }
  extWin.setBounds({ x: b.x, y, width: b.width, height: nh });
});

ipcMain.on('extpop:close', (e) => {
  if (isExtPopupSender(e)) closeExtWin();
});

ipcMain.handle('extpop:toggle', (e, id, enabled) => {
  if (!isExtPopupSender(e)) return null;
  return setExtensionEnabled(String(id || ''), enabled !== false);
});

ipcMain.handle('extpop:remove', (e, id) => {
  if (!isExtPopupSender(e)) return null;
  const res = removeExtensionById(String(id || ''));
  if (res && res.ok && extFocusId === String(id || '')) extFocusId = '';
  return res;
});

ipcMain.handle('extpop:install-folder', async (e) => {
  if (!isExtPopupSender(e)) return null;
  extDialogOpen = true;
  let res = null;
  try {
    res = await installExtensionFromDialog();
  } finally {
    extDialogOpen = false;
  }
  if (extWin && !extWin.isDestroyed()) {
    try { extWin.show(); extWin.focus(); extShownAt = Date.now(); } catch { /* ignore */ }
  }
  if (res && res.ok && res.id && extWin && !extWin.isDestroyed()) {
    extFocusId = res.id;
    pushExtPopup();
  }
  return res;
});

ipcMain.on('extpop:action', (e, act, arg) => {
  if (!isExtPopupSender(e)) return;
  const action = String(act || '');
  if (action === 'open-all') {
    const tabName = String(arg || 'folder');
    closeExtWin();
    openExtensionsPage(tabName, '');
    return;
  }
  if (action === 'store') {
    closeExtWin();
    createTab('https://chromewebstore.google.com/', true);
    return;
  }
  if (action === 'store-page') {
    const sid = String(arg || '');
    if (/^[a-p]{32}$/.test(sid)) {
      closeExtWin();
      createTab('https://chromewebstore.google.com/detail/' + sid, true);
    }
  }
});

ipcMain.on('newtab:search', (e, q) => {
  const tab = tabs.find(t => t.view && t.view.webContents.id === e.sender.id);
  if (tab) navigate(tab, q);
});

ipcMain.on('newtab:open', (e, url) => {
  const tab = tabs.find(t => t.view && t.view.webContents.id === e.sender.id);
  if (!tab || !tab.view) return;
  tab.view.webContents.loadURL(toUrl(url)).catch(() => {});
});

ipcMain.on('app:quit', () => { quitting = true; app.quit(); });

ipcMain.on('app:devtools', () => { if (isDeveloperProfile()) activeTab()?.view?.webContents.toggleDevTools(); });

ipcMain.on('app:open-external', (_e, url) => { if (url) shell.openExternal(url); });

/* ------------------------------------------------------------------- boot */

app.setAppUserModelId('com.klever.browser');

// меньше памяти: отключаем кэш страниц «назад-вперёд» и фоновые сервисы Chrome
app.commandLine.appendSwitch('disable-features',
  'BackForwardCache,MediaRouter,Translate,OptimizationHints,AutofillServerCommunication,InterestFeedContentSuggestions');
// Восстановленные вкладки не должны сами запускать ролики и звук.
app.commandLine.appendSwitch('autoplay-policy', 'user-gesture-required');

const single = app.requestSingleInstanceLock();
if (!single) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });

  app.whenReady().then(() => {
    loadData();
    Menu.setApplicationMenu(null);
    loadFolderExtensions();
    registerExtProtocol();
    extHookLogin();
    extHookDisplayMedia();
    try {
      session.defaultSession.cookies.on('changed', (_ev, cookie, cause, removed) => {
        const c = String(cause || 'explicit');
        broadcastAllExtEvent('cookies.onChanged', [{
          removed: !!removed,
          cookie: extCookieToChrome(cookie),
          cause: ['explicit', 'overwrite', 'expired', 'evicted', 'flush'].includes(c) ? c : 'explicit'
        }]);
      });
    } catch { /* ignore */ }
    setupMediaPermissions();
    createWindow();
    syncExtBackgrounds();
    initUpdater();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('before-quit', () => {
    quitting = true;
    clearInterval(optimizeTimer);
    clearInterval(updateCheckTimer);
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
