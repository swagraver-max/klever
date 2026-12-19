/* Темы оформления Клевера: общие для main-процесса и страниц. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.KleverThemes = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const THEMES = [
    { id: 'violet', name: 'Фиолетовые сумерки', hint: 'Снежные горы в фиолетовых сумерках', accent: '#b79bff', accent2: '#7c5cff', c1: '#e2d6ff', c2: '#6a2f9e' },
    { id: 'emerald', name: 'Изумруд', hint: 'Северное сияние над зелёными хребтами', accent: '#3ce39a', accent2: '#17c98a', c1: '#9dffd6', c2: '#1f6a63' },
    { id: 'ocean', name: 'Ледяной океан', hint: 'Голубые ледники в морозной дымке', accent: '#5cc8ff', accent2: '#2f8fff', c1: '#b9e6ff', c2: '#2c62a8' },
    { id: 'sunset', name: 'Закат в горах', hint: 'Пламенеющее небо над розовыми пиками', accent: '#ff9d5c', accent2: '#ff5f8f', c1: '#ffd0a8', c2: '#c4486a' },
    { id: 'rose', name: 'Розовый рассвет', hint: 'Нежные сумерки и сиреневые вершины', accent: '#ff8fc7', accent2: '#c56bff', c1: '#ffd0e8', c2: '#c46aa8' },
    { id: 'midnight', name: 'Полночь', hint: 'Звёздная ночь над синими хребтами', accent: '#8fb4ff', accent2: '#5f7dff', c1: '#c9d9ff', c2: '#1f3a7a' },
    { id: 'gold', name: 'Золотая осень', hint: 'Тёплое золото на закате', accent: '#ffcc66', accent2: '#ff9f43', c1: '#ffe9b8', c2: '#a8522e' },
    { id: 'crimson', name: 'Багровый пик', hint: 'Алые вершины в багровом небе', accent: '#ff6b81', accent2: '#e0384f', c1: '#ffb3bf', c2: '#8a1e44' }
  ];
  const DEFAULT_THEME = 'violet';
  const KEY = 'klever-theme';

  function isValid(id) {
    return THEMES.some(t => t.id === id);
  }

  function cached() {
    try {
      if (typeof localStorage === 'undefined') return '';
      const v = localStorage.getItem(KEY);
      return isValid(v) ? v : '';
    } catch { return ''; }
  }

  function apply(id) {
    const t = isValid(id) ? id : DEFAULT_THEME;
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', t);
    }
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, t);
    } catch { /* ignore */ }
    return t;
  }

  const api = { THEMES, DEFAULT_THEME, isValid, cached, apply };

  if (typeof document !== 'undefined') {
    apply(cached() || DEFAULT_THEME);
    if (typeof window !== 'undefined' && window.kleverTheme) {
      const br = window.kleverTheme;
      try {
        Promise.resolve(br.get()).then((id) => { if (isValid(id)) apply(id); }).catch(() => {});
        br.on((id) => { if (isValid(id)) apply(id); });
      } catch { /* ignore */ }
    }
  }

  return api;
});
