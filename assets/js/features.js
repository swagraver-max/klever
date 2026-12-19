(function () {
  'use strict';

  var preview = document.getElementById('scenePreview');
  var name = document.getElementById('sceneName');
  var desc = document.getElementById('sceneDesc');
  var cards = document.querySelectorAll('.scene-picker [data-scene]');

  var scenes = {
    mountains: {
      title: 'Горы',
      caption: 'Тёмно-фиолетовые хребты и рассветное небо',
      text: 'Фон новой вкладки «Горы» из тёмной темы Клевера.'
    },
    sakura: {
      title: 'Сакура',
      caption: 'Розовые цветы на фоне ночного неба',
      text: 'Фон «Сакура»: мягкое свечение и лепестки в фиолетовой гамме.'
    },
    blossom: {
      title: 'Цветение',
      caption: 'Переливы розового и мятного на тёмном фоне',
      text: 'Фон «Цветение» сочетает фиолетовую ночь с розовыми акцентами.'
    },
    minecraft: {
      title: 'Minecraft',
      caption: 'Пиксельный мир: трава, земля и кубическая сетка',
      text: 'Фон Minecraft для тех, кто любит пиксельную классику.'
    }
  };

  function applyScene(key) {
    if (!scenes[key]) return;
    if (preview) {
      preview.setAttribute('data-scene', key);
      var cap = preview.querySelector('.tp-caption');
      if (cap) cap.textContent = scenes[key].title;
    }
    if (name) name.textContent = scenes[key].title;
    if (desc) desc.textContent = scenes[key].text;
    for (var i = 0; i < cards.length; i++) {
      cards[i].setAttribute('aria-pressed', cards[i].getAttribute('data-scene') === key ? 'true' : 'false');
    }
  }

  for (var c = 0; c < cards.length; c++) {
    cards[c].addEventListener('click', function () { applyScene(this.getAttribute('data-scene')); });
  }

  applyScene('sakura');
})();
