'use strict';

(function () {
  const bridge = window.kleverInternal;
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

  /* ------------------------------------------------------------- boot */

  bridge.onState((next) => applyState(next));
  refreshState();
})();
