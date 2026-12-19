'use strict';
/**
 * Импорт данных из других браузеров (Chrome, Edge, Яндекс, Brave, Vivaldi, Opera, Firefox):
 * закладки, история, куки, пароли. Плюс импорт паролей из CSV и кук из cookies.txt.
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

let DatabaseSync = null;
try { ({ DatabaseSync } = require('node:sqlite')); } catch { /* not available */ }

const LOCAL = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const ROAMING = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');

const CHROMIUM = [
  { id: 'chrome', name: 'Google Chrome', userData: path.join(LOCAL, 'Google', 'Chrome', 'User Data') },
  { id: 'edge', name: 'Microsoft Edge', userData: path.join(LOCAL, 'Microsoft', 'Edge', 'User Data') },
  { id: 'yandex', name: 'Яндекс Браузер', userData: path.join(LOCAL, 'Yandex', 'YandexBrowser', 'User Data') },
  { id: 'brave', name: 'Brave', userData: path.join(LOCAL, 'BraveSoftware', 'Brave-Browser', 'User Data') },
  { id: 'vivaldi', name: 'Vivaldi', userData: path.join(LOCAL, 'Vivaldi', 'User Data') },
  { id: 'opera', name: 'Opera', userData: path.join(ROAMING, 'Opera Software', 'Opera Stable'), single: true },
  { id: 'opera_gx', name: 'Opera GX', userData: path.join(ROAMING, 'Opera Software', 'Opera GX Stable'), single: true }
];
const FIREFOX = { id: 'firefox', name: 'Mozilla Firefox', profilesDir: path.join(ROAMING, 'Mozilla', 'Firefox', 'Profiles') };

/* --------------------------------------------------------------- helpers */

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; }
}

function normalizeOrigin(origin) {
  let s = String(origin || '').trim();
  if (!s) return '';
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'https://' + s;
  try { return new URL(s).origin; } catch { return ''; }
}

function chromeTimeToMs(t) {
  const n = Number(t) || 0;
  if (n <= 0) return 0;
  return Math.round(n / 1000 - 11644473600000);
}

function mapSameSite(v) {
  switch (Number(v)) {
    case 0: return 'no_restriction';
    case 1: return 'lax';
    case 2: return 'strict';
    default: return 'unspecified';
  }
}

function isLockedError(e) {
  return !!e && (e.locked || ['EBUSY', 'EPERM', 'EACCES'].includes(e.code));
}

/** Runs fn(db) on a private copy of a (possibly live) SQLite database. */
function withDb(srcFile, fn) {
  if (!DatabaseSync) throw Object.assign(new Error('Встроенный SQLite недоступен'), { unsupported: true });
  if (!fs.existsSync(srcFile)) throw Object.assign(new Error('Файл не найден'), { missing: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'klever-imp-'));
  try {
    const base = path.join(tmp, path.basename(srcFile).replace(/\s+/g, '_'));
    for (const suffix of ['', '-wal', '-shm', '-journal']) {
      const from = srcFile + suffix;
      if (!fs.existsSync(from)) continue;
      try { fs.copyFileSync(from, base + suffix); }
      catch (e) {
        if (suffix === '-shm') continue; // rebuildable
        throw Object.assign(new Error('Файл занят другим приложением'), { locked: true, code: e.code });
      }
    }
    let db;
    try {
      db = new DatabaseSync(base, { readOnly: true, readBigInts: true });
    } catch {
      db = new DatabaseSync(base, { readOnly: true });
    }
    try { return fn(db); } finally { db.close(); }
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

function countBookmarksFile(file) {
  try {
    const json = JSON.parse(fs.readFileSync(file, 'utf8'));
    const count = (node) => {
      let n = 0;
      for (const c of node.children || []) {
        if (c.type === 'url') n++;
        else if (c.type === 'folder') n += count(c);
      }
      return n;
    };
    const r = json.roots || {};
    return count(r.bookmark_bar || {}) + count(r.other || {}) + count(r.synced || {});
  } catch { return 0; }
}

/* ------------------------------------------------------------- detection */

function chromiumProfiles(def) {
  const profiles = [];
  if (!fs.existsSync(def.userData)) return profiles;
  let entries = [];
  if (def.single) entries = [def.userData];
  else {
    try {
      entries = fs.readdirSync(def.userData)
        .filter(n => n === 'Default' || /^Profile \d+$/.test(n))
        .map(n => path.join(def.userData, n));
    } catch { return profiles; }
  }

  for (const dir of entries) {
    const files = {
      bookmarks: path.join(dir, 'Bookmarks'),
      history: path.join(dir, 'History'),
      cookies: [path.join(dir, 'Network', 'Cookies'), path.join(dir, 'Cookies')].find(p => fs.existsSync(p)) || '',
      passwords: path.join(dir, 'Login Data')
    };
    const any = Object.values(files).some(p => p && fs.existsSync(p));
    if (!any) continue;

    let name = path.basename(dir) === 'Default' || def.single ? 'Основной' : path.basename(dir);
    try {
      const pref = JSON.parse(fs.readFileSync(path.join(dir, 'Preferences'), 'utf8'));
      if (pref?.profile?.name) name = pref.profile.name;
    } catch { /* ignore */ }

    profiles.push({
      path: dir,
      name,
      kind: 'chromium',
      files: {
        bookmarks: fs.existsSync(files.bookmarks),
        history: fs.existsSync(files.history),
        cookies: !!files.cookies,
        passwords: fs.existsSync(files.passwords)
      },
      bookmarks: fs.existsSync(files.bookmarks) ? countBookmarksFile(files.bookmarks) : 0
    });
  }
  return profiles;
}

function firefoxProfiles() {
  const profiles = [];
  if (!fs.existsSync(FIREFOX.profilesDir)) return profiles;
  let names = [];
  try { names = fs.readdirSync(FIREFOX.profilesDir); } catch { return profiles; }
  for (const n of names) {
    const dir = path.join(FIREFOX.profilesDir, n);
    const places = path.join(dir, 'places.sqlite');
    const cookies = path.join(dir, 'cookies.sqlite');
    if (!fs.existsSync(places) && !fs.existsSync(cookies)) continue;
    let label = n.replace(/^[a-z0-9]+\./, '');
    try {
      const ini = fs.readFileSync(path.join(FIREFOX.profilesDir, '..', 'profiles.ini'), 'utf8');
      const idx = ini.indexOf(n);
      if (idx !== -1) {
        const before = ini.slice(0, idx);
        const m = before.match(/Name=([^\r\n]+)[^\n]*$/);
        if (m) label = m[1].trim();
      }
    } catch { /* ignore */ }
    profiles.push({
      path: dir,
      name: label || n,
      kind: 'firefox',
      files: { bookmarks: fs.existsSync(places), history: fs.existsSync(places), cookies: fs.existsSync(cookies), passwords: false },
      bookmarks: 0
    });
  }
  return profiles;
}

function detectBrowsers() {
  const out = [];
  for (const def of CHROMIUM) {
    const profiles = chromiumProfiles(def);
    if (profiles.length) out.push({ id: def.id, name: def.name, kind: 'chromium', profiles });
  }
  const ff = firefoxProfiles();
  if (ff.length) out.push({ id: 'firefox', name: 'Mozilla Firefox', kind: 'firefox', profiles: ff });
  return out;
}

/* ------------------------------------------------------------ decryption */

const keyCache = new Map();

/** Unwraps the 32-byte AES key from "Local State" (DPAPI, current user) via PowerShell. */
function getChromiumKey(userDataDir) {
  if (keyCache.has(userDataDir)) return keyCache.get(userDataDir);
  let key = null;
  try {
    const ls = JSON.parse(fs.readFileSync(path.join(userDataDir, 'Local State'), 'utf8'));
    const b64 = ls?.os_crypt?.encrypted_key;
    if (b64) {
      const blob = Buffer.from(b64, 'base64');
      if (blob.subarray(0, 5).toString('latin1') === 'DPAPI') {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'klever-key-'));
        const inFile = path.join(tmp, 'in.bin');
        const outFile = path.join(tmp, 'out.bin');
        fs.writeFileSync(inFile, blob.subarray(5));
        const ps = `Add-Type -AssemblyName System.Security; ` +
          `$b=[IO.File]::ReadAllBytes('${inFile.replace(/'/g, "''")}'); ` +
          `$p=[Security.Cryptography.ProtectedData]::Unprotect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); ` +
          `[IO.File]::WriteAllBytes('${outFile.replace(/'/g, "''")}',$p)`;
        execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, timeout: 20000 });
        const raw = fs.readFileSync(outFile);
        if (raw.length >= 16) key = raw;
        fs.rmSync(tmp, { recursive: true, force: true });
      }
    }
  } catch { key = null; }
  keyCache.set(userDataDir, key);
  return key;
}

/**
 * Decrypts Chromium "v10"/"v11" (AES-256-GCM, key from Local State).
 * Returns null for app-bound "v20"/"a10" values that cannot be read by design.
 */
function decryptChromium(enc, key, hostKey) {
  const ev = Buffer.from(enc || []);
  if (ev.length < 20) return null;
  const prefix = ev.subarray(0, 3).toString('latin1');
  if (prefix !== 'v10' && prefix !== 'v11') return null;
  if (!key) return null;
  try {
    const iv = ev.subarray(3, 15);
    const tag = ev.subarray(ev.length - 16);
    const body = ev.subarray(15, ev.length - 16);
    const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
    d.setAuthTag(tag);
    let pt = Buffer.concat([d.update(body), d.final()]);
    if (hostKey) {
      const hash = crypto.createHash('sha256').update(hostKey).digest();
      if (pt.length >= 32 && pt.subarray(0, 32).equals(hash)) pt = pt.subarray(32);
    }
    return pt;
  } catch { return null; }
}

/* ------------------------------------------------------- chromium import */

function walkBookmarks(node, folder, out) {
  for (const child of node.children || []) {
    if (child.type === 'url' && /^https?:\/\//i.test(child.url || '')) {
      out.push({ title: (child.name || '').trim() || hostOf(child.url), url: child.url, folder: folder || '' });
    } else if (child.type === 'folder') {
      walkBookmarks(child, child.name || folder, out);
    }
  }
}

function readChromiumBookmarks(dir, res) {
  const file = path.join(dir, 'Bookmarks');
  if (!fs.existsSync(file)) return;
  const json = JSON.parse(fs.readFileSync(file, 'utf8'));
  const roots = json.roots || {};
  walkBookmarks(roots.bookmark_bar || {}, 'Панель закладок', res.bookmarks);
  walkBookmarks(roots.other || {}, 'Другие закладки', res.bookmarks);
  walkBookmarks(roots.synced || {}, 'Мобильные закладки', res.bookmarks);
}

function chromiumHistory(dir, res) {
  withDb(path.join(dir, 'History'), (db) => {
    let rows;
    try {
      rows = db.prepare("SELECT url, title, last_visit_time FROM urls WHERE hidden = 0 AND url LIKE 'http%' ORDER BY last_visit_time DESC LIMIT 3000").all();
    } catch {
      rows = db.prepare("SELECT url, title, last_visit_time FROM urls WHERE url LIKE 'http%' ORDER BY last_visit_time DESC LIMIT 3000").all();
    }
    for (const r of rows) {
      if (!/^https?:/i.test(r.url)) continue;
      res.history.push({ url: r.url, title: (r.title || '').trim() || hostOf(r.url), visitedAt: chromeTimeToMs(r.last_visit_time) });
    }
  });
}

function chromiumCookies(dir, userDataDir, res) {
  const file = [path.join(dir, 'Network', 'Cookies'), path.join(dir, 'Cookies')].find(p => fs.existsSync(p));
  if (!file) return;
  withDb(file, (db) => {
    const rows = db.prepare('SELECT host_key, name, value, encrypted_value, path, expires_utc, is_secure, is_httponly, samesite FROM cookies').all();
    const key = getChromiumKey(userDataDir);
    for (const r of rows) {
      let value = r.value || '';
      if (!value) {
        const pt = decryptChromium(r.encrypted_value, key, r.host_key);
        if (pt === null) { res.protected.cookies++; continue; }
        value = pt.toString('utf8');
      }
      const exp = chromeTimeToMs(r.expires_utc);
      res.cookies.push({
        domain: r.host_key,
        name: r.name,
        value,
        path: r.path || '/',
        secure: !!r.is_secure,
        httpOnly: !!r.is_httponly,
        expirationDate: exp > 0 ? Math.round(exp / 1000) : undefined,
        sameSite: mapSameSite(r.samesite)
      });
    }
  });
}

function chromiumPasswords(dir, userDataDir, res) {
  const file = path.join(dir, 'Login Data');
  if (!fs.existsSync(file)) return;
  withDb(file, (db) => {
    let rows;
    try {
      rows = db.prepare('SELECT origin_url, username_value, password_value FROM logins WHERE length(password_value) > 0').all();
    } catch { return; }
    const key = getChromiumKey(userDataDir);
    for (const r of rows) {
      const origin = normalizeOrigin(r.origin_url);
      if (!origin) continue;
      const pt = decryptChromium(r.password_value, key, null);
      if (pt === null) { res.protected.passwords++; continue; }
      res.passwords.push({ origin, username: (r.username_value || '').trim(), password: pt.toString('utf8') });
    }
  });
}

/* -------------------------------------------------------- firefox import */

function firefoxBookmarks(dir, res) {
  withDb(path.join(dir, 'places.sqlite'), (db) => {
    let rows;
    try {
      rows = db.prepare("SELECT b.title AS title, p.url AS url FROM moz_bookmarks b JOIN moz_places p ON p.id = b.fk WHERE b.type = 1 AND p.url LIKE 'http%'").all();
    } catch { return; }
    for (const r of rows) {
      if (!/^https?:/i.test(r.url)) continue;
      res.bookmarks.push({ title: (r.title || '').trim() || hostOf(r.url), url: r.url, folder: '' });
    }
  });
}

function firefoxHistory(dir, res) {
  withDb(path.join(dir, 'places.sqlite'), (db) => {
    let rows;
    try {
      rows = db.prepare("SELECT url, title, last_visit_date FROM moz_places WHERE last_visit_date IS NOT NULL AND url LIKE 'http%' ORDER BY last_visit_date DESC LIMIT 3000").all();
    } catch { return; }
    for (const r of rows) {
      if (!/^https?:/i.test(r.url)) continue;
      res.history.push({ url: r.url, title: (r.title || '').trim() || hostOf(r.url), visitedAt: Math.round(Number(r.last_visit_date) / 1000) });
    }
  });
}

function firefoxCookies(dir, res) {
  withDb(path.join(dir, 'cookies.sqlite'), (db) => {
    let rows;
    try {
      rows = db.prepare('SELECT host, name, value, path, expiry, isSecure, isHttpOnly, sameSite FROM moz_cookies').all();
    } catch { return; }
    for (const r of rows) {
      res.cookies.push({
        domain: r.host,
        name: r.name,
        value: r.value || '',
        path: r.path || '/',
        secure: !!r.isSecure,
        httpOnly: !!r.isHttpOnly,
        expirationDate: Number(r.expiry) > 0 ? Number(r.expiry) : undefined,
        sameSite: mapSameSite(r.sameSite)
      });
    }
  });
}

/* ----------------------------------------------------------- entry point */

function importFromBrowser(browserId, profileDir, what) {
  const res = {
    bookmarks: [], history: [], cookies: [], passwords: [],
    protected: { cookies: 0, passwords: 0 },
    errors: [], notes: []
  };
  if (!profileDir || !fs.existsSync(profileDir)) {
    res.errors.push({ kind: 'profile', reason: 'missing' });
    return res;
  }
  const def = CHROMIUM.find(b => b.id === browserId);

  const run = (kind, fn) => {
    try { fn(); }
    catch (e) {
      if (isLockedError(e)) res.errors.push({ kind, reason: 'locked' });
      else res.errors.push({ kind, reason: 'failed', message: String(e.message || e) });
    }
  };

  if (browserId !== 'firefox') {
    // Chromium family
    if (what.bookmarks) run('bookmarks', () => readChromiumBookmarks(profileDir, res));
    if (what.history) run('history', () => chromiumHistory(profileDir, res));
    if (what.cookies) run('cookies', () => chromiumCookies(profileDir, def ? def.userData : path.dirname(profileDir), res));
    if (what.passwords) run('passwords', () => chromiumPasswords(profileDir, def ? def.userData : path.dirname(profileDir), res));
  } else {
    if (what.bookmarks) run('bookmarks', () => firefoxBookmarks(profileDir, res));
    if (what.history) run('history', () => firefoxHistory(profileDir, res));
    if (what.cookies) run('cookies', () => firefoxCookies(profileDir, res));
    if (what.passwords) res.notes.push('Firefox хранит пароли в защищённом хранилище — экспортируйте их в CSV и импортируйте файлом');
  }
  return res;
}

/* ------------------------------------------------------------ file import */

function parseCsv(text) {
  const rows = [];
  let row = [], cur = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cur += '"'; i++; }
        else quoted = false;
      } else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (ch !== '\r') cur += ch;
  }
  if (cur.length || row.length) { row.push(cur); rows.push(row); }
  return rows.filter(r => r.some(c => c.trim().length));
}

/** Parses Chrome/Edge password export: name,url,username,password (header optional). */
function parsePasswordsCsv(text) {
  const rows = parseCsv(String(text || '').replace(/^\uFEFF/, ''));
  if (!rows.length) return [];
  const head = rows[0].map(h => h.trim().toLowerCase());
  let iUrl = head.findIndex(h => ['url', 'origin', 'website', 'сайт', 'адрес'].includes(h));
  let iUser = head.findIndex(h => h.includes('user') || h.includes('login') || h.includes('логин') || h.includes('имя'));
  let iPass = head.findIndex(h => h.includes('pass') || h.includes('пароль'));
  let start = 1;
  if (iUrl === -1 || iPass === -1) { iUrl = 1; iUser = 2; iPass = 3; start = 0; }

  const out = [];
  for (const r of rows.slice(start)) {
    const origin = normalizeOrigin(r[iUrl]);
    const password = r[iPass] ?? '';
    if (!origin || !password) continue;
    out.push({ origin, username: (r[iUser] ?? '').trim(), password });
  }
  return out;
}

/** Parses Netscape cookies.txt. */
function parseCookiesTxt(text) {
  const out = [];
  for (let line of String(text || '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    let httpOnly = false;
    if (line.startsWith('#HttpOnly_')) { httpOnly = true; line = line.slice('#HttpOnly_'.length); }
    else if (line.startsWith('#')) continue;
    const p = line.split('\t');
    if (p.length < 7) continue;
    const [domain, , cpath, secure, expires, name, value] = p;
    if (!domain || !name) continue;
    out.push({
      domain,
      name,
      value: value ?? '',
      path: cpath || '/',
      secure: String(secure).toUpperCase() === 'TRUE',
      httpOnly,
      expirationDate: Number(expires) > 0 ? Number(expires) : undefined,
      sameSite: 'unspecified'
    });
  }
  return out;
}

module.exports = { detectBrowsers, importFromBrowser, parsePasswordsCsv, parseCookiesTxt, normalizeOrigin };
