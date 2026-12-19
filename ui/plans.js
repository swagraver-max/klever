'use strict';

(function () {
  const bridge = window.kleverPlans;
  const $ = (id) => document.getElementById(id);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  if (!bridge) {
    const wrap = document.querySelector('.wrap');
    if (wrap) {
      const box = document.createElement('div');
      box.className = 'fallback';
      const h = document.createElement('h1');
      h.textContent = 'Откройте эту страницу внутри браузера Клевер';
      const p = document.createElement('p');
      p.textContent = 'Тарифы доступны из меню Клевера: ⋯ → Клевер Плюс.';
      box.append(h, p);
      wrap.textContent = '';
      wrap.appendChild(box);
    }
    return;
  }

  const TIERS = {
    free: { name: 'Free', hint: 'Базовые возможности', button: 'Выбрать Free' },
    plus: { name: 'Клевер Плюс', hint: 'Расширенные возможности', button: 'Выбрать Плюс' },
    pro: { name: 'Клевер Плюс Про', hint: 'Максимум возможностей', button: 'Выбрать Плюс Про' }
  };

  const PRICES = {
    free: { month: ['0 ₽', 'навсегда'], year: ['0 ₽', 'навсегда'] },
    plus: { month: ['299 ₽', 'в месяц'], year: ['2 490 ₽', 'в год'] },
    pro: { month: ['599 ₽', 'в месяц'], year: ['4 990 ₽', 'в год'] }
  };

  let period = 'month';
  let current = 'free';
  let busy = false;
  let toastTimer = null;

  function renderPeriod() {
    $$('.period-btn').forEach((btn) => {
      const on = btn.dataset.period === period;
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    $$('.plan').forEach((card) => {
      const tier = card.dataset.plan;
      const p = (PRICES[tier] && PRICES[tier][period]) || PRICES.free.month;
      const price = card.querySelector('[data-price]');
      const label = card.querySelector('[data-period-label]');
      if (price) price.textContent = p[0];
      if (label) label.textContent = p[1];
    });
  }

  function applyState(state) {
    if (!state) return;
    current = TIERS[state.tier] ? state.tier : 'free';
    const info = TIERS[current];
    const cur = $('currentPlan');
    if (cur) cur.textContent = info.name;
    const since = $('currentSince');
    if (since) {
      let text = info.hint;
      if (state.activatedAt) {
        try {
          text += ' · с ' + new Date(state.activatedAt).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
        } catch { /* ignore */ }
      }
      since.textContent = text;
    }
    const ver = $('verPill');
    if (ver && state.version) ver.textContent = 'Клевер ' + state.version;
    $$('.plan').forEach((card) => {
      const tier = card.dataset.plan;
      const isCurrent = tier === current;
      card.classList.toggle('is-current', isCurrent);
      const btn = card.querySelector('[data-choose]');
      if (!btn) return;
      btn.disabled = isCurrent;
      btn.textContent = isCurrent ? 'Текущий тариф' : (TIERS[tier] ? TIERS[tier].button : 'Выбрать');
    });
  }

  function toast(text) {
    const el = $('toast');
    if (!el) return;
    el.textContent = text;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
  }

  async function choose(tier) {
    if (busy || tier === current || !TIERS[tier]) return;
    busy = true;
    try {
      const res = await bridge.set(tier);
      if (res && res.ok) {
        applyState(res);
        toast('Тариф изменён: ' + TIERS[tier].name + ' (демо-режим)');
      } else {
        toast((res && res.error) || 'Не удалось изменить тариф');
      }
    } catch {
      toast('Не удалось изменить тариф');
    } finally {
      busy = false;
    }
  }

  function bind() {
    $$('.period-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        period = btn.dataset.period === 'year' ? 'year' : 'month';
        renderPeriod();
      });
    });
    $$('[data-choose]').forEach((btn) => {
      btn.addEventListener('click', () => choose(btn.dataset.choose));
    });
  }

  function showRestricted() {
    const wrap = document.querySelector('.wrap');
    if (!wrap) return;
    const box = document.createElement('div');
    box.className = 'fallback';
    const h = document.createElement('h1');
    h.textContent = 'Клевер Плюс';
    const p = document.createElement('p');
    p.textContent = 'Раздел с тарифами временно доступен только разработчику Клевера.';
    box.append(h, p);
    wrap.textContent = '';
    wrap.appendChild(box);
  }

  async function load() {
    renderPeriod();
    bind();
    let state = null;
    try { state = await bridge.state(); } catch { state = null; }
    if (!state || state.developer !== true) {
      showRestricted();
      return;
    }
    applyState(state);
  }

  load();
})();
