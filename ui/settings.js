'use strict';

(function () {
  const bridge = window.kleverInternal;
  const T = window.KleverThemes;
  const $ = (id) => document.getElementById(id);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  if (!bridge) {
    document.body.innerHTML = '<p style="padding:40px;color:#e9f4ef;font-family:sans-serif">Откройте эту страницу внутри браузера Клевер (меню ⋯ → Настройки).</p>';
    return;
  }

  let state = null;
  let currentTab = 'optimize';

  /* ------------------------------------------------------------ toast */

  let toastTimer = null;
  function toast(text) {
    const el = $('toast');
    el.textContent = text;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2200);
  }

  /* ------------------------------------------------------------ tabs */

  const tabButtons = $$('#tabs button');

  function selectTab(name) {
    currentTab = name;
    tabButtons.forEach(b => b.classList.toggle('on', b.dataset.tab === name));
    $$('.panel').forEach(p => { p.hidden = p.dataset.panel !== name; });
    if (name === 'import' && !browsersLoaded) refreshBrowsers();
  }

  tabButtons.forEach(b => b.addEventListener('click', () => selectTab(b.dataset.tab)));

  /* ------------------------------------------------------------ colors */

  const PALETTES = [
    ['#9dffd6', '#27c88c'],
    ['#bfe0ff', '#4f93ff'],
    ['#ffe0a8', '#ff9b3d'],
    ['#ffc9d4', '#ff5c8a'],
    ['#d9c8ff', '#8a6bff'],
    ['#b8f5ff', '#26b6d6'],
    ['#d7ffb0', '#7cc93c'],
    ['#ffd0b0', '#ff7043']
  ];

  const BROWSER_COLORS = {
    chrome: ['#ffe08a', '#f4b63f'],
    edge: ['#8fe3ff', '#2f8fe0'],
    yandex: ['#ffb3b3', '#e04a4a'],
    brave: ['#ffb38a', '#e0622f'],
    vivaldi: ['#ffa3a3', '#d83a3a'],
    opera: ['#ff9bb0', '#d61f3c'],
    opera_gx: ['#ff7b8a', '#c4122f'],
    firefox: ['#ffc27a', '#ff7a1f']
  };

  function paletteFor(text) {
    let hash = 0;
    for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
    return PALETTES[hash % PALETTES.length];
  }

  function hostOf(url) {
    try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; }
  }

  function formatDate(ts) {
    if (!ts) return '';
    try {
      return new Date(Number(ts)).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    } catch { return ''; }
  }

  /* ------------------------------------------------------- state render */

  function applyState(next) {
    if (!next) return;
    state = next;
    renderOptimize();
    renderAppearance();
    renderBookmarks();
    renderHistory();
    renderPasswords();
    $('cntBookmarks').textContent = state.counts.bookmarks;
    $('cntHistory').textContent = state.counts.history;
    $('cntPasswords').textContent = state.counts.passwords;
  }

  async function refreshState() {
    try { applyState(await bridge.getState()); } catch { /* ignore */ }
  }

  async function setSettings(patch) {
    try {
      const st = await bridge.setSettings(patch);
      if (st) applyState(st);
      toast('Сохранено');
    } catch {
      toast('Не удалось сохранить настройку');
    }
  }

  /* ---------------------------------------------------------- optimize */

  function renderMemoryStats(mem) {
    if (!mem) return;
    const used = Number(mem.usedMb) || 0;
    const limit = Number(mem.limitMb) || 500;
    const guard = mem.guard !== false;
    $('stMem').textContent = used ? `${used} МБ` : '—';
    $('stMemLbl').textContent = guard ? `память · лимит ${limit} МБ` : 'память · контроль выкл.';
    const memStat = $('stMem').parentElement;
    if (memStat) memStat.classList.toggle('over', guard && used > limit);
    if (typeof mem.tabs === 'number') {
      $('stTabs').textContent = mem.tabs;
      $('stSleep').textContent = mem.sleeping;
      $('stSlept').textContent = mem.sleptTotal || 0;
    }
  }

  function renderOptimize() {
    const s = state.settings;
    const stats = state.stats;

    $('optEnabled').checked = !!s.optimize;
    $('optDetails').classList.toggle('off', !s.optimize);
    $('memEnabled').checked = s.memGuard !== false;

    $('stTabs').textContent = stats.tabs;
    $('stSleep').textContent = stats.sleeping;
    $('stSlept').textContent = stats.sleptTotal || 0;
    renderMemoryStats(state.memory);

    $$('.seg').forEach((seg) => {
      const key = seg.dataset.key;
      seg.querySelectorAll('button').forEach((btn) => {
        btn.classList.toggle('on', Number(btn.dataset.val) === Number(s[key]));
      });
    });

    const minText = { 3: '3', 5: '5', 8: '8', 10: '10' }[s.optimizeMinTabs] || String(s.optimizeMinTabs);
    $('ruleNote').innerHTML = s.optimize
      ? `Сейчас: вкладки засыпают через <b>${s.optimizeAfterMin} мин</b> бездействия, если открыто больше <b>${minText}</b> вкладок. Активная вкладка не засыпает никогда.`
      : 'Режим оптимизации выключен — все вкладки остаются в памяти.';

    const limit = Number(s.memLimitMb) || 500;
    $('memNote').innerHTML = s.memGuard === false
      ? 'Контроль памяти выключен — фоновые вкладки не выгружаются при превышении лимита.'
      : `При расходе выше <b>${limit} МБ</b> Клевер усыпляет самые старые фоновые вкладки, пока память не вернётся в бюджет. Активная вкладка не трогается.`;
  }

  $('optEnabled').addEventListener('change', (e) => {
    setSettings({ optimize: e.target.checked });
  });

  $('memEnabled').addEventListener('change', (e) => {
    setSettings({ memGuard: e.target.checked });
  });

  $('freeMemBtn').addEventListener('click', async () => {
    const btn = $('freeMemBtn');
    btn.disabled = true;
    try {
      const st = await bridge.freeMemory();
      if (st) applyState(st);
      const freed = st ? Number(st.freed) || 0 : 0;
      toast(freed ? `Усыплено фоновых вкладок: ${freed}` : 'Фоновых вкладок для сна нет');
    } catch {
      toast('Не удалось освободить память');
    } finally {
      btn.disabled = false;
    }
  });

  let memPollBusy = false;
  setInterval(async () => {
    if (currentTab !== 'optimize' || document.hidden || memPollBusy) return;
    if (!bridge || typeof bridge.memStats !== 'function') return;
    memPollBusy = true;
    try {
      const m = await bridge.memStats();
      if (m) renderMemoryStats(m);
    } catch { /* ignore */ }
    finally { memPollBusy = false; }
  }, 2500);

  $$('.seg').forEach((seg) => {
    seg.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-val]');
      if (!btn) return;
      setSettings({ [seg.dataset.key]: Number(btn.dataset.val) });
    });
  });

  /* ------------------------------------------------------------ import */

  let browsers = [];
  let browsersLoaded = false;
  const optionsByBrowser = new Map(); // id -> { bookmarks, history, cookies, passwords }

  const WHAT_LABELS = { bookmarks: 'Закладки', history: 'История', cookies: 'Куки', passwords: 'Пароли' };
  const FILE_BADGES = { bookmarks: 'закладки', history: 'история', cookies: 'куки', passwords: 'пароли' };

  function optionsFor(id) {
    if (!optionsByBrowser.has(id)) optionsByBrowser.set(id, { bookmarks: true, history: true, cookies: true, passwords: true });
    return optionsByBrowser.get(id);
  }

  async function refreshBrowsers() {
    const box = $('browsers');
    browsersLoaded = true;
    box.textContent = '';
    const loading = document.createElement('div');
    loading.className = 'loading';
    loading.textContent = 'Ищем установленные браузеры…';
    box.appendChild(loading);

    let list = [];
    try { list = await bridge.detectBrowsers(); } catch { list = []; }
    browsers = Array.isArray(list) ? list : [];
    renderBrowsers();
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function renderBrowsers() {
    const box = $('browsers');
    box.textContent = '';

    if (!browsers.length) {
      const empty = el('div', 'empty', 'Установленные браузеры не найдены. Импортируйте пароли из CSV-файла или куки из cookies.txt ниже.');
      box.appendChild(empty);
      return;
    }

    for (const b of browsers) {
      const card = el('div', 'browser');

      /* header */
      const head = el('div', 'b-head');
      const [c1, c2] = BROWSER_COLORS[b.id] || ['#9dffd6', '#27c88c'];
      const logo = el('span', 'b-logo', b.name.charAt(0).toUpperCase());
      logo.style.background = `linear-gradient(145deg, ${c1}, ${c2})`;
      const name = el('div', 'b-name');
      name.appendChild(document.createTextNode(b.name));
      const count = b.profiles.length;
      const small = el('small', '', count === 1 ? '1 профиль' : `${count} ${count < 5 ? 'профиля' : 'профилей'}`);
      name.appendChild(small);
      head.append(logo, name);
      card.appendChild(head);

      /* what to import */
      const opts = optionsFor(b.id);
      const optsRow = el('div', 'b-opts');
      for (const what of Object.keys(WHAT_LABELS)) {
        const label = el('label', 'chk');
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.dataset.what = what;
        cb.checked = opts[what] !== false;
        cb.addEventListener('change', () => { opts[what] = cb.checked; });
        label.append(cb, el('span', '', WHAT_LABELS[what]));
        optsRow.appendChild(label);
      }
      card.appendChild(optsRow);

      /* profiles */
      const profiles = el('div', 'b-profiles');
      for (const profile of b.profiles) {
        const row = el('div', 'prof');

        const info = el('div', 'prof-info');
        info.appendChild(el('b', '', profile.name || 'Профиль'));
        const badges = el('div', 'badges');
        for (const kind of ['bookmarks', 'history', 'cookies', 'passwords']) {
          const has = !!(profile.files && profile.files[kind]);
          let text = FILE_BADGES[kind];
          if (kind === 'bookmarks' && has && profile.bookmarks) text += ` · ${profile.bookmarks}`;
          badges.appendChild(el('span', 'badge' + (has ? '' : ' no'), has ? text : `${text} — нет`));
        }
        info.appendChild(badges);
        row.appendChild(info);

        const btn = el('button', 'btn primary small', 'Импортировать');
        const result = el('p', 'prof-result');
        result.hidden = true;
        row.append(btn, result);

        btn.addEventListener('click', async () => {
          const what = {};
          for (const kind of Object.keys(WHAT_LABELS)) what[kind] = opts[kind] !== false;
          if (!Object.values(what).some(Boolean)) { toast('Отметьте, что импортировать'); return; }

          btn.disabled = true;
          btn.textContent = 'Импортируем…';
          result.hidden = true;

          let r = null;
          try {
            r = await bridge.runImport(b.id, profile.path, what);
          } catch (err) {
            r = null;
            result.className = 'prof-result err';
            result.textContent = 'Ошибка импорта: ' + (err && err.message ? err.message : err);
            result.hidden = false;
          }

          if (r) renderImportResult(result, r, what);

          btn.disabled = false;
          btn.textContent = 'Импортировать';
        });

        profiles.appendChild(row);
      }
      card.appendChild(profiles);
      box.appendChild(card);
    }
  }

  function renderImportResult(result, r, what) {
    const lines = [];
    let level = 'ok';

    const parts = [];
    if (what.bookmarks) parts.push(`Закладки: +${r.bookmarks}`);
    if (what.history) parts.push(`История: +${r.history}`);
    if (what.cookies) parts.push(`Куки: +${r.cookies}`);
    if (what.passwords) parts.push(`Пароли: +${r.passwords}`);
    lines.push(parts.join('   ·   '));

    const warnings = [];
    const errors = Array.isArray(r.errors) ? r.errors : [];
    const lockedKinds = errors.filter(e => e.reason === 'locked').map(e => WHAT_LABELS[e.kind] || e.kind);
    const failedKinds = errors.filter(e => e.reason === 'failed' || e.reason === 'missing');
    if (lockedKinds.length) {
      warnings.push(`Файл занят: ${lockedKinds.join(', ').toLowerCase()} — закройте браузер и повторите импорт.`);
    }
    for (const e of failedKinds) {
      warnings.push(`Не удалось прочитать: ${WHAT_LABELS[e.kind] || e.kind}${e.message ? ' (' + e.message + ')' : ''}.`);
    }
    if (r.protectedCookies) {
      warnings.push(`Защищённые куки (v20): ${r.protectedCookies} шт. — Chrome/Edge не позволяют прочитать их из другой программы.`);
    }
    if (r.protectedPasswords) {
      warnings.push(`Защищённые пароли: ${r.protectedPasswords} шт. — импортируйте их через CSV-файл.`);
    }
    if (r.cookiesFailed) warnings.push(`Не удалось записать кук: ${r.cookiesFailed}.`);
    if (Array.isArray(r.notes)) warnings.push(...r.notes);

    if (warnings.length) {
      lines.push(...warnings);
      level = 'warn';
    }
    if (level === 'ok' && !(r.bookmarks + r.history + r.cookies + r.passwords)) {
      level = 'warn';
    }

    result.className = 'prof-result ' + level;
    result.textContent = lines.join('\n');
    result.hidden = false;
  }

  $('rescan').addEventListener('click', () => { browsersLoaded = false; refreshBrowsers(); });

  /* file import: passwords CSV */
  $('csvFile').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const out = $('csvResult');
    out.hidden = false;
    out.className = 'file-result';
    out.textContent = 'Читаем файл…';
    try {
      const text = await file.text();
      const res = await bridge.importPasswordsCsv(text);
      if (!res) { out.className = 'file-result err'; out.textContent = 'Не удалось импортировать.'; }
      else if (res.error) { out.className = 'file-result err'; out.textContent = 'Ошибка: ' + res.error; }
      else {
        out.className = 'file-result' + (res.added ? '' : ' warn');
        out.textContent = res.found
          ? `Найдено паролей: ${res.found}, добавлено новых: ${res.added}.`
          : 'В файле не найдено подходящих паролей (нужен CSV из Chrome/Edge: name,url,username,password).';
      }
    } catch (err) {
      out.className = 'file-result err';
      out.textContent = 'Ошибка чтения файла: ' + (err && err.message ? err.message : err);
    }
    e.target.value = '';
  });

  /* file import: cookies.txt */
  $('cookiesFile').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const out = $('cookiesResult');
    out.hidden = false;
    out.className = 'file-result';
    out.textContent = 'Читаем файл…';
    try {
      const text = await file.text();
      const res = await bridge.importCookiesTxt(text);
      if (!res) { out.className = 'file-result err'; out.textContent = 'Не удалось импортировать.'; }
      else if (res.error) { out.className = 'file-result err'; out.textContent = 'Ошибка: ' + res.error; }
      else {
        const failed = res.failed ? `, пропущено/не удалось: ${res.failed}` : '';
        out.className = 'file-result' + (res.applied ? '' : ' warn');
        out.textContent = res.found
          ? `Кук в файле: ${res.found}, применено: ${res.applied}${failed}.`
          : 'В файле не найдено строк формата cookies.txt (Netscape).';
      }
    } catch (err) {
      out.className = 'file-result err';
      out.textContent = 'Ошибка чтения файла: ' + (err && err.message ? err.message : err);
    }
    e.target.value = '';
  });

  /* ------------------------------------------------------------- lists */

  function makeItem(opts) {
    const item = el('div', 'item');

    const [c1, c2] = paletteFor(opts.colorKey || opts.title || '?');
    const ico = el('span', 'item-ico', (opts.title || '?').trim().charAt(0).toUpperCase());
    ico.style.background = `linear-gradient(145deg, ${c1}, ${c2})`;
    item.appendChild(ico);

    const main = el('div', 'item-main');
    const title = el('button', 'item-title', opts.title);
    title.type = 'button';
    title.title = opts.title;
    if (opts.onOpen) title.addEventListener('click', opts.onOpen);
    main.appendChild(title);
    main.appendChild(el('span', 'item-sub', opts.subtitle));
    item.appendChild(main);

    if (opts.meta) item.appendChild(el('span', 'item-meta', opts.meta));
    return item;
  }

  function emptyBox(text) {
    return el('div', 'empty', text);
  }

  function renderBookmarks() {
    const box = $('bookmarkList');
    box.textContent = '';
    const items = state.bookmarks || [];
    if (!items.length) {
      box.appendChild(emptyBox('Закладок пока нет. Откройте вкладку «Импорт данных», чтобы перенести закладки из другого браузера.'));
      return;
    }
    const frag = document.createDocumentFragment();
    for (const b of items) {
      frag.appendChild(makeItem({
        title: b.title || hostOf(b.url),
        subtitle: b.url,
        colorKey: b.url,
        meta: b.folder || '',
        onOpen: () => bridge.open(b.url)
      }));
    }
    box.appendChild(frag);
  }

  function renderHistory() {
    const box = $('historyList');
    box.textContent = '';
    const items = state.history || [];
    if (!items.length) {
      box.appendChild(emptyBox('История пуста. Она пополняется, пока вы пользуетесь Клевером, а также импортируется из других браузеров.'));
      return;
    }
    const frag = document.createDocumentFragment();
    for (const h of items) {
      frag.appendChild(makeItem({
        title: h.title || hostOf(h.url),
        subtitle: h.url,
        colorKey: h.url,
        meta: formatDate(h.visitedAt),
        onOpen: () => bridge.open(h.url)
      }));
    }
    box.appendChild(frag);
  }

  function renderPasswords() {
    const box = $('passwordList');
    box.textContent = '';
    const items = state.passwords || [];
    if (!items.length) {
      box.appendChild(emptyBox('Сохранённых паролей нет. Импортируйте их из другого браузера или из CSV-файла на вкладке «Импорт данных».'));
      return;
    }
    const frag = document.createDocumentFragment();
    for (const p of items) {
      const item = makeItem({
        title: hostOf(p.origin),
        subtitle: `${p.origin} · логин: ${p.username || '—'} · пароль скрыт`,
        colorKey: p.origin
      });
      if (p.encrypted) item.appendChild(el('span', 'item-meta', '🔒 AES-256-GCM'));
      frag.appendChild(item);
    }
    box.appendChild(frag);
  }

  /* --------------------------------------------------- clear with confirm */

  function armConfirm(btn, confirmLabel, action) {
    let armed = false;
    let timer = null;
    const original = btn.textContent;

    btn.addEventListener('click', async () => {
      if (!armed) {
        armed = true;
        btn.textContent = confirmLabel;
        btn.classList.add('danger');
        timer = setTimeout(() => {
          armed = false;
          btn.textContent = original;
          btn.classList.remove('danger');
        }, 3500);
        return;
      }
      clearTimeout(timer);
      armed = false;
      btn.classList.remove('danger');
      btn.textContent = original;
      await action();
    });
  }

  armConfirm($('clearBookmarks'), 'Нажмите ещё раз', async () => {
    applyState(await bridge.clearImported('bookmarks'));
    toast('Закладки удалены');
  });

  armConfirm($('clearHistory'), 'Нажмите ещё раз', async () => {
    applyState(await bridge.clearImported('history'));
    toast('История очищена');
  });

  armConfirm($('clearPasswords'), 'Нажмите ещё раз', async () => {
    applyState(await bridge.clearImported('passwords'));
    toast('Пароли удалены');
  });

  /* --------------------------------------------------------- appearance */

  const BG_CARDS = [
    { id: 'mountains', name: 'Горы' },
    { id: 'sakura', name: 'Сакура' },
    { id: 'blossom', name: 'Цветение' },
    { id: 'minecraft', name: 'Minecraft' }
  ];
  const BG_MAX_FILE = 8 * 1024 * 1024;
  const BG_MIME_BY_EXT = {
    svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
    webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', avif: 'image/avif'
  };
  const appState = { theme: 'violet', background: 'mountains', customBackground: '' };

  function setBgNote(text, isError) {
    const el = $('bgNote');
    if (!el) return;
    if (text) el.textContent = text;
    el.classList.toggle('error', !!isError);
  }

  function cssUrl(value) {
    return 'url("' + String(value || '').replace(/"/g, '%22').replace(/[\r\n]/g, '') + '")';
  }

  function renderThemePick() {
    const grid = $('themePickGrid');
    if (!grid || !T) return;
    if (!grid.children.length) {
      for (const t of T.THEMES) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'theme-pick';
        btn.dataset.theme = t.id;
        btn.setAttribute('role', 'radio');
        btn.title = t.hint || t.name;
        const sw = document.createElement('span');
        sw.className = 'theme-pick-sw';
        sw.style.background = `linear-gradient(135deg, ${t.c2}, ${t.accent2 || t.accent} 52%, ${t.c1})`;
        const nm = document.createElement('span');
        nm.className = 'theme-pick-nm';
        nm.textContent = t.name;
        btn.append(sw, nm);
        grid.appendChild(btn);
      }
    }
    for (const btn of grid.querySelectorAll('.theme-pick')) {
      const on = btn.dataset.theme === appState.theme;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-checked', on ? 'true' : 'false');
    }
  }

  function renderBgPick() {
    const grid = $('bgPickGrid');
    if (!grid) return;
    const custom = appState.customBackground || '';
    const items = BG_CARDS.map(b => ({ ...b, thumb: 'bg-thumb-' + b.id }));
    items.push({ id: 'custom', name: custom ? 'Своя картинка' : 'Своя (не задана)', thumb: '', custom: true });
    grid.textContent = '';
    for (const item of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bg-pick' + (item.thumb ? ' ' + item.thumb : '');
      btn.dataset.bg = item.id;
      btn.setAttribute('role', 'radio');
      btn.title = item.name;
      if (item.custom) {
        if (custom) btn.style.backgroundImage = cssUrl(custom);
        else btn.classList.add('is-empty');
      }
      const label = document.createElement('span');
      label.textContent = item.name;
      btn.appendChild(label);
      const on = item.id === appState.background;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-checked', on ? 'true' : 'false');
      grid.appendChild(btn);
    }
    const preview = $('bgPreview');
    if (preview) {
      preview.hidden = !custom;
      preview.style.backgroundImage = custom ? cssUrl(custom) : '';
      preview.title = custom ? (appState.background === 'custom' ? 'Сейчас на новой вкладке' : 'Загружено, но не выбрано') : '';
    }
    const removeBtn = $('bgRemove');
    if (removeBtn) removeBtn.hidden = !custom;
  }

  function renderAppearance() {
    if (!state) return;
    if (T && T.isValid(state.theme)) appState.theme = state.theme;
    appState.background = state.background || 'mountains';
    appState.customBackground = state.customBackground || '';
    renderThemePick();
    renderBgPick();
  }

  async function saveAppearance(patch) {
    try {
      const st = await bridge.setSettings(patch);
      if (st) applyState(st);
      return true;
    } catch {
      toast('Не удалось сохранить оформление');
      return false;
    }
  }

  const themePickGrid = $('themePickGrid');
  if (themePickGrid) {
    themePickGrid.addEventListener('click', (e) => {
      const btn = e.target.closest('.theme-pick');
      if (!btn) return;
      const id = btn.dataset.theme;
      if (!id || id === appState.theme) return;
      appState.theme = id;
      if (T && typeof T.apply === 'function') { try { T.apply(id); } catch { /* ignore */ } }
      renderThemePick();
      saveAppearance({ theme: id });
      toast('Тема применена');
    });
  }

  const bgPickGrid = $('bgPickGrid');
  if (bgPickGrid) {
    bgPickGrid.addEventListener('click', (e) => {
      const btn = e.target.closest('.bg-pick');
      if (!btn) return;
      const id = btn.dataset.bg;
      if (id === 'custom' && !appState.customBackground) {
        const f = $('bgFile');
        if (f) f.click();
        return;
      }
      if (id === appState.background) return;
      appState.background = id;
      renderBgPick();
      saveAppearance({ background: id });
      toast('Фон применён');
    });
  }

  const bgFile = $('bgFile');
  if (bgFile) {
    bgFile.addEventListener('change', () => {
      const file = bgFile.files && bgFile.files[0];
      bgFile.value = '';
      if (!file) return;
      const ext = (String(file.name || '').split('.').pop() || '').toLowerCase();
      const mime = BG_MIME_BY_EXT[ext];
      const allowedType = /^image\/(svg\+xml|png|jpeg|webp|gif|bmp|avif)$/i.test(file.type || '');
      if (!mime && !allowedType) {
        setBgNote('Этот формат не поддерживается. Подойдут SVG, PNG, JPG, WebP, GIF или BMP.', true);
        return;
      }
      if (file.size > BG_MAX_FILE) {
        setBgNote('Файл больше 8 МБ — выберите картинку поменьше.', true);
        return;
      }
      const reader = new FileReader();
      reader.onload = async () => {
        let dataUrl = String(reader.result || '');
        const targetMime = allowedType ? file.type : mime;
        if (targetMime && !/^data:image\//.test(dataUrl)) {
          dataUrl = dataUrl.replace(/^data:[^;]*;/, 'data:' + targetMime + ';');
        }
        if (!/^data:image\//.test(dataUrl)) {
          setBgNote('Не удалось подготовить картинку. Попробуйте другой файл.', true);
          return;
        }
        setBgNote('Сохраняю картинку…');
        const ok = await saveAppearance({ customBackground: dataUrl });
        if (ok) {
          setBgNote('Своя картинка загружена. Поддерживаются SVG, PNG, JPG, WebP, GIF и BMP до 8 МБ.');
          toast('Фон со своей картинкой применён');
        }
      };
      reader.onerror = () => setBgNote('Не удалось прочитать файл.', true);
      reader.readAsDataURL(file);
    });
  }

  const bgUrlApply = $('bgUrlApply');
  const bgUrlInput = $('bgUrl');
  if (bgUrlApply && bgUrlInput) {
    const applyUrl = async () => {
      const url = bgUrlInput.value.trim();
      if (!/^https?:\/\/[^\s"']+$/i.test(url)) {
        setBgNote('Вставьте ссылку на картинку, начинающуюся с http:// или https://', true);
        bgUrlInput.focus();
        return;
      }
      if (url.length > 2048) {
        setBgNote('Слишком длинная ссылка.', true);
        return;
      }
      setBgNote('Применяю ссылку…');
      const ok = await saveAppearance({ customBackground: url });
      if (ok) {
        bgUrlInput.value = '';
        setBgNote('Своя картинка по ссылке применена.');
        toast('Фон по ссылке применён');
      }
    };
    bgUrlApply.addEventListener('click', applyUrl);
    bgUrlInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); applyUrl(); }
    });
  }

  const bgRemove = $('bgRemove');
  if (bgRemove) {
    bgRemove.addEventListener('click', async () => {
      const ok = await saveAppearance({ customBackground: '' });
      if (ok) {
        setBgNote('Своя картинка удалена.');
        toast('Своя картинка удалена');
      }
    });
  }

  /* ------------------------------------------------------------- boot */

  bridge.onState((next) => applyState(next));
  refreshState();
})();
