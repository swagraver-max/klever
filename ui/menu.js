'use strict';

const api = window.kleverMenu;
const T = window.KleverThemes;
const themesBox = document.getElementById('themes');

let engine = 'google';
let theme = T ? T.cached() || T.DEFAULT_THEME : '';
let background = 'mountains';

function markEngine() {
  for (const btn of document.querySelectorAll('.eng')) {
    btn.classList.toggle('on', btn.dataset.eng === engine);
  }
}

function renderThemes() {
  if (!T || !themesBox) return;
  themesBox.textContent = '';
  for (const t of T.THEMES) {
    const b = document.createElement('button');
    b.className = 'th' + (t.id === theme ? ' on' : '');
    b.dataset.theme = t.id;
    b.title = t.hint || t.name;
    const sw = document.createElement('span');
    sw.className = 'sw';
    sw.style.background = 'linear-gradient(135deg,' + t.c1 + ',' + t.accent + ' 46%,' + t.c2 + ')';
    const nm = document.createElement('span');
    nm.className = 'nm';
    nm.textContent = t.name;
    b.append(sw, nm);
    themesBox.appendChild(b);
  }
}

function markTheme() {
  if (T) T.apply(theme);
  for (const btn of document.querySelectorAll('.th')) {
    btn.classList.toggle('on', btn.dataset.theme === theme);
  }
}

function markBackground() {
  for (const btn of document.querySelectorAll('.bg-choice')) btn.classList.toggle('on', btn.dataset.bg === background);
}

renderThemes();
markTheme();
markBackground();

if (api && api.state) {
  api.state().then((s) => {
    if (!s) return;
    if (s.engine) engine = s.engine;
    if (T && T.isValid(s.theme)) theme = s.theme;
    if (s.background) background = s.background;
    markEngine();
    markTheme();
    markBackground();
  }).catch(() => {});
}

document.addEventListener('click', (e) => {
  const th = e.target.closest('.th');
  if (th) {
    theme = th.dataset.theme;
    markTheme();
    api.act('theme:' + theme);
    return;
  }
  const eng = e.target.closest('.eng');
  if (eng) {
    engine = eng.dataset.eng;
    markEngine();
    api.act('engine:' + engine);
    return;
  }
  const bg = e.target.closest('.bg-choice');
  if (bg) {
    background = bg.dataset.bg;
    markBackground();
    api.act('background:' + background);
    return;
  }
  const item = e.target.closest('[data-act]');
  if (item) api.act(item.dataset.act);
});
