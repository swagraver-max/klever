'use strict';
/**
 * Система расширений Клевера.
 *
 * Поддерживаются расширения в формате Chrome (manifest v2/v3, только то, что
 * нужно для работы на сайтах):
 *
 *   manifest.json
 *   {
 *     "manifest_version": 3,
 *     "name": "Моё расширение",
 *     "version": "1.0",
 *     "description": "...",
 *     "content_scripts": [{
 *       "matches": ["*://*.example.com/*", "<all_urls>"],
 *       "css": ["style.css"],
 *       "js": ["content.js"],
 *       "run_at": "document_idle"
 *     }]
 *   }
 *
 * Плюс встроенный «Конструктор стилей CSS» — его правила хранятся в данных
 * браузера, а не в папке.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');

function escapeRegex(s) {
  return String(s).replace(/[.+?^${}()|[\]\\]/g, '\\$&');
}

function escapePathGlob(s) {
  return String(s).split('*').map(escapeRegex).join('.*');
}

/**
 * Приводит маску к каноническому виду:
 *   "*" / "<all_urls>"        → все http/https сайты
 *   "example.com"             → "*://*.example.com/*"  (сайт и поддомены)
 *   "*.example.com"           → "*://*.example.com/*"
 *   "*://*.example.com/*"     → как есть (семантика Chrome)
 *   "https://site.ru/page*"   → как есть
 */
function normalizePattern(raw) {
  let p = String(raw == null ? '' : raw).trim();
  if (!p) return '';
  if (p === '*' || p === 'all' || p === '<all_urls>' || p === 'все сайты') return '<all_urls>';

  if (!/^[a-z*][a-z0-9+.-]*:\/\//i.test(p)) {
    const slash = p.indexOf('/');
    let host = slash === -1 ? p : p.slice(0, slash);
    let rest = slash === -1 ? '/*' : p.slice(slash);
    if (!host) return '';
    if (rest === '/') rest = '/*';
    if (!rest.includes('*')) rest += '*';
    host = host.replace(/^www\./i, '');
    if (!host.startsWith('*.')) host = '*.' + host;
    return '*://' + host + rest;
  }

  const m = /^([a-z*][a-z0-9+.-]*):\/\/([^/]*)(\/.*)?$/i.exec(p);
  if (!m) return '';
  const scheme = m[1].toLowerCase();
  const host = m[2].toLowerCase();
  let rest = m[3] || '/*';
  if (!host) return '';
  if (rest === '/') rest = '/*';
  return scheme + '://' + host + rest;
}

function patternToRegex(raw) {
  const p = normalizePattern(raw);
  if (!p) return null;
  if (p === '<all_urls>') return /^https?:\/\//i;

  const m = /^([a-z*][a-z0-9+.-]*):\/\/([^/]+)(\/.*)?$/i.exec(p);
  if (!m) return null;
  const scheme = m[1].toLowerCase();
  if (!['*', 'http', 'https'].includes(scheme)) return null;

  const host = m[2];
  const pathPart = m[3] || '/*';
  const schemeRe = scheme === '*' ? 'https?' : scheme;
  let hostRe;
  if (host === '*') hostRe = '[^/:]+';
  else if (host.startsWith('*.')) hostRe = '(?:[^/:]+\\.)?' + escapeRegex(host.slice(2));
  else hostRe = escapeRegex(host);

  const pathRe = escapePathGlob(pathPart);
  try {
    return new RegExp('^' + schemeRe + '://' + hostRe + '(?::\\d+)?' + pathRe + '$', 'i');
  } catch {
    return null;
  }
}

/** Проверяет, подходит ли URL под маску Chrome / упрощённую маску. */
function matchUrl(pattern, url) {
  let u;
  try { u = new URL(String(url || '')); } catch { return false; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  const re = patternToRegex(pattern);
  if (!re) return false;
  return re.test(u.origin + u.pathname + u.search);
}

function matchesAny(patterns, url) {
  const list = Array.isArray(patterns) ? patterns : (patterns ? [patterns] : []);
  return list.some(p => matchUrl(p, url));
}

function isExcluded(patterns, url) {
  const list = Array.isArray(patterns) ? patterns : [];
  return list.some(p => matchUrl(p, url));
}

/* ----------------------------------------------------------- localization */

function readMessages(root, locale) {
  if (!locale) return null;
  const candidates = [locale, String(locale).split('-')[0]];
  for (const loc of candidates) {
    const file = path.join(root, '_locales', loc, 'messages.json');
    try {
      if (!fs.existsSync(file)) continue;
      const raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
      const map = new Map();
      for (const [k, v] of Object.entries(raw || {})) {
        if (v && typeof v === 'object' && typeof v.message === 'string') map.set(k.toLowerCase(), v.message);
      }
      return map;
    } catch { /* try next */ }
  }
  return null;
}

function localizeText(text, messages) {
  if (!text || !messages) return text;
  return String(text).replace(/__MSG_([A-Za-z0-9_@]+?)__/g, (all, key) => {
    const v = messages.get(String(key).toLowerCase());
    return v === undefined ? all : v;
  });
}

/* ------------------------------------------------------- manifest reading */

function insideDir(root, abs) {
  const r = path.resolve(root).toLowerCase() + path.sep;
  const a = path.resolve(abs).toLowerCase();
  return a.startsWith(r);
}

/**
 * Читает и проверяет папку расширения. Бросает Error с понятным текстом.
 */
function readExtensionDir(dir) {
  const root = path.resolve(dir);
  const manifestPath = path.join(root, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error('В выбранной папке нет manifest.json');
  }
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
  } catch (e) {
    throw new Error('manifest.json — некорректный JSON: ' + (e && e.message ? e.message : e));
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error('manifest.json должен содержать объект');
  }
  const messages = readMessages(root, manifest.default_locale || 'en');
  const name = localizeText(String(manifest.name || '').trim(), messages);
  if (!name) throw new Error('В manifest.json не указано имя расширения (name)');

  const warnings = [];
  const csRaw = Array.isArray(manifest.content_scripts) ? manifest.content_scripts : [];
  const contentScripts = [];

  for (let i = 0; i < csRaw.length; i++) {
    const cs = csRaw[i] && typeof csRaw[i] === 'object' ? csRaw[i] : {};
    const rawMatches = Array.isArray(cs.matches) ? cs.matches : (typeof cs.matches === 'string' ? [cs.matches] : []);
    const matches = rawMatches.map(normalizePattern).filter(Boolean);
    const rawExclude = Array.isArray(cs.exclude_matches) ? cs.exclude_matches : [];
    const excludeMatches = rawExclude.map(normalizePattern).filter(Boolean);
    if (!matches.length) {
      warnings.push(`content_scripts[${i}]: не указан matches — блок пропущен`);
      continue;
    }

    const resolveList = (list, kind) => {
      const out = [];
      const arr = Array.isArray(list) ? list : (typeof list === 'string' ? [list] : []);
      for (const rel of arr) {
        if (typeof rel !== 'string' || !rel.trim()) continue;
        const abs = path.resolve(root, rel);
        if (!insideDir(root, abs)) throw new Error(`Путь выходит за пределы папки расширения: ${rel}`);
        if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
          throw new Error(`Не найден файл из manifest.json: ${rel} (${kind})`);
        }
        out.push(abs);
      }
      return out;
    };

    const css = resolveList(cs.css, 'css');
    const js = resolveList(cs.js, 'js');
    if (!css.length && !js.length) {
      warnings.push(`content_scripts[${i}]: нет файлов css или js — блок пропущен`);
      continue;
    }
    contentScripts.push({
      matches,
      excludeMatches,
      css,
      js,
      runAt: String(cs.run_at || 'document_idle')
    });
  }

  if (!csRaw.length) {
    warnings.push('В manifest.json нет content_scripts — расширению нечего применять на сайтах');
  }

  const actionObj = (manifest.action && typeof manifest.action === 'object' && manifest.action) ||
    (manifest.browser_action && typeof manifest.browser_action === 'object' && manifest.browser_action) ||
    (manifest.page_action && typeof manifest.page_action === 'object' && manifest.page_action) || null;
  let popup = '';
  if (actionObj && typeof actionObj.default_popup === 'string' && actionObj.default_popup.trim()) {
    const rel = actionObj.default_popup.trim();
    const abs = path.resolve(root, rel);
    if (insideDir(root, abs) && fs.existsSync(abs) && fs.statSync(abs).isFile()) popup = rel;
    else warnings.push('default_popup: файл не найден — ' + rel);
  }

  const bgObj = manifest.background && typeof manifest.background === 'object' ? manifest.background : {};
  const backgroundFiles = [];
  let backgroundPage = '';
  if (typeof bgObj.page === 'string' && bgObj.page.trim()) {
    const relPage = bgObj.page.trim();
    const absPage = path.resolve(root, relPage);
    if (insideDir(root, absPage) && fs.existsSync(absPage) && fs.statSync(absPage).isFile()) {
      backgroundPage = relPage;
    } else {
      warnings.push('background.page: файл не найден — ' + relPage);
    }
  }
  const bgRaw = typeof bgObj.service_worker === 'string'
    ? [bgObj.service_worker]
    : (Array.isArray(bgObj.scripts) ? bgObj.scripts : []);
  for (const rel of bgRaw) {
    if (typeof rel !== 'string' || !rel.trim()) continue;
    const abs = path.resolve(root, rel.trim());
    if (!insideDir(root, abs)) {
      warnings.push('background: путь выходит за пределы папки — ' + rel);
      continue;
    }
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
      warnings.push('background: файл не найден — ' + rel);
      continue;
    }
    backgroundFiles.push(rel.trim());
  }

  return {
    manifest,
    messages,
    name,
    version: String(manifest.version || '1.0'),
    description: localizeText(String(manifest.description || ''), messages),
    actionTitle: localizeText(String(
      (manifest.action && manifest.action.default_title) ||
      (manifest.browser_action && manifest.browser_action.default_title) || ''
    ), messages),
    popup,
    backgroundFiles,
    backgroundPage,
    backgroundType: bgObj.type === 'module' ? 'module' : 'classic',
    contentScripts,
    warnings
  };
}

/** Возвращает словарь локализованных строк расширения (ключи в нижнем регистре). */
function readLocaleMessages(dir, locales) {
  const list = Array.isArray(locales) ? locales : [locales];
  for (const loc of list) {
    if (!loc) continue;
    const map = readMessages(dir, String(loc));
    if (map && map.size) {
      const out = {};
      for (const [k, v] of map) out[k] = v;
      return out;
    }
  }
  return {};
}

function findIconFile(root, manifest) {
  const candidates = [];
  const collect = (val) => {
    if (!val) return;
    if (typeof val === 'string') candidates.push(val);
    else if (typeof val === 'object') {
      const entries = Object.entries(val).map(([k, v]) => [Number(k) || 0, v]).sort((a, b) => b[0] - a[0]);
      for (const [, v] of entries) if (typeof v === 'string') candidates.push(v);
    }
  };
  collect(manifest.icons);
  collect(manifest.action && manifest.action.default_icon);
  collect(manifest.browser_action && manifest.browser_action.default_icon);
  for (const rel of candidates) {
    const abs = path.resolve(root, rel);
    if (!insideDir(root, abs)) continue;
    try {
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue;
      if (fs.statSync(abs).size > 512 * 1024) continue;
      return abs;
    } catch { /* next */ }
  }
  return null;
}

function summarize(id, dir) {
  const info = readExtensionDir(dir);
  const matches = [...new Set(info.contentScripts.flatMap(cs => cs.matches))];
  let cssCount = 0;
  let jsCount = 0;
  for (const cs of info.contentScripts) {
    cssCount += cs.css.length;
    jsCount += cs.js.length;
  }
  const hostPermissions = [...new Set(
    (Array.isArray(info.manifest.host_permissions) ? info.manifest.host_permissions : [])
      .map(normalizePattern).filter(Boolean)
  )];
  return {
    id,
    dir,
    name: info.name,
    version: info.version,
    description: info.description,
    actionTitle: info.actionTitle || '',
    manifest: info.manifest,
    permissions: Array.isArray(info.manifest.permissions)
      ? info.manifest.permissions.filter(p => typeof p === 'string')
      : [],
    hostPermissions,
    hasBackground: !!(info.backgroundPage || (info.manifest.background && (
      info.manifest.background.service_worker ||
      (Array.isArray(info.manifest.background.scripts) && info.manifest.background.scripts.length) ||
      info.manifest.background.page
    ))),
    popup: info.popup || '',
    backgroundFiles: info.backgroundFiles || [],
    backgroundPage: info.backgroundPage || '',
    backgroundType: info.backgroundType || 'classic',
    contentScripts: info.contentScripts,
    warnings: info.warnings,
    cssCount,
    jsCount,
    matches,
    iconPath: findIconFile(dir, info.manifest)
  };
}

function makeId() {
  return 'ext_' + Date.now().toString(36) + crypto.randomBytes(2).toString('hex');
}

/** Копирует папку расширения в хранилище браузера и возвращает его описание. */
function installFromFolder(srcDir, destRoot) {
  const src = path.resolve(srcDir);
  const info = readExtensionDir(src);
  fs.mkdirSync(destRoot, { recursive: true });
  const id = makeId();
  const dest = path.join(destRoot, id);
  try {
    fs.cpSync(src, dest, { recursive: true, dereference: true });
  } catch (e) {
    try { fs.rmSync(dest, { recursive: true, force: true }); } catch { /* ignore */ }
    throw new Error('Не удалось скопировать расширение: ' + (e && e.message ? e.message : e));
  }
  const ext = summarize(id, dest);
  if (!ext.name) ext.name = info.name;
  return ext;
}

/* =========================================== Chrome Web Store / CRX / ZIP */

const STORE_ID_RE = /^[a-p]{32}$/;
const CRX_DOWNLOAD = 'https://clients2.google.com/service/update2/crx?response=redirect&prodversion=130.0.0.0&acceptformat=crx2,crx3&x=';
const MAX_CRX_BYTES = 150 * 1024 * 1024;
const MAX_UNZIP_BYTES = 400 * 1024 * 1024;
const MAX_UNZIP_FILES = 20000;

/**
 * Извлекает ID расширения (32 символа a-p) из ссылки Chrome Web Store
 * или из «сырого» ID. Возвращает { id, url } либо null.
 */
function parseStoreInput(input) {
  const s = String(input == null ? '' : input).trim();
  if (!s) return null;
  if (STORE_ID_RE.test(s)) {
    return { id: s, url: 'https://chromewebstore.google.com/detail/' + s };
  }
  let u = null;
  try {
    if (/^https?:\/\//i.test(s)) u = new URL(s);
  } catch { u = null; }
  if (u) {
    const host = u.hostname.toLowerCase();
    if (!/(^|\.)(chromewebstore\.google\.com|chrome\.google\.com)$/.test(host)) return null;
    const parts = u.pathname.split('/').filter(Boolean);
    for (let i = parts.length - 1; i >= 0; i--) {
      const seg = decodeURIComponent(parts[i]);
      if (STORE_ID_RE.test(seg)) {
        return { id: seg, url: u.origin + u.pathname };
      }
    }
    const qid = u.searchParams.get('id');
    if (qid && STORE_ID_RE.test(qid)) return { id: qid, url: u.origin + u.pathname };
    return null;
  }
  // «id=...» или текст с ID внутри
  const m = /(?:^|[^a-p])([a-p]{32})(?:[^a-p]|$)/.exec(s);
  if (m) return { id: m[1], url: 'https://chromewebstore.google.com/detail/' + m[1] };
  return null;
}

/** Достаёт ZIP-часть из CRX2/CRX3-контейнера. */
function crxToZip(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 16) throw new Error('Файл слишком маленький — это не расширение');
  if (buf.subarray(0, 4).toString('latin1') !== 'Cr24') {
    throw new Error('Файл не является CRX-расширением (нет сигнатуры Cr24)');
  }
  const version = buf.readUInt32LE(4);
  let start = -1;
  if (version === 3) {
    const headerSize = buf.readUInt32LE(8);
    start = 12 + headerSize;
  } else if (version === 2) {
    const pkLen = buf.readUInt32LE(8);
    const sigLen = buf.readUInt32LE(12);
    start = 16 + pkLen + sigLen;
  } else {
    throw new Error('Неизвестная версия CRX: ' + version);
  }
  if (start < 0 || start + 4 > buf.length) throw new Error('Повреждённый заголовок CRX');
  if (buf.readUInt32LE(start) === 0x04034b50) return buf.subarray(start);
  // на всякий случай ищем локальный заголовок ZIP
  for (let i = start; i < Math.min(buf.length - 4, start + 4096); i++) {
    if (buf.readUInt32LE(i) === 0x04034b50) return buf.subarray(i);
  }
  throw new Error('Внутри CRX не найден ZIP-архив');
}

/** Минимальный распаковщик ZIP (stored + deflate) с защитой от zip-slip. */
function unzipBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw new Error('Архив слишком маленький');
  // End of Central Directory
  let eocd = -1;
  const minPos = Math.max(0, buf.length - 22 - 65535);
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd === -1) throw new Error('Не найден конец ZIP-архива');
  let total = buf.readUInt16LE(eocd + 10);
  let cdSize = buf.readUInt32LE(eocd + 12);
  let cdOffset = buf.readUInt32LE(eocd + 16);
  if (total === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) {
    throw new Error('ZIP64-архивы не поддерживаются');
  }
  if (cdOffset + cdSize > buf.length) throw new Error('Повреждён ZIP-архив (каталог)');
  if (total > MAX_UNZIP_FILES) throw new Error('Слишком много файлов в архиве');

  const files = [];
  let p = cdOffset;
  let totalBytes = 0;
  for (let n = 0; n < total; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new Error('Повреждён ZIP-каталог');
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const uncompSize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    if (p + 46 + nameLen > buf.length) throw new Error('Повреждён ZIP-каталог (имя)');
    const nameRaw = buf.subarray(p + 46, p + 46 + nameLen);
    const name = (flags & 0x800 ? nameRaw.toString('utf8') : nameRaw.toString('utf8'));
    p += 46 + nameLen + extraLen + commentLen;

    if (!name || name.endsWith('/')) continue;
    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error('Повреждён ZIP-архив (файл ' + name + ')');
    }
    const lNameLen = buf.readUInt16LE(localOffset + 26);
    const lExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    if (dataStart + compSize > buf.length) throw new Error('Повреждён ZIP-архив (данные ' + name + ')');

    // защита от выхода за пределы папки
    const rel = name.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!rel || rel.split('/').some(seg => seg === '..' || seg === '')) continue;
    if (/^[a-zA-Z]:/.test(rel)) continue;

    totalBytes += uncompSize;
    if (totalBytes > MAX_UNZIP_BYTES) throw new Error('Архив слишком большой после распаковки');

    let data;
    const raw = buf.subarray(dataStart, dataStart + compSize);
    if (method === 0) {
      data = Buffer.from(raw);
    } else if (method === 8) {
      try { data = zlib.inflateRawSync(raw, { maxOutputLength: Math.max(uncompSize + 1024, 1024 * 1024) }); }
      catch (e) { throw new Error('Не удалось распаковать файл ' + name + ': ' + ((e && e.message) || e)); }
    } else {
      throw new Error('Неподдерживаемый способ сжатия (' + method + ') в файле ' + name);
    }
    files.push({ name: rel, data });
  }
  return files;
}

function mimeForFile(file) {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.svg') return 'image/svg+xml';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  if (ext === '.ico') return 'image/x-icon';
  return 'application/octet-stream';
}

/**
 * Скачивает CRX из Chrome Web Store.
 * Возвращает { buffer, id, url }.
 */
async function downloadFromStore(extensionId) {
  const id = String(extensionId || '');
  if (!STORE_ID_RE.test(id)) throw new Error('Неверный ID расширения Chrome Web Store');
  const url = CRX_DOWNLOAD + encodeURIComponent('id=' + id + '&installsource=ondemand&uc');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90000);
  let res;
  try {
    res = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
        'Accept': 'application/x-chrome-extension,*/*'
      }
    });
  } catch (e) {
    clearTimeout(timer);
    if (e && e.name === 'AbortError') throw new Error('Chrome Web Store не ответил вовремя (таймаут 90 с)');
    throw new Error('Не удалось связаться с Chrome Web Store: ' + ((e && e.message) || e));
  }
  try {
    if (!res.ok) {
      if (res.status === 404) throw new Error('Расширение не найдено в Chrome Web Store (проверьте ссылку или ID)');
      throw new Error('Chrome Web Store вернул ошибку ' + res.status);
    }
    const len = Number(res.headers.get('content-length') || 0);
    if (len > MAX_CRX_BYTES) throw new Error('Расширение слишком большое (больше 150 МБ)');
    const ab = await res.arrayBuffer();
    const buffer = Buffer.from(ab);
    if (buffer.length > MAX_CRX_BYTES) throw new Error('Расширение слишком большое (больше 150 МБ)');
    if (buffer.length < 16) throw new Error('Chrome Web Store вернул пустой файл');
    return { buffer, id, url };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Устанавливает расширение из буфера CRX (или ZIP) в хранилище.
 * opts: { id, source: 'store'|'folder', storeId, replace }
 */
function installFromBuffer(buffer, destRoot, opts = {}) {
  const zipBuf = crxToZip(buffer);
  const entries = unzipBuffer(zipBuf);
  if (!entries.length) throw new Error('Архив расширения пуст');

  fs.mkdirSync(destRoot, { recursive: true });
  const id = opts.id || makeId();
  const dest = path.join(destRoot, id);
  const tmp = path.join(destRoot, 'tmp_' + crypto.randomBytes(6).toString('hex'));

  try {
    fs.mkdirSync(tmp, { recursive: true });
    for (const f of entries) {
      const abs = path.resolve(tmp, f.name);
      if (!insideDir(tmp, abs)) continue;
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, f.data);
    }
    // проверяем manifest до замены старой версии
    readExtensionDir(tmp);
    if (fs.existsSync(dest)) fs.rmSync(dest, { recursive: true, force: true });
    fs.renameSync(tmp, dest);
  } catch (e) {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }
    throw e;
  }

  const ext = summarize(id, dest);
  if (!ext.name) ext.name = 'Расширение';
  return ext;
}

module.exports = {
  normalizePattern,
  patternToRegex,
  matchUrl,
  matchesAny,
  isExcluded,
  readExtensionDir,
  readLocaleMessages,
  summarize,
  installFromFolder,
  parseStoreInput,
  crxToZip,
  unzipBuffer,
  mimeForFile,
  downloadFromStore,
  installFromBuffer,
  STORE_ID_RE
};
