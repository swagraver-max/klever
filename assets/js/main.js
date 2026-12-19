(function () {
  'use strict';

  var THEME_KEY = 'klever-site-theme';
  var THEMES = ['violet', 'emerald', 'rose'];
  var root = document.documentElement;

  function safeRead() {
    try {
      var value = window.localStorage.getItem(THEME_KEY);
      return THEMES.indexOf(value) !== -1 ? value : 'violet';
    } catch (err) {
      return 'violet';
    }
  }

  function safeWrite(theme) {
    try {
      window.localStorage.setItem(THEME_KEY, theme);
    } catch (err) {
      /* Хранилище может быть недоступно в изолированном просмотрщике. */
    }
  }

  function applyTheme(theme, persist) {
    if (THEMES.indexOf(theme) === -1) theme = 'violet';
    if (theme === 'violet') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', theme);
    var dots = document.querySelectorAll('[data-theme-set]');
    for (var i = 0; i < dots.length; i++) {
      dots[i].setAttribute('aria-pressed', dots[i].getAttribute('data-theme-set') === theme ? 'true' : 'false');
    }
    if (persist) safeWrite(theme);
  }

  applyTheme(safeRead(), false);

  var themeButtons = document.querySelectorAll('[data-theme-set]');
  for (var i = 0; i < themeButtons.length; i++) {
    themeButtons[i].addEventListener('click', function () {
      applyTheme(this.getAttribute('data-theme-set'), true);
    });
  }

  var toggle = document.querySelector('.menu-toggle');
  var nav = document.getElementById('main-nav');
  if (toggle && nav) {
    function closeNav() {
      nav.classList.remove('is-open');
      toggle.setAttribute('aria-expanded', 'false');
    }
    toggle.addEventListener('click', function () {
      var opened = nav.classList.toggle('is-open');
      toggle.setAttribute('aria-expanded', opened ? 'true' : 'false');
    });
    nav.addEventListener('click', function (event) {
      if (event.target && event.target.tagName === 'A') closeNav();
    });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && nav.classList.contains('is-open')) {
        closeNav();
        toggle.focus();
      }
    });
  }

  var yearNodes = document.querySelectorAll('[data-year]');
  for (var y = 0; y < yearNodes.length; y++) yearNodes[y].textContent = String(new Date().getFullYear());

  var revealNodes = document.querySelectorAll('.reveal');
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (revealNodes.length) {
    if ('IntersectionObserver' in window && !reduceMotion) {
      root.classList.add('reveal-ready');
      var observer = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            observer.unobserve(entry.target);
          }
        });
      }, { threshold: 0.08 });
      for (var r = 0; r < revealNodes.length; r++) observer.observe(revealNodes[r]);
    } else {
      for (var r2 = 0; r2 < revealNodes.length; r2++) revealNodes[r2].classList.add('is-visible');
    }
  }

  window.KleverSite = {
    setTheme: function (theme) { applyTheme(theme, true); },
    getTheme: safeRead
  };
})();
