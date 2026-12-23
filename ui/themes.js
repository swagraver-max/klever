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
    { id: 'crimson', name: 'Багровый пик', hint: 'Алые вершины в багровом небе', accent: '#ff6b81', accent2: '#e0384f', c1: '#ffb3bf', c2: '#8a1e44' },
    { id: 'coral', name: 'Коралл', hint: 'Тёплый коралловый закат', accent: '#ff8d7a', accent2: '#e05a4f', c1: '#ffd9d1', c2: '#8c2f36' },
    { id: 'tangerine', name: 'Мандарин', hint: 'Сочный оранжевый', accent: '#ffab5e', accent2: '#e07a2a', c1: '#ffe3c2', c2: '#8f4a1c' },
    { id: 'honey', name: 'Медовый', hint: 'Тёплое золото', accent: '#f0c65a', accent2: '#cf9a2e', c1: '#fff0c2', c2: '#775312' },
    { id: 'lime', name: 'Лайм', hint: 'Свежий лаймовый', accent: '#b4e469', accent2: '#7eae3c', c1: '#e8ffc4', c2: '#3f5a1e' },
    { id: 'forest', name: 'Хвойный лес', hint: 'Глубокий зелёный', accent: '#5fc787', accent2: '#2f8e5a', c1: '#c9f2d8', c2: '#15402c' },
    { id: 'teal', name: 'Бирюза', hint: 'Морская бирюза', accent: '#4fd2c2', accent2: '#1e9d97', c1: '#c7f6f1', c2: '#0d4447' },
    { id: 'cyan', name: 'Ледяной бриз', hint: 'Прохладный голубой', accent: '#5fd4ee', accent2: '#2a9dc2', c1: '#cbf2fc', c2: '#11445a' },
    { id: 'sky', name: 'Небо', hint: 'Ясное небо', accent: '#7bb6ff', accent2: '#3b7fe0', c1: '#d6e8ff', c2: '#1b3f78' },
    { id: 'indigo', name: 'Индиго', hint: 'Глубокий сине-фиолетовый', accent: '#8f8cff', accent2: '#5b57d6', c1: '#dddbff', c2: '#2b2a75' },
    { id: 'plum', name: 'Слива', hint: 'Сочная слива', accent: '#c48bf0', accent2: '#8d4fc4', c1: '#ecd5ff', c2: '#4a2470' },
    { id: 'magenta', name: 'Фуксия', hint: 'Яркая фуксия', accent: '#f08ae0', accent2: '#c04bb3', c1: '#fbd3f5', c2: '#6b1f66' },
    { id: 'sakura', name: 'Сакура', hint: 'Нежно-розовый', accent: '#ff9ec0', accent2: '#e06093', c1: '#ffdbe9', c2: '#7a2748' },
    { id: 'terracotta', name: 'Терракота', hint: 'Тёплая глина', accent: '#e0836a', accent2: '#b5513d', c1: '#f6cfc3', c2: '#5c241c' },
    { id: 'sand', name: 'Песок', hint: 'Спокойный бежевый', accent: '#d9b98a', accent2: '#b08a54', c1: '#f3e6cf', c2: '#5e462a' },
    { id: 'graphite', name: 'Графит', hint: 'Строгий графитовый', accent: '#9aa7b8', accent2: '#62707f', c1: '#dfe5ec', c2: '#2b333c' },
    { id: 'mint', name: 'Мята', hint: 'Свежая мята', accent: '#7fe0c0', accent2: '#3aa98b', c1: '#d2f8ec', c2: '#155040' }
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
