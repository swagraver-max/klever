'use strict';

(() => {
  const $ = (id) => document.getElementById(id);
  const ICONS = {
    audio: '<svg viewBox="0 0 20 20"><rect x="7" y="2.8" width="6" height="9.2" rx="3" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M4.6 9.2a5.4 5.4 0 0 0 10.8 0M10 14.6v2.6M7.3 17.2h5.4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
    video: '<svg viewBox="0 0 20 20"><rect x="2.6" y="5.2" width="10.4" height="9.6" rx="2.1" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M13 9l4.4-2.4v6.8L13 11" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>',
    notifications: '<svg viewBox="0 0 20 20"><path d="M5.2 13.8V9.4a4.8 4.8 0 0 1 9.6 0v4.4l1.2 1.6H4l1.2-1.6z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M8.4 17a1.9 1.9 0 0 0 3.2 0" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
    fullscreen: '<svg viewBox="0 0 20 20"><path d="M3.4 7.4V3.4h4M16.6 7.4V3.4h-4M3.4 12.6v4h4M16.6 12.6v4h-4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  };

  let state = null;
  let busy = false;

  const isPlaceholderLabel = (label, kind, index) => {
    const noun = kind === 'audio' ? 'Микрофон' : 'Камера';
    return !label || label === `${noun} ${index + 1}`;
  };

  async function localLabels() {
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const pick = (kind) => list
        .filter(d => d.kind === kind && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications')
        .map(d => String(d.label || '').trim());
      return { audio: pick('audioinput'), video: pick('videoinput') };
    } catch {
      return { audio: [], video: [] };
    }
  }

  function fillSelect(select, items, selectedId, placeholder, noun) {
    select.innerHTML = '';
    const def = document.createElement('option');
    def.value = '';
    def.textContent = placeholder;
    select.appendChild(def);
    if (!items.length) {
      def.textContent = `${noun} не найден — используется по умолчанию`;
      select.disabled = true;
      return;
    }
    select.disabled = false;
    for (const item of items) {
      const opt = document.createElement('option');
      opt.value = item.deviceId;
      opt.textContent = item.label;
      select.appendChild(opt);
    }
    if (selectedId && items.some(i => i.deviceId === selectedId)) select.value = selectedId;
  }

  function applyState(s) {
    $('card').dataset.kind = s.kind;
    $('originHost').textContent = s.host || s.origin;
    $('originFull').textContent = s.origin;
    $('originFull').title = s.origin;

    const audio = s.kind === 'media' && s.wantsAudio;
    const video = s.kind === 'media' && s.wantsVideo;
    $('audioBlock').hidden = !audio;
    $('videoBlock').hidden = !video;
    $('devices').hidden = !audio && !video;

    let icon = 'notifications';
    if (s.kind === 'media') {
      if (audio && video) {
        $('title').textContent = 'Сайт просит доступ к микрофону и камере';
        $('desc').textContent = 'Выберите устройства, которые будут использоваться на этом сайте.';
        icon = 'audio';
      } else if (audio) {
        $('title').textContent = 'Сайт просит доступ к микрофону';
        $('desc').textContent = 'Выберите микрофон, который будет использоваться на этом сайте.';
        icon = 'audio';
      } else {
        $('title').textContent = 'Сайт просит доступ к камере';
        $('desc').textContent = 'Выберите камеру, которая будет использоваться на этом сайте.';
        icon = 'video';
      }
    } else if (s.kind === 'fullscreen') {
      $('title').textContent = 'Сайт хочет открыть полноэкранный режим';
      $('desc').textContent = 'Разрешить этому сайту развернуться на весь экран?';
      icon = 'fullscreen';
    } else {
      $('title').textContent = 'Сайт хочет показывать уведомления';
      $('desc').textContent = 'Разрешить этому сайту отправлять уведомления на рабочий стол?';
      icon = 'notifications';
    }
    $('kindIcon').innerHTML = ICONS[icon] || ICONS.notifications;
  }

  function submit(allow) {
    if (busy || !state) return;
    busy = true;
    $('allowBtn').disabled = true;
    $('denyBtn').disabled = true;
    $('closeBtn').disabled = true;
    const payload = { allow: !!allow };
    if (allow && state.kind === 'media') {
      if (state.wantsAudio) payload.audioDeviceId = $('audioSelect').value || '';
      if (state.wantsVideo) payload.videoDeviceId = $('videoSelect').value || '';
    }
    document.body.classList.add('leaving');
    setTimeout(() => {
      window.kleverPerm.decide(payload).catch(() => {});
    }, 130);
  }

  async function init() {
    try {
      state = await window.kleverPerm.state();
    } catch {
      state = null;
    }
    if (!state) {
      $('title').textContent = 'Запрос больше не актуален';
      $('desc').textContent = 'Закройте это окно.';
      $('allowBtn').disabled = true;
      $('denyBtn').disabled = true;
      return;
    }

    const devices = state.devices || { audio: [], video: [] };
    const audioItems = Array.isArray(devices.audio) ? devices.audio.map(d => ({ ...d })) : [];
    const videoItems = Array.isArray(devices.video) ? devices.video.map(d => ({ ...d })) : [];

    if (audioItems.some((d, i) => isPlaceholderLabel(d.label, 'audio', i)) ||
        videoItems.some((d, i) => isPlaceholderLabel(d.label, 'video', i))) {
      const local = await localLabels();
      audioItems.forEach((d, i) => {
        if (isPlaceholderLabel(d.label, 'audio', i) && local.audio[i]) d.label = local.audio[i];
      });
      videoItems.forEach((d, i) => {
        if (isPlaceholderLabel(d.label, 'video', i) && local.video[i]) d.label = local.video[i];
      });
    }

    applyState(state);
    fillSelect($('audioSelect'), audioItems, state.audioDeviceId, 'Микрофон по умолчанию', 'Микрофон');
    fillSelect($('videoSelect'), videoItems, state.videoDeviceId, 'Камера по умолчанию', 'Камера');

    requestAnimationFrame(() => document.body.classList.add('ready'));
    $('allowBtn').focus({ preventScroll: true });
  }

  $('allowBtn').addEventListener('click', () => submit(true));
  $('denyBtn').addEventListener('click', () => submit(false));
  $('closeBtn').addEventListener('click', () => submit(false));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      submit(false);
    } else if (e.key === 'Enter') {
      const tag = e.target && e.target.tagName;
      if (tag === 'SELECT' || tag === 'BUTTON') return;
      e.preventDefault();
      submit(true);
    }
  });

  init();
})();
