(function () {
  'use strict';

  var tabs = document.querySelectorAll('.mock-tab');
  var panels = document.querySelectorAll('.mock-panel');
  var address = document.getElementById('mockUrl');

  function selectTab(tab) {
    var id = tab.getAttribute('data-panel');
    var url = tab.getAttribute('data-url') || 'klever://новая-вкладка';
    for (var i = 0; i < tabs.length; i++) {
      var active = tabs[i] === tab;
      tabs[i].setAttribute('aria-selected', active ? 'true' : 'false');
      tabs[i].tabIndex = active ? 0 : -1;
    }
    for (var p = 0; p < panels.length; p++) {
      panels[p].classList.toggle('is-active', panels[p].getAttribute('data-panel-id') === id);
    }
    if (address) address.textContent = url;
  }

  for (var i = 0; i < tabs.length; i++) {
    tabs[i].addEventListener('click', function () { selectTab(this); });
    tabs[i].addEventListener('keydown', function (event) {
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
      event.preventDefault();
      var list = Array.prototype.slice.call(tabs);
      var idx = list.indexOf(this);
      var next = event.key === 'ArrowRight' ? (idx + 1) % list.length : (idx - 1 + list.length) % list.length;
      list[next].focus();
      selectTab(list[next]);
    });
  }

  var clock = document.getElementById('mockClock');
  var date = document.getElementById('mockDate');
  function updateClock() {
    var now = new Date();
    if (clock) {
      clock.textContent = now.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    }
    if (date) {
      var text = now.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' });
      date.textContent = text.charAt(0).toUpperCase() + text.slice(1);
    }
  }
  updateClock();
  window.setInterval(updateClock, 30000);

  var form = document.getElementById('mockSearchForm');
  var input = document.getElementById('mockSearchInput');
  var meta = document.getElementById('mockSearchMeta');
  var list = document.getElementById('mockSuggestions');

  var defaultItems = [
    ['Главная', 'Новая вкладка с поиском и быстрыми ссылками', 'klever://новая-вкладка'],
    ['Возможности', 'Расширения Chrome, темы и голосовой поиск', 'klever://возможности'],
    ['Скачать', 'Установщик для Windows и готовая сборка', 'klever://скачать']
  ];

  function renderItems(items) {
    if (!list) return;
    list.textContent = '';
    items.forEach(function (item) {
      var li = document.createElement('li');
      var ico = document.createElement('span');
      ico.className = 's-ico';
      ico.textContent = '↗';
      ico.setAttribute('aria-hidden', 'true');
      var label = document.createElement('span');
      label.textContent = item[0];
      var hint = document.createElement('span');
      hint.className = 's-hint';
      hint.textContent = item[2] || item[1];
      li.appendChild(ico);
      li.appendChild(label);
      li.appendChild(hint);
      list.appendChild(li);
    });
  }

  renderItems(defaultItems);

  if (form && input && meta) {
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var query = input.value.trim();
      if (!query) {
        input.setAttribute('aria-invalid', 'true');
        meta.textContent = 'Введите запрос — подсказки появятся здесь.';
        renderItems([]);
        input.focus();
        return;
      }
      input.setAttribute('aria-invalid', 'false');
      meta.textContent = 'Локальная демонстрация: запрос «' + query + '» не отправляется в сеть.';
      renderItems([
        [query, 'Поиск в Клевере', 'демо'],
        ['Расширения Chrome', 'Установка из папки и Chrome Web Store', 'klever://расширения'],
        ['Голосовой поиск', 'Локальная модель vosk-ru-small', 'klever://голосовой-поиск']
      ]);
    });
    input.addEventListener('input', function () {
      if (input.getAttribute('aria-invalid') === 'true' && input.value.trim()) {
        input.setAttribute('aria-invalid', 'false');
        meta.textContent = 'Нажмите Enter, чтобы увидеть локальные подсказки.';
      }
    });
  }

  var voiceBtn = document.getElementById('voiceBtn');
  var voiceStatus = document.getElementById('voiceStatus');
  if (voiceBtn && voiceStatus) {
    voiceBtn.addEventListener('click', function () {
      var listening = voiceBtn.classList.toggle('is-listening');
      voiceBtn.setAttribute('aria-pressed', listening ? 'true' : 'false');
      voiceStatus.textContent = listening
        ? 'Слушаю… Скажите «Клевер, открой настройки»'
        : 'Голосовой поиск работает локально — это демонстрация состояния';
    });
  }
})();
