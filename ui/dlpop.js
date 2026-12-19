'use strict';

const bridge = window.kleverDownloads;
const card = document.querySelector('.card');
const listEl = document.getElementById('list');
const emptyEl = document.getElementById('empty');
const footEl = document.getElementById('foot');
const openPageBtn = document.getElementById('openPage');
const openFolderBtn = document.getElementById('openFolder');
const clearDoneBtn = document.getElementById('clearDone');

let state = { dir: '', items: [] };

const MAX_VISIBLE = 6;

const ICON_FILE = '<svg viewBox="0 0 20 20"><path d="M6 2.8h5.2L15 6.6v10.6H6V2.8z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M11.2 2.8v3.8H15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>';
const ICON_DOWN = '<svg viewBox="0 0 20 20"><path d="M10 3.4v9.2M6.2 9.2L10 13l3.8-3.8" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 15.6h12" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';
const ICON_PAUSE = '<svg viewBox="0 0 20 20"><path d="M7.2 5v10M12.8 5v10" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>';
const ICON_PLAY = '<svg viewBox="0 0 20 20"><path d="M7 4.6L15 10l-8 5.4V4.6z" fill="currentColor"/></svg>';
const ICON_CANCEL = '<svg viewBox="0 0 20 20"><path d="M5.6 5.6l8.8 8.8M14.4 5.6l-8.8 8.8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
const ICON_FOLDER = '<svg viewBox="0 0 20 20"><path d="M3 6.2c0-.7.5-1.2 1.2-1.2h3.4l1.6 1.8h6.6c.7 0 1.2.5 1.2 1.2v6.8c0 .7-.5 1.2-1.2 1.2H4.2c-.7 0-1.2-.5-1.2-1.2V6.2z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>';
const ICON_RETRY = '<svg viewBox="0 0 20 20"><path d="M15.2 8.2A5.6 5.6 0 1 0 16 11" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M15.6 4.4v3.9h-3.9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function fmtBytes(n) {
  n = Number(n) || 0;
  if (n < 1024) return Math.round(n) + ' Б';
  const units = ['КБ', 'МБ', 'ГБ', 'ТБ'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  const digits = v >= 100 ? 0 : 1;
  return v.toLocaleString('ru-RU', { maximumFractionDigits: digits }) + ' ' + units[i];
}

function fmtDate(ts) {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  } catch { return ''; }
}

function hostOfUrl(url) {
  try {
    const u = new URL(url);
    if (u.protocol === 'blob:' || u.protocol === 'data:') return 'файл со страницы';
    return u.hostname.replace(/^www\./, '');
  } catch { return ''; }
}

function stateLabel(d) {
  switch (d.state) {
    case 'progressing': return 'Загружается';
    case 'paused': return 'Пауза';
    case 'completed': return 'Готово';
    case 'cancelled': return 'Отменено';
    default: return 'Прервано';
  }
}

function isActive(d) {
  return d.state === 'progressing' || d.state === 'paused';
}

async function act(fn) {
  let res = null;
  try { res = await fn(); } catch { res = null; }
  if (res && res.state) applyState(res.state);
  return res;
}

function iconBtn(title, svg, onClick, cls) {
  const b = document.createElement('button');
  b.className = 'ibtn ' + (cls || '');
  b.title = title;
  b.setAttribute('aria-label', title);
  b.innerHTML = svg;
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick();
  });
  return b;
}

function buildRow(d) {
  const active = isActive(d);
  const row = document.createElement('div');
  row.className = 'dli' + (active ? ' active' : '') + (d.state === 'paused' ? ' paused' : '') + (d.state === 'completed' ? ' clickable' : '');
  row.dataset.id = d.id;

  const ico = document.createElement('div');
  ico.className = 'ico';
  ico.innerHTML = active ? ICON_DOWN : ICON_FILE;

  const main = document.createElement('div');
  main.className = 'main';

  const top = document.createElement('div');
  top.className = 'top';

  const nm = document.createElement('span');
  nm.className = 'nm';
  nm.textContent = d.name || 'файл';
  nm.title = d.savePath || d.name || '';

  const st = document.createElement('span');
  st.className = 'st state-' + (d.state || 'interrupted');
  st.textContent = stateLabel(d);

  top.append(nm, st);
  main.appendChild(top);

  const meta = document.createElement('div');
  meta.className = 'meta';
  const parts = [];
  if (active) {
    const total = Number(d.totalBytes) || 0;
    const got = Number(d.receivedBytes) || 0;
    if (total > 0) {
      const pct = Math.max(0, Math.min(100, Math.round((got / total) * 100)));
      parts.push(pct + '% · ' + fmtBytes(got) + ' из ' + fmtBytes(total));
    } else {
      parts.push(fmtBytes(got));
    }
    if (d.state === 'progressing' && d.speed > 0) parts.push(fmtBytes(d.speed) + '/с');
  } else {
    if (d.state === 'completed') parts.push(fmtBytes(d.totalBytes || d.receivedBytes));
    parts.push(fmtDate(d.finishedAt || d.startedAt));
    const host = hostOfUrl(d.url);
    if (host) parts.push(host);
  }
  meta.textContent = parts.filter(Boolean).join(' · ');
  meta.title = d.savePath || meta.textContent;
  main.appendChild(meta);

  if (active) {
    const bar = document.createElement('div');
    bar.className = 'bar';
    const fill = document.createElement('i');
    const total = Number(d.totalBytes) || 0;
    const got = Number(d.receivedBytes) || 0;
    const pct = total > 0 ? Math.max(0, Math.min(100, (got / total) * 100)) : 8;
    fill.style.width = pct.toFixed(1) + '%';
    bar.appendChild(fill);
    main.appendChild(bar);
  }

  if (d.state === 'completed') {
    main.addEventListener('click', () => { act(() => bridge.open(d.id)); });
  }

  const acts = document.createElement('div');
  acts.className = 'acts';

  if (d.state === 'progressing') {
    acts.append(
      iconBtn('Пауза', ICON_PAUSE, () => act(() => bridge.pause(d.id)), 'primary'),
      iconBtn('Отмена', ICON_CANCEL, () => act(() => bridge.cancel(d.id)), 'danger')
    );
  } else if (d.state === 'paused') {
    acts.append(
      iconBtn('Продолжить', ICON_PLAY, () => act(() => bridge.resume(d.id)), 'primary'),
      iconBtn('Отмена', ICON_CANCEL, () => act(() => bridge.cancel(d.id)), 'danger')
    );
  } else if (d.state === 'completed') {
    acts.append(
      iconBtn('В папке', ICON_FOLDER, () => act(() => bridge.show(d.id))),
      iconBtn('Удалить из списка', ICON_CANCEL, () => act(() => bridge.remove(d.id)), 'danger')
    );
  } else {
    if (d.url) acts.append(iconBtn('Повторить', ICON_RETRY, () => act(() => bridge.retry(d.id)), 'primary'));
    acts.append(iconBtn('Удалить из списка', ICON_CANCEL, () => act(() => bridge.remove(d.id)), 'danger'));
  }

  row.append(ico, main, acts);
  return row;
}

function reportSize() {
  requestAnimationFrame(() => {
    const h = Math.ceil(card.getBoundingClientRect().height) + 12;
    try { bridge.size(h); } catch { /* ignore */ }
  });
}

function render() {
  const items = Array.isArray(state.items) ? state.items.slice() : [];
  items.sort((a, b) => {
    const aa = isActive(a) ? 1 : 0;
    const bb = isActive(b) ? 1 : 0;
    if (aa !== bb) return bb - aa;
    return (b.startedAt || 0) - (a.startedAt || 0);
  });

  listEl.textContent = '';
  const has = items.length > 0;
  emptyEl.hidden = has;
  footEl.hidden = !has;
  openPageBtn.textContent = items.length > MAX_VISIBLE ? `Все загрузки (${items.length})` : 'Все загрузки';
  clearDoneBtn.disabled = !items.some(d => !isActive(d));

  if (has) {
    const frag = document.createDocumentFragment();
    for (const d of items.slice(0, MAX_VISIBLE)) frag.appendChild(buildRow(d));
    listEl.appendChild(frag);
  }
  reportSize();
}

function applyState(next) {
  if (!next || !Array.isArray(next.items)) return;
  state = next;
  render();
}

openPageBtn.addEventListener('click', () => bridge.openPage());
openFolderBtn.addEventListener('click', () => { act(() => bridge.openFolder()); });
clearDoneBtn.addEventListener('click', () => { act(() => bridge.clear()); });

bridge.onUpdate((p) => applyState(p));
bridge.state().then((p) => { if (p) applyState(p); }).catch(() => {});

const T = window.KleverThemes;
if (window.kleverTheme) {
  window.kleverTheme.get().then((id) => { if (T && T.isValid(id)) T.apply(id); }).catch(() => {});
  window.kleverTheme.on((id) => { if (T && T.isValid(id)) T.apply(id); });
}
