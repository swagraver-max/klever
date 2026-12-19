(function () {
  'use strict';

  var button = document.getElementById('copyInstallerLink');
  var status = document.getElementById('copyStatus');
  var input = document.getElementById('installerLink');
  if (!button || !status || !input) return;

  function showStatus(text, ok) {
    status.textContent = text;
    status.style.color = ok ? 'var(--mint)' : 'var(--accent)';
  }

  button.addEventListener('click', function () {
    var text = input.value;

    // Сначала пробуем синхронное копирование через выделение — оно работает
    // и при открытии сайта локально через file://.
    input.focus();
    input.select();
    var copied = false;
    try {
      copied = document.execCommand('copy');
    } catch (err) {
      copied = false;
    }
    if (copied) {
      showStatus('Ссылка скопирована в буфер обмена.', true);
      return;
    }

    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      showStatus('Копирую ссылку…', true);
      navigator.clipboard.writeText(text).then(function () {
        showStatus('Ссылка скопирована в буфер обмена.', true);
      }).catch(function () {
        showStatus('Ссылка выделена — нажмите Ctrl+C, чтобы скопировать.', false);
      });
    } else {
      showStatus('Ссылка выделена — нажмите Ctrl+C, чтобы скопировать.', false);
    }
  });
})();
