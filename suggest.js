'use strict';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const CACHE_TTL = 45000;
const CACHE_MAX = 300;
const cache = new Map();

function parsePair(json, q) {
  if (!Array.isArray(json) || !Array.isArray(json[1])) return [];
  return clean(json[1], q);
}

function parseYandex(json, q) {
  if (!Array.isArray(json)) return [];
  const out = [];
  for (const el of json) {
    if (typeof el === 'string') out.push(el);
    else if (Array.isArray(el) && typeof el[0] === 'string') out.push(el[0]);
  }
  return clean(out, q);
}

function parseDdg(json, q) {
  if (!Array.isArray(json)) return [];
  const out = [];
  for (const el of json) {
    if (typeof el === 'string') out.push(el);
    else if (el && typeof el === 'object' && typeof el.phrase === 'string') out.push(el.phrase);
  }
  return clean(out, q);
}

function clean(list, q) {
  const ql = String(q || '').trim().toLowerCase();
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    if (typeof raw !== 'string') continue;
    const s = raw.replace(/\s+/g, ' ').trim();
    if (!s) continue;
    const key = s.toLowerCase();
    if (key === ql || seen.has(key)) continue;
    seen.add(key);
    out.push(s);
    if (out.length >= 8) break;
  }
  return out;
}

const ENGINES = {
  google: {
    url: (q) => 'https://suggestqueries.google.com/complete/search?client=chrome&hl=ru&gl=ru&ie=utf-8&oe=utf-8&q=' + encodeURIComponent(q),
    parse: parsePair
  },
  yandex: {
    url: (q) => 'https://suggest.yandex.ru/suggest-ff.cgi?part=' + encodeURIComponent(q) + '&uil=ru&v=4&sn=10',
    parse: parseYandex
  },
  ddg: {
    url: (q) => 'https://duckduckgo.com/ac/?q=' + encodeURIComponent(q),
    parse: parseDdg
  }
};

function parseSuggestions(engine, text) {
  const def = ENGINES[engine] || ENGINES.google;
  let json;
  try { json = JSON.parse(String(text || '')); } catch { return []; }
  try { return def.parse(json, ''); } catch { return []; }
}

function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL) { cache.delete(key); return null; }
  return hit.value;
}

function cacheSet(key, value) {
  if (cache.size >= CACHE_MAX) {
    const first = cache.keys().next().value;
    cache.delete(first);
  }
  cache.set(key, { at: Date.now(), value });
}

async function fetchSuggestions(engine, q, opts = {}) {
  const query = String(q || '').trim();
  if (!query) return [];
  const id = ENGINES[engine] ? engine : 'google';
  const def = ENGINES[id];
  const key = id + '\n' + query.toLowerCase();
  const hit = cacheGet(key);
  if (hit) return hit.slice();

  const timeout = Number(opts.timeoutMs) || 2400;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const headers = { 'User-Agent': UA, 'Accept': 'application/json,text/javascript,*/*;q=0.8' };
    if (id === 'yandex') headers.Referer = 'https://yandex.ru/';
    const res = await fetch(def.url(query), { method: 'GET', headers, signal: ctrl.signal });
    if (!res.ok) return [];
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { return []; }
    let list = [];
    try { list = def.parse(json, query); } catch { list = []; }
    list = clean(list, query).slice(0, 8);
    cacheSet(key, list);
    return list.slice();
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

function localMatches(data, q) {
  const query = String(q || '').trim().toLowerCase();
  if (!query) return [];
  const out = [];
  const seen = new Set();
  const add = (type, title, url) => {
    if (out.length >= 6 || !url || seen.has(url)) return;
    if (!/^https?:\/\//i.test(url)) return;
    seen.add(url);
    out.push({ type, title: String(title || url).slice(0, 160), url });
  };
  const hit = (title, url) => (title || '').toLowerCase().includes(query) || (url || '').toLowerCase().includes(query);
  for (const b of (data.bookmarks || [])) {
    if (out.length >= 2) break;
    if (b && hit(b.title, b.url)) add('bookmark', b.title || '', b.url);
  }
  for (const h of (data.history || [])) {
    if (out.length >= 6) break;
    if (h && hit(h.title, h.url)) add('history', h.title || '', h.url);
  }
  return out;
}

module.exports = {
  ENGINES,
  parseSuggestions,
  fetchSuggestions,
  localMatches,
  clean
};
