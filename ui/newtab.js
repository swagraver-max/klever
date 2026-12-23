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

function applyBackground(payload) {
  const info = payload && typeof payload === 'object' ? payload : { id: payload, custom: '' };
  const allowed = ['mountains', 'sakura', 'blossom', 'minecraft', 'custom'];
  const custom = typeof info.custom === 'string' ? info.custom : '';
  let id = allowed.includes(String(info.id)) ? String(info.id) : 'mountains';
  if (id === 'custom' && !custom) id = 'mountains';
  document.body.dataset.background = id;
  const photo = $('photoBackground');
  if (photo) photo.style.backgroundImage = id === 'custom' ? `url("${custom.replace(/"/g, '%22').replace(/[\r\n]/g, '')}")` : '';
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

const BRAND_ICONS = [
  {
    match: ['google.com', 'google.ru'],
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.3 6.1 29.4 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.3 6.1 29.4 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.3-2.3 4.3-4.1 5.6l6.2 5.2C41.4 34.7 44 29.8 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>'
  },
  {
    match: ['youtube.com', 'youtu.be'],
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect x="2" y="5" width="20" height="14" rx="4" fill="#FF0000"/><path d="M10 9l6 3-6 3z" fill="#fff"/></svg>'
  },
  {
    match: ['github.com'],
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#e6e9ef" d="M12 .5C5.7.5.5 5.7.5 12c0 5.1 3.3 9.4 7.9 10.9.6.1.8-.3.8-.6v-2c-3.2.7-3.9-1.4-3.9-1.4-.5-1.3-1.3-1.7-1.3-1.7-1-.7.1-.7.1-.7 1.1.1 1.7 1.2 1.7 1.2 1 1.7 2.6 1.2 3.3.9.1-.7.4-1.2.7-1.5-2.6-.3-5.3-1.3-5.3-5.7 0-1.3.5-2.3 1.2-3.1-.1-.3-.5-1.5.1-3.1 0 0 1-.3 3.2 1.2a11 11 0 0 1 5.8 0c2.2-1.5 3.2-1.2 3.2-1.2.6 1.6.2 2.8.1 3.1.8.8 1.2 1.8 1.2 3.1 0 4.4-2.7 5.4-5.3 5.7.4.4.8 1.1.8 2.4v3c0 .3.2.7.8.6A11.5 11.5 0 0 0 23.5 12C23.5 5.7 18.3.5 12 .5z"/></svg>'
  },
  {
    match: ['wikipedia.org'],
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#f5f6f8"/><path fill="#111" d="M5.3 7.6h3.1l1.5 6.2 1.7-6.2h1.9l1.7 6.2 1.5-6.2h2l-2.7 8.8h-2.3l-1.6-5.7-1.6 5.7H8z"/></svg>'
  },
  {
    match: ['vk.com', 'vk.ru'],
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#0077FF"/><path fill="#fff" d="M12.9 16.7c-5.2 0-8.3-3.6-8.4-9.5h2.6c.1 4.4 2 6.3 3.6 6.7V7.2h2.5v4c1.5-.2 3.1-1.7 3.6-4h2.5c-.4 2.9-2.1 4.4-3.2 5.1 1.1.5 3 1.8 3.8 4.4h-2.7c-.5-1.7-2-3.1-3.8-3.3v3.3h-.5z"/></svg>'
  },
  {
    match: ['telegram.org', 't.me', 'telegram.me'],
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#29A9EB"/><path fill="#fff" d="M6.6 11.7l9.4-3.7c.5-.2.9 0 .8.7l-1.6 7.6c-.1.6-.5.7-1 .4l-2.7-2-1.3 1.2c-.1.2-.3.3-.6.3l.2-2.8 5.1-4.6c.2-.2 0-.3-.3-.1l-6.3 4-2.7-.8c-.6-.2-.6-.6.1-.8z"/></svg>'
  },
  {
    match: ['twitch.tv'],
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#9146FF" d="M4.2 3L3 6.3v11.4h4v2.6h2.6l2.6-2.6h4.2L21 13V3H4.2zm14.9 9.2l-2.6 2.6h-4.2l-2.6 2.6v-2.6H6.5V4.7h12.6v7.5z"/><path d="M12.3 7.2v4.2M16.3 7.2v4.2" stroke="#9146FF" stroke-width="1.6" stroke-linecap="round"/></svg>'
  },
  {
    match: ['habr.com'],
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#FF6D00"/><path fill="#fff" d="M7 6h2.3v4.6h5.4V6H17v12h-2.3v-5.2H9.3V18H7z"/></svg>'
  },
  {
    match: ['yandex.ru', 'ya.ru', 'yandex.com'],
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#f5f6f8"/><text x="12" y="16.9" text-anchor="middle" font-family="Arial, Segoe UI, sans-serif" font-size="13" font-weight="700" fill="#FC3F1D">Я</text></svg>'
  },
  {
    match: ['mail.ru'],
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#005FF9"/><text x="12" y="17" text-anchor="middle" font-family="Arial, Segoe UI, sans-serif" font-size="15" font-weight="700" fill="#fff">@</text></svg>'
  },
  {
    match: ['ok.ru'],
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#EE8208"/><text x="12" y="16.4" text-anchor="middle" font-family="Arial, Segoe UI, sans-serif" font-size="11" font-weight="700" fill="#fff">OK</text></svg>'
  },
  {
    match: ['dzen.ru'],
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#1c1f26"/><path fill="#fff" d="M12 5.2l4.6 6.8h-3v6.8h-3.2v-6.8h-3z"/></svg>'
  },
  {
    match: ['rutube.ru'],
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#FF133A"/><path d="M9 7.6l7 4.4-7 4.4z" fill="#fff"/></svg>'
  },
  {
    match: ['ozon.ru'],
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#005BFF"/><circle cx="12" cy="12" r="5.2" fill="none" stroke="#fff" stroke-width="2.4"/></svg>'
  },
  {
    match: ['wildberries.ru', 'wb.ru'],
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#CB11AB"/><path fill="#fff" d="M5.2 7.6h2l1 5.4 1.1-5.4h1.8l1.1 5.4 1-5.4h2l-1.9 8.8h-2.2l-1-4.7-1 4.7H7.1z"/></svg>'
  },
  {
    match: ['steamcommunity.com', 'steampowered.com'],
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#1b2838"/><circle cx="15.6" cy="8.6" r="2.3" fill="none" stroke="#c7d5e0" stroke-width="1.6"/><circle cx="15.6" cy="8.6" r="0.9" fill="#c7d5e0"/><path d="M4.6 13.9l5.3 2.1" stroke="#c7d5e0" stroke-width="1.6" stroke-linecap="round"/><circle cx="10.6" cy="16.4" r="1.9" fill="none" stroke="#c7d5e0" stroke-width="1.6"/></svg>'
  }
];

function iconDataUri(svg) {
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

function brandIconFor(host) {
  const h = String(host || '').toLowerCase();
  for (const item of BRAND_ICONS) {
    if (item.match.some(m => h === m || h.endsWith('.' + m))) return iconDataUri(item.svg);
  }
  return '';
}

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return String(url || ''); }
}

function setTileIcon(ico, src) {
  ico.textContent = '';
  let img = ico.querySelector('img');
  if (!img) {
    img = new Image();
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    ico.appendChild(img);
  }
  img.src = src;
  ico.classList.add('has-icon');
}

function loadFallbackFavicon(ico, link) {
  const host = hostOf(link.url);
  let origin = '';
  try { origin = new URL(link.url).origin; } catch { /* ignore */ }
  const candidates = [];
  if (origin && /^https?:/i.test(origin)) candidates.push(origin + '/favicon.ico');
  candidates.push('https://www.google.com/s2/favicons?sz=64&domain=' + encodeURIComponent(host));
  const probe = new Image();
  probe.referrerPolicy = 'no-referrer';
  let i = 0;
  const next = () => {
    if (i >= candidates.length) { probe.onload = probe.onerror = null; return; }
    probe.src = candidates[i++];
  };
  probe.onload = () => {
    if (probe.naturalWidth > 0) {
      setTileIcon(ico, probe.currentSrc || probe.src);
      probe.onload = probe.onerror = null;
    } else next();
  };
  probe.onerror = () => next();
  next();
}

function renderLinks(links) {
  const box = $('links');
  box.textContent = '';

  links.forEach((link) => {
    const host = hostOf(link.url);
    const tile = document.createElement('a');
    tile.className = 'tile';
    tile.href = link.url;
    tile.title = host;

    const ico = document.createElement('div');
    ico.className = 'tile-ico';
    ico.textContent = (String(link.title || host || '?').trim().charAt(0) || '?').toUpperCase();

    const builtin = brandIconFor(host);
    if (builtin) setTileIcon(ico, builtin);
    else loadFallbackFavicon(ico, link);

    const name = document.createElement('span');
    name.className = 'tile-name';
    name.textContent = link.title || host;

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
