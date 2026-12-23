'use strict';

const api = window.kleverMenu;
const T = window.KleverThemes;
const themesBox = document.getElementById('themes');
const updateCard = document.getElementById('updateCard');
const updVersion = document.getElementById('updVersion');
const updBadge = document.getElementById('updBadge');
const updDesc = document.getElementById('updDesc');
const updBtn = document.getElementById('updBtn');
const updProgress = document.getElementById('updProgress');
const updFill = document.getElementById('updFill');
const updNote = document.getElementById('updNote');
const versionSub = document.getElementById('versionSub');
const planName = document.getElementById('planName');
const planHint = document.getElementById('planHint');
const subCard = document.getElementById('subCard');
const plansQuickBtn = document.getElementById('plansQuickBtn');
const devtoolsBtn = document.getElementById('devtoolsBtn');

let engine = 'google';
let theme = T ? T.cached() || T.DEFAULT_THEME : '';
let background = 'mountains';
let lastUpdate = { status: 'checking', currentVersion: '', latestVersion: '', progress: 0, error: '' };

const PLAN_NAMES = { free: 'Free', plus: 'Клевер Плюс', pro: 'Клевер Плюс Про' };
const PLAN_HINTS = {
  free: 'Базовые возможности',
  plus: 'Расширенные возможности',
  pro: 'Максимум возможностей'
};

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

function ensureCustomBgButton() {
  const box = document.getElementById('backgrounds');
  if (!box || box.querySelector('.bg-choice[data-bg="custom"]')) return;
  const btn = document.createElement('button');
  btn.className = 'bg-choice';
  btn.dataset.bg = 'custom';
  btn.title = 'Своя картинка из Настроек → Оформление';
  btn.textContent = 'Своя';
  box.appendChild(btn);
}

function renderDeveloperMode(isDev) {
  const show = isDev === true;
  if (subCard) subCard.hidden = !show;
  if (plansQuickBtn) plansQuickBtn.hidden = !show;
  if (devtoolsBtn) devtoolsBtn.hidden = !show;
}

function renderPlan(plan) {
  const tier = plan && typeof plan === 'object' ? plan.tier : String(plan || 'free');
  const id = PLAN_NAMES[tier] ? tier : 'free';
  if (planName) planName.textContent = PLAN_NAMES[id];
  if (planHint) planHint.textContent = PLAN_HINTS[id];
  if (plan && typeof plan === 'object' && typeof plan.developer === 'boolean') renderDeveloperMode(plan.developer);
}

function fmtMb(bytes) {
  return (Number(bytes || 0) / (1024 * 1024)).toFixed(1);
}

function setBadge(text, tone) {
  if (!updBadge) return;
  updBadge.textContent = text;
  updBadge.className = 'upd-badge' + (tone ? ' tone-' + tone : '');
}

function renderUpdate(state) {
  if (!state) return;
  lastUpdate = state;
  const cur = state.currentVersion || '';
  const latest = state.latestVersion || '';
  const status = state.status || 'idle';
  if (versionSub && cur) versionSub.textContent = 'Клевер ' + cur + ' · движок Chromium';

  if (updProgress) updProgress.hidden = true;
  if (updNote) { updNote.hidden = true; updNote.textContent = ''; }
  if (updBtn) {
    updBtn.disabled = false;
    updBtn.textContent = 'Проверить';
    updBtn.dataset.upd = 'check';
  }

  if (status === 'checking') {
    if (updVersion) updVersion.textContent = cur ? 'Клевер ' + cur : 'Проверка…';
    setBadge('проверяем…', '');
    if (updDesc) updDesc.textContent = 'Ищем новую версию Клевера на GitHub…';
    if (updBtn) { updBtn.disabled = true; updBtn.textContent = 'Проверяем…'; }
    return;
  }

  if (status === 'idle') {
    if (updVersion) updVersion.textContent = cur ? 'Клевер ' + cur : 'Клевер';
    setBadge('не проверялось', '');
    if (updDesc) updDesc.textContent = 'Нажмите «Проверить», чтобы узнать о новой версии на GitHub.';
    return;
  }

  if (status === 'up-to-date') {
    if (updVersion) updVersion.textContent = 'Клевер ' + cur;
    setBadge('последняя версия', 'ok');
    const time = state.checkedAt ? new Date(state.checkedAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : '';
    if (updDesc) {
      updDesc.textContent = latest && latest !== cur
        ? 'Установлена ' + cur + ', на GitHub — ' + latest + ' (у вас свежее).' + (time ? ' Проверено в ' + time + '.' : '')
        : 'Установлена ' + cur + ' — это последняя версия на GitHub.' + (time ? ' Проверено в ' + time + '.' : '');
    }
    return;
  }

  if (status === 'available' || status === 'downloading') {
    const pct = Math.max(0, Math.min(100, Number(state.progress) || 0));
    if (updVersion) updVersion.textContent = 'Клевер ' + cur + ' → ' + latest;
    setBadge(status === 'available' ? 'найдена ' + latest : pct + '%', 'info');
    if (updDesc) {
      updDesc.textContent = status === 'available'
        ? 'На GitHub найдена версия ' + latest + ' (установлена ' + cur + '). Готовим загрузку…'
        : 'На GitHub найдена версия ' + latest + '. Скачиваем обновление: ' + pct + '% (' + fmtMb(state.downloadedBytes) + ' / ' + fmtMb(state.totalBytes) + ' МБ).';
    }
    if (updProgress) {
      updProgress.hidden = false;
      if (updFill) updFill.style.width = pct + '%';
    }
    if (updBtn) { updBtn.disabled = true; updBtn.textContent = 'Загрузка…'; }
    return;
  }

  if (status === 'ready') {
    if (updVersion) updVersion.textContent = 'Клевер ' + cur + ' → ' + latest;
    setBadge('готово к установке', 'ok');
    if (updDesc) updDesc.textContent = 'На GitHub доступна версия ' + latest + ' (установлена ' + cur + '). Обновление скачано и готово.';
    if (updProgress) {
      updProgress.hidden = false;
      if (updFill) updFill.style.width = '100%';
    }
    if (updNote) {
      updNote.hidden = false;
      updNote.textContent = state.canInstall
        ? 'После установки Клевер перезапустится. Вкладки и данные сохранятся.'
        : 'Автоустановка работает в установленной версии Клевера.';
    }
    if (updBtn) { updBtn.disabled = false; updBtn.textContent = 'Установить'; updBtn.dataset.upd = 'install'; }
    return;
  }

  if (status === 'installing') {
    if (updVersion) updVersion.textContent = 'Клевер ' + cur + ' → ' + latest;
    setBadge('устанавливаем…', 'info');
    if (updDesc) updDesc.textContent = 'Применяем обновление ' + latest + ' и перезапускаем Клевер…';
    if (updProgress) {
      updProgress.hidden = false;
      if (updFill) updFill.style.width = '100%';
    }
    if (updBtn) { updBtn.disabled = true; updBtn.textContent = 'Установка…'; }
    return;
  }

  if (status === 'error') {
    if (updVersion) updVersion.textContent = cur ? 'Клевер ' + cur : 'Клевер';
    setBadge('ошибка проверки', 'warn');
    if (updDesc) {
      updDesc.textContent = latest && latest !== cur
        ? 'Найдена версия ' + latest + ', но не удалось её скачать: ' + (state.error || 'неизвестная ошибка')
        : (state.error || 'Не удалось проверить обновления');
    }
    if (updNote) {
      updNote.hidden = false;
      updNote.textContent = 'Проверьте подключение к интернету и попробуйте ещё раз.';
    }
    if (updBtn) { updBtn.disabled = false; updBtn.textContent = 'Повторить'; updBtn.dataset.upd = 'check'; }
  }
}

async function checkUpdate(manual) {
  if (!api || !api.updateCheck) return;
  lastUpdate = { ...lastUpdate, status: 'checking', error: '' };
  renderUpdate(lastUpdate);
  try {
    const st = await api.updateCheck();
    if (st) renderUpdate(st);
  } catch (err) {
    renderUpdate({ ...lastUpdate, status: 'error', error: 'Не удалось связаться с GitHub' });
  }
}

async function installUpdate() {
  if (!api || !api.updateInstall) return;
  if (updBtn) { updBtn.disabled = true; updBtn.textContent = 'Установка…'; }
  try {
    const res = await api.updateInstall();
    if (res && res.ok) {
      renderUpdate({ ...lastUpdate, status: 'installing' });
    } else {
      if (updNote) {
        updNote.hidden = false;
        updNote.textContent = (res && res.error) || 'Не удалось установить обновление.';
      }
      if (updBtn) { updBtn.disabled = false; updBtn.textContent = 'Установить'; }
    }
  } catch (err) {
    if (updNote) {
      updNote.hidden = false;
      updNote.textContent = 'Не удалось установить обновление.';
    }
    if (updBtn) { updBtn.disabled = false; updBtn.textContent = 'Установить'; }
  }
}

renderThemes();
markTheme();
markBackground();

if (api) {
  if (api.onUpdate) {
    api.onUpdate((state) => renderUpdate(state));
  }
  if (api.onPlan) {
    api.onPlan((plan) => renderPlan(plan));
  }
  if (api.updateState) {
    api.updateState().then((state) => { if (state) renderUpdate(state); }).catch(() => {});
  }
  if (api.state) {
    api.state().then((s) => {
      if (!s) return;
      if (s.engine) engine = s.engine;
      if (T && T.isValid(s.theme)) theme = s.theme;
      if (s.background) background = s.background;
      if (s.customBackground) ensureCustomBgButton();
      if (s.version && versionSub) versionSub.textContent = 'Клевер ' + s.version + ' · движок Chromium';
      renderDeveloperMode(s.developer === true);
      if (s.plan) renderPlan(s.plan);
      markEngine();
      markTheme();
      markBackground();
    }).catch(() => {});
  }
}

if (updBtn) {
  updBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (updBtn.dataset.upd === 'install') installUpdate();
    else checkUpdate(true);
  });
}

document.addEventListener('click', (e) => {
  if (e.target.closest('#updateCard')) return;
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
