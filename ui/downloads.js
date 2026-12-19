'use strict';

const bridge = window.kleverDownloads;
const listEl = document.getElementById('itemsList');
const emptyEl = document.getElementById('empty');
const toastEl = document.getElementById('toast');
const openFolderBtn = document.getElementById('openFolder');
const clearDoneBtn = document.getElementById('clearDone');

let state = { dir: '', items: [] };
let toastTimer = null;

const FILE_ICON = '<svg viewBox="0 0 20 20"><path d="M6 2.8h5.2L15 6.6v10.6H6V2.8z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M11.2 2.8v3.8H15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>';
const DOWN_ICON = '<svg viewBox="0 0 20 20"><path d="M10 3.4v9.2M6.2 9.2L10 13l3.8-3.8" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 15.6h12" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';

function showToast(text) {
  if (!text) return;
  toastEl.textContent = text;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, 2600);
}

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

function makeButton(label, cls, onClick) {
  const b = document.createElement('button');
  b.className = 'btn small ' + cls;
  b.textContent = label;
  b.addEventListener('click', async () => {
    try { await onClick(); } catch { /* ignore */ }
  });
  return b;
}

async function act(fn) {
  let res = null;
  try { res = await fn(); } catch { res = null; }
  if (res && res.state) apply(res.state);
  if (res && res.ok === false && res.error) showToast(res.error);
  return res;
}

function buildRow(d) {
  const active = isActive(d);
  const row = document.createElement('div');
  row.className = 'dl' + (active ? ' active' : '') + (d.state === 'paused' ? ' paused' : '');
  row.dataset.id = d.id;

  const ico = document.createElement('div');
  ico.className = 'dl-ico';
  ico.innerHTML = active ? DOWN_ICON : FILE_ICON;

  const main = document.createElement('div');
  main.className = 'dl-main';

  const top = document.createElement('div');
  top.className = 'dl-top';

  const name = document.createElement('span');
  name.className = 'dl-name';
  name.textContent = d.name || 'файл';
  name.title = d.savePath || d.name || '';

  const st = document.createElement('span');
  st.className = 'dl-state state-' + (d.state || 'interrupted');
  st.textContent = stateLabel(d);

  top.append(name, st);
  main.appendChild(top);

  const meta = document.createElement('div');
  meta.className = 'dl-meta';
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
    if (d.state === 'paused') parts.push('на паузе');
    else if (d.speed > 0) parts.push(fmtBytes(d.speed) + '/с');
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
    bar.className = 'dl-bar';
    const fill = document.createElement('i');
    const total = Number(d.totalBytes) || 0;
    const got = Number(d.receivedBytes) || 0;
    const pct = total > 0 ? Math.max(0, Math.min(100, (got / total) * 100)) : 8;
    fill.style.width = pct.toFixed(1) + '%';
    bar.appendChild(fill);
    main.appendChild(bar);
  }

  const actions = document.createElement('div');
  actions.className = 'dl-actions';

  if (d.state === 'progressing') {
    actions.append(
      makeButton('Пауза', 'ghost', () => act(() => bridge.pause(d.id))),
      makeButton('Отмена', 'danger-ghost', () => act(() => bridge.cancel(d.id)))
    );
  } else if (d.state === 'paused') {
    actions.append(
      makeButton('Продолжить', 'primary', () => act(() => bridge.resume(d.id))),
      makeButton('Отмена', 'danger-ghost', () => act(() => bridge.cancel(d.id)))
    );
  } else if (d.state === 'completed') {
    actions.append(
      makeButton('Открыть', 'primary', () => act(() => bridge.open(d.id))),
      makeButton('В папке', 'ghost', () => act(() => bridge.show(d.id))),
      makeButton('Удалить', 'danger-ghost', () => act(() => bridge.remove(d.id)))
    );
  } else {
    if (d.url) actions.append(makeButton('Повторить', 'primary', () => act(() => bridge.retry(d.id))));
    actions.append(makeButton('Удалить', 'danger-ghost', () => act(() => bridge.remove(d.id))));
  }

  row.append(ico, main, actions);
  return row;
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
  if (!items.length) {
    emptyEl.hidden = false;
    clearDoneBtn.disabled = true;
    return;
  }
  emptyEl.hidden = true;
  clearDoneBtn.disabled = !items.some(d => !isActive(d));

  const frag = document.createDocumentFragment();
  for (const d of items) frag.appendChild(buildRow(d));
  listEl.appendChild(frag);
}

function apply(next) {
  if (!next || !Array.isArray(next.items)) return;
  state = next;
  render();
}

openFolderBtn.addEventListener('click', () => act(() => bridge.openFolder()));
clearDoneBtn.addEventListener('click', () => act(() => bridge.clear()));

if (bridge) {
  bridge.onUpdate(apply);
  bridge.state().then((s) => { if (s) apply(s); }).catch(() => {});
} else {
  emptyEl.hidden = false;
}
