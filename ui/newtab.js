'use strict';

const $ = (id) => document.getElementById(id);
const bridge = window.kleverNewTab;

/* ----------------------------------------------------------------- clock */

const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const DAYS = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];

function tick() {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  $('time').textContent = `${hh}:${mm}`;
  $('date').textContent = `${DAYS[now.getDay()]}, ${now.getDate()} ${MONTHS[now.getMonth()]}`;

  const h = now.getHours();
  const greet = h < 5 ? 'Доброй ночи' : h < 12 ? 'Доброе утро' : h < 18 ? 'Добрый день' : 'Добрый вечер';
  $('greeting').textContent = `${greet}! Куда отправимся?`;
}

tick();
setInterval(tick, 10_000);

function applyBackground(id) {
  document.body.dataset.background = ['mountains', 'sakura', 'blossom', 'minecraft'].includes(id) ? id : 'mountains';
}
if (bridge && bridge.background) bridge.background().then(applyBackground).catch(() => {});
if (bridge && bridge.onBackground) bridge.onBackground(applyBackground);

/* ---------------------------------------------------------------- search */

function isProbablyUrl(input) {
  const s = input.trim();
  if (!s) return false;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return true;
  if (/^(localhost|[\d.]+)(:\d+)?(\/.*)?$/i.test(s)) return true;
  if (/\s/.test(s)) return false;
  return /^[^\s/]+\.[^\s/]{2,}/.test(s);
}

function submitSearch(value) {
  const v = String(value || '').trim();
  if (!v) return;
  cancelListening();
  if (bridge) {
    if (isProbablyUrl(v)) bridge.open(v);
    else bridge.search(v);
  } else {
    // fallback if the page is opened in an ordinary browser
    const target = isProbablyUrl(v)
      ? 'https://' + v.replace(/^[a-z]+:\/\//i, '')
      : 'https://www.google.com/search?q=' + encodeURIComponent(v);
    location.href = target;
  }
  $('q').value = '';
  hideSuggestions();
}

$('searchForm').addEventListener('submit', (e) => {
  e.preventDefault();
  submitSearch($('q').value);
});

/* ------------------------------------------------------------ AI mode */

// ИИ-режим Google: google.com/ai перенаправляет на /search?udm=50&aep=11
const AI_URL = 'https://www.google.com/search?udm=50&aep=11&hl=ru';

function openAiMode() {
  cancelListening();
  const value = $('q').value.trim();
  let target;

  if (value && isProbablyUrl(value)) {
    // адрес сайта — открываем как обычно
    target = /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : 'https://' + value;
  } else {
    target = AI_URL + (value ? '&q=' + encodeURIComponent(value) : '');
  }

  if (bridge) bridge.open(target);
  else location.href = target;

  $('q').value = '';
}

$('aiBtn').addEventListener('click', openAiMode);

/* ------------------------------------------------------- search suggestions */

const suggestBridge = bridge && bridge.suggest ? bridge : null;
const sugPanel = $('sugPanel');
const sug = { items: [], index: -1, open: false, token: 0, timer: null };
let engineName = 'Google';

function sugIcon(kind) {
  if (kind === 'open' || kind === 'url') {
    return '<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="6.4" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M3.6 10h12.8M10 3.6c-3.6 3.8-3.6 9 0 12.8M10 3.6c3.6 3.8 3.6 9 0 12.8" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>';
  }
  if (kind === 'history') {
    return '<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="6.4" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M10 6.2V10l2.6 1.7" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  }
  if (kind === 'bookmark') {
    return '<svg viewBox="0 0 20 20"><path d="M6 3.4h8a.6.6 0 0 1 .6.6v12.2L10 13.2l-4.6 3V4a.6.6 0 0 1 .6-.6z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>';
  }
  return '<svg viewBox="0 0 20 20"><circle cx="9" cy="9" r="4.8" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M12.7 12.7L16.2 16.2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';
}

function buildSuggestItems(text, remote, local) {
  const q = text.trim();
  if (!q) return [];
  const items = [];
  if (isProbablyUrl(q)) items.push({ kind: 'open', text: q, sub: 'Перейти на сайт', value: q, query: q });
  else items.push({ kind: 'search', text: q, sub: 'Поиск: ' + engineName, value: q, query: q });
  const seen = new Set([q.toLowerCase()]);
  for (const l of local || []) {
    if (!l || !l.url) continue;
    if (seen.has(String(l.url).toLowerCase())) continue;
    seen.add(String(l.url).toLowerCase());
    let host = '';
    try { host = new URL(l.url).hostname.replace(/^www./, ''); } catch { host = ''; }
    items.push({ kind: l.type === 'bookmark' ? 'bookmark' : 'history', text: l.title || l.url, sub: host, value: l.url, query: q });
    if (items.length >= 9) return items;
  }
  for (const s of remote || []) {
    const t = String(s || '').trim();
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    items.push({ kind: 'search', text: t, sub: '', value: t, query: q });
    if (items.length >= 9) break;
  }
  return items;
}

function appendHighlighted(el, text, query) {
  const q = (query || '').trim();
  const i = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (i === -1) { el.textContent = text; return; }
  if (i > 0) el.appendChild(document.createTextNode(text.slice(0, i)));
  const b = document.createElement('b');
  b.textContent = text.slice(i, i + q.length);
  el.appendChild(b);
  if (i + q.length < text.length) el.appendChild(document.createTextNode(text.slice(i + q.length)));
}

function renderSuggestions() {
  if (!sug.items.length) { hideSuggestions(); return; }
  sugPanel.textContent = '';
  sug.items.forEach((item, idx) => {
    const row = document.createElement('div');
    row.className = 'sug-item' + (idx === sug.index ? ' on' : '');
    row.setAttribute('role', 'option');
    row.dataset.idx = String(idx);
    const ico = document.createElement('span');
    ico.className = 'sug-ico';
    ico.innerHTML = sugIcon(item.kind);
    const txt = document.createElement('span');
    txt.className = 'sug-text';
    appendHighlighted(txt, item.text, item.query);
    row.append(ico, txt);
    if (item.sub) {
      const sub = document.createElement('span');
      sub.className = 'sug-sub';
      sub.textContent = item.sub;
      row.appendChild(sub);
    }
    row.addEventListener('mousedown', (e) => {
      e.preventDefault();
      pickSuggestion(idx);
    });
    sugPanel.appendChild(row);
  });
  sugPanel.hidden = false;
  sug.open = true;
  $('q').setAttribute('aria-expanded', 'true');
}

function highlightSuggestion(idx) {
  if (!sug.open || !sug.items.length) return;
  sug.index = ((idx % sug.items.length) + sug.items.length) % sug.items.length;
  for (const el of sugPanel.children) el.classList.toggle('on', Number(el.dataset.idx) === sug.index);
  const cur = sugPanel.children[sug.index];
  if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest' });
}

function hideSuggestions() {
  clearTimeout(sug.timer);
  sug.token++;
  sug.open = false;
  sug.index = -1;
  sug.items = [];
  if (sugPanel) sugPanel.hidden = true;
  $('q').setAttribute('aria-expanded', 'false');
}

function pickSuggestion(idx) {
  const item = sug.items[idx];
  if (!item) return;
  hideSuggestions();
  submitSearch(item.value);
  $('q').focus();
}

async function updateSuggestions() {
  if (!suggestBridge) return;
  const text = $('q').value;
  if (!text.trim()) { hideSuggestions(); return; }
  const token = ++sug.token;
  sug.index = -1;
  sug.items = buildSuggestItems(text, []);
  renderSuggestions();
  let remote = [];
  let local = [];
  try {
    const res = await suggestBridge.suggest(text);
    if (res && Array.isArray(res.suggestions)) remote = res.suggestions;
    if (res && Array.isArray(res.local)) local = res.local;
    if (res && res.engine) engineName = res.engine === 'yandex' ? 'Яндекс' : res.engine === 'ddg' ? 'DuckDuckGo' : 'Google';
  } catch { remote = []; }
  if (token !== sug.token) return;
  if ($('q').value !== text || document.activeElement !== $('q')) return;
  sug.items = buildSuggestItems(text, remote, local);
  sug.index = -1;
  renderSuggestions();
}

$('q').addEventListener('input', () => {
  if (voiceListening) return;
  clearTimeout(sug.timer);
  sug.timer = setTimeout(updateSuggestions, 110);
});

$('q').addEventListener('focus', () => {
  if ($('q').value.trim()) updateSuggestions();
});

$('q').addEventListener('blur', () => {
  setTimeout(() => {
    if (sug.open && document.activeElement !== $('q')) hideSuggestions();
  }, 130);
});

$('q').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    hideSuggestions();
    openAiMode();
    return;
  }
  if (e.key === 'ArrowDown') {
    if (sug.open && sug.items.length) { e.preventDefault(); highlightSuggestion(sug.index + 1); }
    return;
  }
  if (e.key === 'ArrowUp') {
    if (sug.open && sug.items.length) { e.preventDefault(); highlightSuggestion(sug.index === -1 ? sug.items.length - 1 : sug.index - 1); }
    return;
  }
  if (e.key === 'Enter') {
    if (sug.open && sug.index >= 0 && sug.items[sug.index]) {
      e.preventDefault();
      pickSuggestion(sug.index);
    }
    return;
  }
  if (e.key === 'Escape') {
    if (sug.open) {
      e.preventDefault();
      e.stopPropagation();
      hideSuggestions();
      $('q').select();
    }
  }
});

/* ---------------------------------------------------------- voice search */

const voiceBridge = bridge && bridge.voice ? bridge.voice : null;

let voiceListening = false;
let voiceStarting = false;
let voiceCtx = null;
let voiceStream = null;
let voiceNode = null;
let voiceSource = null;
let voiceSafety = null;
let voiceStatusTimer = null;
let voiceResample = null;
let voiceToken = 0;

if (!voiceBridge) {
  $('micBtn').hidden = true;
}

function setVoiceStatus(text, isError) {
  const el = $('voiceStatus');
  clearTimeout(voiceStatusTimer);
  if (!text) {
    el.hidden = true;
    el.textContent = '';
    return;
  }
  el.hidden = false;
  el.textContent = text;
  el.classList.toggle('error', !!isError);
  if (!isError) {
    voiceStatusTimer = setTimeout(() => { el.hidden = true; }, 5000);
  }
}

function setListeningUi(on) {
  $('searchForm').classList.toggle('listening', on);
  $('micBtn').classList.toggle('listening', on);
  $('micBtn').title = on ? 'Идёт запись — нажмите, чтобы остановить' : 'Голосовой поиск — нажмите и говорите (Ctrl+Shift+M)';
  $('q').readOnly = on;
  $('q').placeholder = on ? 'Говорите…' : 'Поиск в интернете или адрес сайта';
  $('micBtn').setAttribute('aria-pressed', on ? 'true' : 'false');
}

function releaseMic() {
  clearTimeout(voiceSafety);
  voiceSafety = null;
  try { if (voiceNode) { voiceNode.onaudioprocess = null; voiceNode.disconnect(); } } catch { /* ignore */ }
  try { if (voiceSource) voiceSource.disconnect(); } catch { /* ignore */ }
  try { if (voiceStream) voiceStream.getTracks().forEach(t => t.stop()); } catch { /* ignore */ }
  try { if (voiceCtx && voiceCtx.state !== 'closed') voiceCtx.close(); } catch { /* ignore */ }
  voiceNode = null;
  voiceSource = null;
  voiceStream = null;
  voiceCtx = null;
  voiceResample = null;
}

function errorText(err) {
  const name = err && err.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'Доступ к микрофону запрещён. Разрешите его в настройках Windows.';
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return 'Микрофон не найден. Подключите его и попробуйте снова.';
  if (name === 'NotReadableError' || name === 'TrackStartError') return 'Микрофон занят другим приложением.';
  return 'Не удалось начать голосовой ввод: ' + (err && err.message ? err.message : err);
}

function makeResampler(inputRate) {
  if (inputRate === 16000) return (buf) => buf;
  const ratio = inputRate / 16000;
  let pos = 0;
  let carry = new Float32Array(0);
  return (buf) => {
    const data = new Float32Array(carry.length + buf.length);
    data.set(carry, 0);
    data.set(buf, carry.length);
    const outLen = Math.max(0, Math.floor((data.length - 1 - pos) / ratio));
    const out = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const p = pos + i * ratio;
      const i0 = Math.floor(p);
      const frac = p - i0;
      const a = data[i0];
      const b = data[Math.min(i0 + 1, data.length - 1)];
      out[i] = a + (b - a) * frac;
    }
    const nextPos = pos + outLen * ratio;
    const keepFrom = Math.floor(nextPos);
    if (keepFrom < data.length) {
      carry = data.slice(keepFrom);
      pos = nextPos - keepFrom;
    } else {
      carry = new Float32Array(0);
      pos = 0;
    }
    return out;
  };
}

async function applyVoiceResult(res) {
  const text = res && res.text ? String(res.text).trim() : '';
  if (text) {
    $('q').value = text;
    setVoiceStatus(res && res.auto ? 'Готово — Enter для поиска или «Режим ИИ»' : 'Распознано — Enter для поиска или «Режим ИИ»', false);
    $('q').focus();
    try { $('q').setSelectionRange(text.length, text.length); } catch { /* ignore */ }
  } else {
    setVoiceStatus('Ничего не удалось разобрать. Попробуйте ещё раз.', true);
  }
}

async function startListening() {
  if (!voiceBridge || voiceStarting || voiceListening) return;
  const myToken = ++voiceToken;
  voiceStarting = true;
  setVoiceStatus('Запускаем распознавание…', false);
  $('micBtn').classList.add('starting');
  try {
    let res = null;
    try { res = await voiceBridge.start(); } catch (err) { res = { ok: false, error: errorText(err) }; }
    if (myToken !== voiceToken) { if (res && res.ok) { try { voiceBridge.cancel(); } catch { /* ignore */ } } return; }
    if (!res || !res.ok) throw new Error((res && res.error) || 'Распознавание недоступно');

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      });
    } catch (err) {
      try { voiceBridge.cancel(); } catch { /* ignore */ }
      throw err;
    }
    if (myToken !== voiceToken) {
      try { stream.getTracks().forEach(t => t.stop()); } catch { /* ignore */ }
      try { voiceBridge.cancel(); } catch { /* ignore */ }
      return;
    }

    let ctx;
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
    } catch {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
    }

    voiceStream = stream;
    voiceCtx = ctx;
    voiceResample = makeResampler(ctx.sampleRate);
    voiceSource = ctx.createMediaStreamSource(stream);
    voiceNode = ctx.createScriptProcessor(4096, 1, 1);

    let pending = [];
    let pendingLen = 0;
    voiceNode.onaudioprocess = (e) => {
      if (!voiceListening) return;
      const out = e.outputBuffer.getChannelData(0);
      if (out) out.fill(0);
      const chunk = voiceResample(e.inputBuffer.getChannelData(0));
      if (chunk.length) { pending.push(chunk); pendingLen += chunk.length; }
      if (pendingLen >= 1600) {
        const merged = new Float32Array(pendingLen);
        let offset = 0;
        for (const c of pending) { merged.set(c, offset); offset += c.length; }
        pending = [];
        pendingLen = 0;
        try { voiceBridge.audio(Array.from(merged)); } catch { /* ignore */ }
      }
    };

    voiceSource.connect(voiceNode);
    voiceNode.connect(ctx.destination);
    if (ctx.state === 'suspended') { try { await ctx.resume(); } catch { /* ignore */ } }

    $('q').value = '';
    hideSuggestions();
    voiceListening = true;
    setListeningUi(true);
    setVoiceStatus('Слушаю… Говорите, текст появится в строке', false);
    $('q').focus();

    voiceSafety = setTimeout(() => { if (voiceListening) stopListening(); }, 25000);
  } catch (err) {
    if (myToken !== voiceToken) return;
    releaseMic();
    voiceListening = false;
    setListeningUi(false);
    setVoiceStatus(errorText(err), true);
  } finally {
    voiceStarting = false;
    $('micBtn').classList.remove('starting');
  }
}

async function stopListening() {
  if (!voiceListening) return;
  voiceListening = false;
  releaseMic();
  setListeningUi(false);
  setVoiceStatus('Распознаём…', false);
  try {
    const res = await voiceBridge.stop();
    if (res && res.text) await applyVoiceResult(res);
    else if (!res || !res.text) {
      const cur = $('q').value.trim();
      if (cur) setVoiceStatus('Распознано — Enter для поиска или «Режим ИИ»', false);
      else setVoiceStatus('Ничего не удалось разобрать. Попробуйте ещё раз.', true);
    }
  } catch (err) {
    setVoiceStatus('Не удалось завершить распознавание', true);
  }
}

function cancelListening() {
  if (!voiceListening && !voiceStarting) return;
  voiceToken++;
  const was = voiceListening;
  voiceListening = false;
  releaseMic();
  setListeningUi(false);
  if (was || voiceBridge) { try { voiceBridge.cancel(); } catch { /* ignore */ } }
}

function toggleListening() {
  if (voiceStarting) return;
  if (voiceListening) stopListening();
  else startListening();
}

$('micBtn').addEventListener('click', toggleListening);

if (voiceBridge) {
  voiceBridge.onPartial((p) => {
    if (!voiceListening) return;
    if (p && p.text) {
      $('q').value = p.text;
      try { $('q').setSelectionRange(p.text.length, p.text.length); } catch { /* ignore */ }
    }
  });

  voiceBridge.onResult((res) => {
    if (!voiceListening) return; // already handled by manual stop
    voiceListening = false;
    releaseMic();
    setListeningUi(false);
    applyVoiceResult(res);
  });

  voiceBridge.onError((p) => {
    if (!voiceListening) return;
    voiceListening = false;
    releaseMic();
    setListeningUi(false);
    setVoiceStatus('Ошибка распознавания: ' + ((p && p.error) || 'неизвестная'), true);
  });
}

document.addEventListener('keydown', (e) => {
  const key = (e.key || '').toLowerCase();
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && (key === 'm' || key === 'ь')) {
    e.preventDefault();
    toggleListening();
    return;
  }
  if (e.key === 'Escape' && (voiceListening || voiceStarting)) {
    e.preventDefault();
    cancelListening();
    setVoiceStatus('', false);
  }
});

/* ----------------------------------------------------------- quick links */

const PALETTES = [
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
  return PALETTES[hash % PALETTES.length];
}

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; }
}

function renderLinks(links) {
  const box = $('links');
  box.textContent = '';

  links.forEach((link) => {
    const [c1, c2] = paletteFor(link.title || link.url);
    const tile = document.createElement('a');
    tile.className = 'tile';
    tile.href = link.url;
    tile.title = link.url;

    const ico = document.createElement('div');
    ico.className = 'tile-ico';
    ico.style.background = `linear-gradient(145deg, ${c1}, ${c2})`;
    ico.textContent = (link.title || '?').trim().charAt(0).toUpperCase();

    const img = new Image();
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    img.src = `https://icons.duckduckgo.com/ip3/${encodeURIComponent(hostOf(link.url))}.ico`;
    img.addEventListener('load', () => { if (img.naturalWidth > 0) ico.appendChild(img); });
    img.addEventListener('error', () => img.remove());

    const name = document.createElement('span');
    name.className = 'tile-name';
    name.textContent = link.title || hostOf(link.url);

    tile.append(ico, name);
    tile.addEventListener('click', (e) => {
      e.preventDefault();
      if (bridge) bridge.open(link.url);
      else location.href = link.url;
    });

    box.appendChild(tile);
  });
}

if (bridge) {
  bridge.info().then((info) => {
    renderLinks(info.links || []);
    const placeholders = {
      google: 'Поиск в Google или адрес сайта',
      yandex: 'Поиск в Яндексе или адрес сайта',
      ddg: 'Поиск в DuckDuckGo или адрес сайта'
    };
    const names = { google: 'Google', yandex: 'Яндекс', ddg: 'DuckDuckGo' };
    $('q').placeholder = placeholders[info.engine] || placeholders.google;
    engineName = names[info.engine] || 'Google';
  }).catch(() => {});
}

/* --------------------------------------------------- поддержать проект */

const DONATION_ALERTS_URL = 'https://www.donationalerts.com/r/artemkaboost';
const supportBtn = $('supportBtn');
if (supportBtn) {
  supportBtn.addEventListener('click', () => {
    if (bridge) bridge.open(DONATION_ALERTS_URL);
    else location.href = DONATION_ALERTS_URL;
  });
}

$('q').focus();
