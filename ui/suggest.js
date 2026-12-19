'use strict';

const api = window.kleverSuggest;
const card = document.getElementById('card');

let items = [];
let index = 0;
let query = '';

const ICONS = {
  search: '<svg viewBox="0 0 20 20"><circle cx="9" cy="9" r="4.6" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M12.6 12.6L16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
  url: '<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="6.2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M3.8 10h12.4M10 3.8c2.2 1.9 2.2 10.5 0 12.4M10 3.8c-2.2 1.9-2.2 10.5 0 12.4" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
  history: '<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="6.2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10 6.4V10l2.4 1.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  bookmark: '<svg viewBox="0 0 20 20"><path d="M5.4 3.6h9.2v12.8L10 13.2l-4.6 3.2V3.6z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>'
};

function appendHighlighted(el, text, q) {
  const src = String(text || '');
  const needle = String(q || '').trim();
  if (!needle) { el.textContent = src; return; }
  const i = src.toLowerCase().indexOf(needle.toLowerCase());
  if (i < 0) { el.textContent = src; return; }
  el.append(document.createTextNode(src.slice(0, i)));
  const b = document.createElement('b');
  b.textContent = src.slice(i, i + needle.length);
  el.append(b, document.createTextNode(src.slice(i + needle.length)));
}

function mark() {
  for (const row of card.children) row.classList.toggle('on', Number(row.dataset.i) === index);
}

function render(payload) {
  items = (payload && payload.items) || [];
  index = Number.isInteger(payload && payload.index) ? payload.index : 0;
  query = (payload && payload.query) || '';
  card.textContent = '';
  if (!items.length) { api.size(54); return; }

  items.forEach((item, i) => {
    const row = document.createElement('div');
    row.className = 'si' + (i === index ? ' on' : '');
    row.dataset.i = String(i);

    const ico = document.createElement('span');
    ico.className = 'ico';
    ico.innerHTML = ICONS[item.kind] || ICONS.search;

    const txt = document.createElement('span');
    txt.className = 'txt';
    appendHighlighted(txt, item.text, query);

    row.append(ico, txt);
    if (item.sub) {
      const sub = document.createElement('span');
      sub.className = 'sub';
      sub.textContent = item.sub;
      row.append(sub);
    }
    row.addEventListener('mousedown', (e) => {
      e.preventDefault();
      api.pick(i);
    });
    card.appendChild(row);
  });

  requestAnimationFrame(() => {
    api.size(Math.ceil(card.getBoundingClientRect().height) + 12);
  });
}

api.onRender(render);
api.onHighlight((i) => {
  if (!Number.isInteger(i)) return;
  index = i;
  mark();
});
