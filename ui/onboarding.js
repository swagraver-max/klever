'use strict';

(function () {
  const bridge = window.kleverOnboarding;
  const $ = (id) => document.getElementById(id);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const root = document.documentElement;

  if (!bridge) {
    $$('.step').forEach((s) => { s.hidden = true; });
    const fb = $('fallback');
    if (fb) fb.hidden = false;
    return;
  }

  const ENGINES = {
    google: 'Google',
    yandex: 'Яндекс',
    ddg: 'DuckDuckGo'
  };
  const BGS = {
    mountains: 'Горы',
    sakura: 'Сакура',
    blossom: 'Цветение',
    minecraft: 'Minecraft'
  };
  const PROVIDERS = {
    google: 'Google',
    yandex: 'Яндекс',
    vk: 'VK',
    mailru: 'Mail.ru',
    github: 'GitHub'
  };
  const THEMES = (window.KleverThemes && window.KleverThemes.THEMES) || [
    { id: 'violet', name: 'Фиолетовые сумерки', accent: '#b79bff', accent2: '#7c5cff', c1: '#e2d6ff', c2: '#6a2f9e' }
  ];
  const STEP_INDEX = { welcome: 0, search: 1, appearance: 2, ready: 3, signin: 3 };

  const state = {
    step: 'welcome',
    engine: 'google',
    theme: 'violet',
    background: 'mountains',
    bookmarksBar: true,
    busy: false
  };

  function themeById(id) {
    return THEMES.find((t) => t.id === id) || THEMES[0];
  }

  function themeName(id) {
    return themeById(id).name;
  }

  function applyThemeVars(id) {
    const t = themeById(id);
    root.style.setProperty('--accent', t.accent || '#9d80ff');
    root.style.setProperty('--accent2', t.accent2 || '#7c5cff');
    root.style.setProperty('--accent-hi', t.c1 || '#e2d6ff');
  }

  function showStep(name) {
    if (!Object.prototype.hasOwnProperty.call(STEP_INDEX, name)) return;
    state.step = name;
    $$('.step').forEach((section) => {
      const active = section.dataset.step === name;
      section.hidden = !active;
      section.classList.toggle('is-active', active);
    });
    const idx = STEP_INDEX[name];
    const label = $('stepLabel');
    if (label) label.textContent = name === 'signin' ? 'Последний шаг' : `Шаг ${idx + 1} из 4`;
    $$('#progressDots i').forEach((dot, i) => dot.classList.toggle('on', i <= idx));
    document.title = name === 'signin' ? 'Вход в Клевер' : 'Клевер — давайте настроим';

    const active = $$('.step').find((section) => section.dataset.step === name);
    const heading = active && active.querySelector('h1, h2');
    if (heading) {
      heading.setAttribute('tabindex', '-1');
      try { heading.focus({ preventScroll: true }); } catch { /* ignore */ }
    }
    const card = $('onboardingApp');
    if (card && card.scrollIntoView) {
      try { card.scrollIntoView({ block: 'nearest' }); } catch { /* ignore */ }
    }
  }

  function renderThemeGrid() {
    const grid = $('themeGrid');
    if (!grid) return;
    grid.textContent = '';
    THEMES.forEach((t) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'theme-card';
      btn.dataset.theme = t.id;
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', t.id === state.theme ? 'true' : 'false');
      btn.title = t.hint || t.name;

      const swatch = document.createElement('span');
      swatch.className = 'theme-swatch';
      swatch.style.background = `linear-gradient(135deg, ${t.c2 || '#6a2f9e'} 0%, ${t.accent2 || '#7c5cff'} 52%, ${t.c1 || '#e2d6ff'} 100%)`;

      const name = document.createElement('span');
      name.className = 'theme-name';
      name.textContent = t.name;

      btn.append(swatch, name);
      btn.addEventListener('click', () => selectTheme(t.id));
      grid.appendChild(btn);
    });
  }

  async function syncSettings(patch) {
    try {
      await bridge.apply(patch);
    } catch { /* Настройки можно применить ещё раз на шаге «Готово». */ }
  }

  function selectTheme(id) {
    if (!THEMES.some((t) => t.id === id)) return;
    state.theme = id;
    applyThemeVars(id);
    $$('#themeGrid [data-theme]').forEach((b) => {
      b.setAttribute('aria-checked', b.dataset.theme === id ? 'true' : 'false');
    });
    if (window.KleverThemes && typeof window.KleverThemes.apply === 'function') {
      try { window.KleverThemes.apply(id); } catch { /* ignore */ }
    }
    updatePreview();
    syncSettings({ theme: id });
  }

  function selectBackground(id) {
    if (!BGS[id]) return;
    state.background = id;
    $$('.bg-card').forEach((b) => {
      b.setAttribute('aria-checked', b.dataset.bg === id ? 'true' : 'false');
    });
    updatePreview();
    syncSettings({ background: id });
  }

  function selectEngine(id) {
    if (!ENGINES[id]) return;
    state.engine = id;
    $$('.engine-card').forEach((b) => {
      b.setAttribute('aria-checked', b.dataset.engine === id ? 'true' : 'false');
    });
    renderSummary();
    syncSettings({ engine: id });
  }

  function renderSummary() {
    const se = $('sumEngine');
    if (se) se.textContent = ENGINES[state.engine] || 'Google';
    const st = $('sumTheme');
    if (st) st.textContent = themeName(state.theme);
    const sb = $('sumBg');
    if (sb) sb.textContent = BGS[state.background] || 'Горы';
    const sm = $('sumBookmarks');
    if (sm) sm.textContent = state.bookmarksBar ? 'Включена' : 'Скрыта';
  }

  function updatePreview() {
    const mini = $('miniScene');
    if (mini) mini.setAttribute('data-bg', state.background);
    const pt = $('previewTheme');
    if (pt) pt.textContent = themeName(state.theme);
    const pb = $('previewBg');
    if (pb) pb.textContent = BGS[state.background] || state.background;
    renderSummary();
  }

  async function applyAll() {
    try {
      const res = await bridge.apply({
        engine: state.engine,
        theme: state.theme,
        background: state.background,
        bookmarksBar: !!state.bookmarksBar
      });
      if (res) {
        if (res.engine && ENGINES[res.engine]) state.engine = res.engine;
        if (res.theme && THEMES.some((t) => t.id === res.theme)) state.theme = res.theme;
        if (res.background && BGS[res.background]) state.background = res.background;
        state.bookmarksBar = res.bookmarksBar !== false;
      }
      return true;
    } catch {
      return false;
    }
  }

  async function finish(provider) {
    if (state.busy) return;
    state.busy = true;
    const status = $('signinStatus');
    const controls = $$('.provider-btn, #skipSigninBtn, #skipAllBtn, #finishSetupBtn');
    controls.forEach((b) => { b.disabled = true; });
    if (status) {
      const label = PROVIDERS[provider] || '';
      status.textContent = provider ? `Открываю ${label} для входа…` : 'Открываю Клевер…';
    }
    try {
      await bridge.finish({ provider: provider || '' });
    } catch {
      state.busy = false;
      controls.forEach((b) => { b.disabled = false; });
      if (status) status.textContent = 'Не удалось завершить настройку. Попробуйте ещё раз.';
    }
  }

  function bind() {
    const start = $('startBtn');
    if (start) start.addEventListener('click', () => showStep('search'));

    $$('[data-next]').forEach((b) => b.addEventListener('click', () => {
      const next = b.getAttribute('data-next');
      if (next === 'ready') renderSummary();
      if (next) showStep(next);
    }));

    $$('[data-back]').forEach((b) => b.addEventListener('click', () => {
      const back = b.getAttribute('data-back');
      if (back) showStep(back);
    }));

    $$('.engine-card').forEach((b) => b.addEventListener('click', () => selectEngine(b.dataset.engine)));
    $$('.bg-card').forEach((b) => b.addEventListener('click', () => selectBackground(b.dataset.bg)));

    const toggle = $('bookmarksBarToggle');
    if (toggle) {
      toggle.addEventListener('change', () => {
        state.bookmarksBar = !!toggle.checked;
        renderSummary();
        syncSettings({ bookmarksBar: state.bookmarksBar });
      });
    }

    const finishBtn = $('finishSetupBtn');
    if (finishBtn) {
      finishBtn.addEventListener('click', async () => {
        if (state.busy) return;
        finishBtn.disabled = true;
        const ok = await applyAll();
        finishBtn.disabled = false;
        if (!ok) {
          const status = $('signinStatus');
          if (status) status.textContent = 'Не удалось применить настройки. Попробуйте ещё раз.';
        }
        showStep('signin');
      });
    }

    const skipAll = $('skipAllBtn');
    if (skipAll) skipAll.addEventListener('click', () => finish(''));

    $$('.provider-btn').forEach((b) => b.addEventListener('click', () => finish(b.dataset.provider)));

    const skip = $('skipSigninBtn');
    if (skip) skip.addEventListener('click', () => finish(''));
  }

  async function load() {
    let info = null;
    try { info = await bridge.info(); } catch { info = null; }
    if (info) {
      if (info.engine && ENGINES[info.engine]) state.engine = info.engine;
      if (info.theme && THEMES.some((t) => t.id === info.theme)) state.theme = info.theme;
      if (info.background && BGS[info.background]) state.background = info.background;
      state.bookmarksBar = info.bookmarksBar !== false;
      const version = $('versionLabel');
      if (version && info.version) version.textContent = String(info.version);
    }
    applyThemeVars(state.theme);
    renderThemeGrid();
    $$('.engine-card').forEach((b) => {
      b.setAttribute('aria-checked', b.dataset.engine === state.engine ? 'true' : 'false');
    });
    $$('.bg-card').forEach((b) => {
      b.setAttribute('aria-checked', b.dataset.bg === state.background ? 'true' : 'false');
    });
    const toggle = $('bookmarksBarToggle');
    if (toggle) toggle.checked = !!state.bookmarksBar;
    updatePreview();
    bind();
    showStep('welcome');
  }

  load();
})();
