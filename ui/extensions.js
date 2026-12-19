'use strict';

(function () {
  const bridge = window.kleverExtensions;
  const $ = (id) => document.getElementById(id);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  if (!bridge) {
    document.body.innerHTML = '<p style="padding:40px;color:#e9f4ef;font-family:sans-serif">Откройте эту страницу внутри браузера Клевер (кнопка с пазлом в панели или меню ⋯ → Расширения).</p>';
    return;
  }

  let state = { cssRules: [], extensions: [], openSites: [] };
  let editingId = null;
  let browsersLoaded = false;
  const paramSite = (new URLSearchParams(location.search).get('site') || '').trim().replace(/^www\./i, '');

  /* ------------------------------------------------------------ toast */

  let toastTimer = null;
  function toast(text, isError) {
    const el = $('toast');
    el.textContent = text;
    el.classList.toggle('error', !!isError);
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, isError ? 4200 : 2600);
  }

  /* ------------------------------------------------------------- tabs */

  const tabButtons = $$('#tabs button');

  function selectTab(name) {
    tabButtons.forEach(b => b.classList.toggle('on', b.dataset.tab === name));
    $$('.panel').forEach(p => { p.hidden = p.dataset.panel !== name; });
  }

  tabButtons.forEach(b => b.addEventListener('click', () => selectTab(b.dataset.tab)));

  const paramTab = (new URLSearchParams(location.search).get('tab') || '').trim();
  if (['css', 'store', 'folder'].includes(paramTab)) selectTab(paramTab);

  /* ---------------------------------------------------------- helpers */

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function shortMask(m) {
    if (m === '<all_urls>' || m === '*' || /^(\*|https?):\/\/\*\/\*$/i.test(m)) return 'все сайты';
    return String(m).replace(/^\*:\/\//, '').replace(/\/\*$/, '').replace(/^https?:\/\//, '');
  }

  function parseMatches(text) {
    const seen = new Set();
    const out = [];
    for (const raw of String(text || '').split(/[\s,;]+/)) {
      const s = raw.trim();
      if (!s) continue;
      const key = s.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(s);
    }
    return out;
  }

  function applyState(next) {
    if (!next) return;
    state = {
      cssRules: Array.isArray(next.cssRules) ? next.cssRules : [],
      extensions: Array.isArray(next.extensions) ? next.extensions : [],
      openSites: Array.isArray(next.openSites) ? next.openSites : []
    };
    renderAll();
  }

  async function refreshState() {
    try {
      const st = await bridge.state();
      if (st) applyState(st);
    } catch { /* ignore */ }
  }

  function renderAll() {
    renderOpenSites();
    renderRules();
    renderFolders();
  }

  /* --------------------------------------------------- two-click delete */

  function arm(btn, confirmLabel, action) {
    let armed = false;
    let timer = null;
    let original = null;

    btn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!armed) {
        armed = true;
        original = btn.textContent;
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

  /* ------------------------------------------------------- css: editor */

  function setEditorMode(rule) {
    editingId = rule ? rule.id : null;
    $('editorTitle').textContent = rule ? 'Редактирование стиля' : 'Новый стиль для сайта';
    $('applyRule').textContent = rule ? 'Сохранить изменения' : 'Применить стиль';
    $('cancelEdit').hidden = !rule;
    $('editorHint').textContent = rule ? 'Изменения применятся сразу после сохранения' : '';
  }

  function resetEditor() {
    $('ruleName').value = '';
    $('ruleSites').value = paramSite || '';
    $('ruleCss').value = '';
    setEditorMode(null);
  }

  function loadRuleIntoEditor(rule) {
    $('ruleName').value = rule.name || '';
    $('ruleSites').value = (rule.matches || []).join(', ');
    $('ruleCss').value = rule.css || '';
    setEditorMode(rule);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    $('ruleCss').focus();
  }

  function addSiteToken(host) {
    const input = $('ruleSites');
    const tokens = parseMatches(input.value);
    const exists = tokens.some(t => t.toLowerCase().replace(/^\*\./, '').replace(/^www\./, '') === host.toLowerCase());
    if (!exists) tokens.push(host);
    input.value = tokens.join(', ');
    input.focus();
  }

  function renderOpenSites() {
    const box = $('openSites');
    box.textContent = '';
    const sites = state.openSites || [];
    if (!sites.length) {
      box.appendChild(el('span', 'os-empty', 'откройте сайт в соседней вкладке — он появится здесь'));
      return;
    }
    for (const s of sites) {
      const chip = el('button', 'site-chip', s.host);
      chip.type = 'button';
      chip.title = `Добавить ${s.host} в поле «Сайты»`;
      chip.addEventListener('click', () => addSiteToken(s.host));
      box.appendChild(chip);
    }
  }

  async function applyEditor() {
    const css = $('ruleCss').value;
    const tokens = parseMatches($('ruleSites').value);
    if (!tokens.length) {
      toast('Укажите сайт: например, example.com или * для всех сайтов', true);
      $('ruleSites').focus();
      return;
    }
    if (!css.trim()) {
      toast('Вставьте CSS-код в поле «CSS-код»', true);
      $('ruleCss').focus();
      return;
    }
    const btn = $('applyRule');
    btn.disabled = true;
    try {
      const res = await bridge.saveRule({
        id: editingId || undefined,
        name: $('ruleName').value,
        matches: tokens,
        css
      });
      if (!res || !res.ok) {
        toast('Не удалось сохранить стиль: ' + ((res && res.error) || 'неизвестная ошибка'), true);
        return;
      }
      const wasEditing = !!editingId;
      if (res.state) applyState(res.state);
      resetEditor();
      toast(wasEditing ? 'Стиль сохранён и применён к открытым вкладкам' : 'Стиль применён к открытым вкладкам');
    } catch (err) {
      toast('Не удалось сохранить стиль: ' + (err && err.message ? err.message : err), true);
    } finally {
      btn.disabled = false;
    }
  }

  $('applyRule').addEventListener('click', applyEditor);

  $('ruleCss').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      applyEditor();
    }
  });

  $('cancelEdit').addEventListener('click', () => resetEditor());

  $('clearEditor').addEventListener('click', () => {
    resetEditor();
    $('ruleName').focus();
  });

  /* загрузка готового .css-файла в поле CSS */
  $('pickCssFile').addEventListener('click', () => {
    const input = $('cssFileInput');
    input.value = '';
    input.click();
  });

  $('cssFileInput').addEventListener('change', async () => {
    const file = $('cssFileInput').files && $('cssFileInput').files[0];
    if (!file) return;
    if (file.size > 1024 * 1024) {
      toast('CSS-файл слишком большой (больше 1 МБ)', true);
      return;
    }
    try {
      const text = await file.text();
      $('ruleCss').value = text;
      if (!$('ruleName').value.trim()) {
        $('ruleName').value = file.name.replace(/\.css$/i, '');
      }
      $('editorHint').textContent = `Файл «${file.name}» загружен — укажите сайт и нажмите «Применить стиль»`;
      toast(`CSS-файл «${file.name}» загружен`);
    } catch (err) {
      toast('Не удалось прочитать файл: ' + (err && err.message ? err.message : err), true);
    }
  });

  /* -------------------------------------------------------- css: rules */

  function renderRules() {
    const box = $('rulesList');
    box.textContent = '';
    const rules = state.cssRules || [];
    $('cntRules').textContent = rules.length;

    if (!rules.length) {
      box.appendChild(el('div', 'empty', 'Своих стилей пока нет. Вставьте CSS выше, укажите сайт и нажмите «Применить стиль» — результат появится здесь.'));
      return;
    }

    for (const rule of rules) {
      const row = el('div', 'rule' + (rule.enabled === false ? ' off' : ''));
      const sw = el('label', 'switch');
      sw.title = rule.enabled === false ? 'Включить стиль' : 'Выключить стиль';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = rule.enabled !== false;
      cb.addEventListener('change', async () => {
        try {
          const res = await bridge.toggleRule(rule.id, cb.checked);
          if (res && res.state) applyState(res.state);
          toast(cb.checked ? 'Стиль включён' : 'Стиль выключен');
        } catch {
          toast('Не удалось переключить стиль', true);
        }
      });
      const slider = el('span', 'slider');
      sw.append(cb, slider);
      row.appendChild(sw);

      const main = el('div', 'rule-main');
      const top = el('div', 'rule-top');
      top.appendChild(el('span', 'rule-name', rule.name || 'Мой стиль'));
      const masks = rule.matches || [];
      const shown = masks.slice(0, 4);
      for (const m of shown) top.appendChild(el('span', 'badge site', shortMask(m)));
      if (masks.length > shown.length) top.appendChild(el('span', 'badge', '+' + (masks.length - shown.length)));
      main.appendChild(top);

      const preview = el('pre', 'rule-preview', String(rule.css || '').trim().split(/\r?\n/).slice(0, 2).join('\n') || '(пусто)');
      main.appendChild(preview);
      row.appendChild(main);

      const actions = el('div', 'rule-actions');
      const editBtn = el('button', 'btn ghost small', 'Изменить');
      editBtn.type = 'button';
      editBtn.addEventListener('click', () => loadRuleIntoEditor(rule));
      actions.appendChild(editBtn);

      const delBtn = el('button', 'btn danger-ghost small', 'Удалить');
      delBtn.type = 'button';
      arm(delBtn, 'Точно удалить?', async () => {
        try {
          const res = await bridge.deleteRule(rule.id);
          if (res && res.state) applyState(res.state);
          if (editingId === rule.id) resetEditor();
          toast('Стиль удалён');
        } catch {
          toast('Не удалось удалить стиль', true);
        }
      });
      actions.appendChild(delBtn);
      row.appendChild(actions);

      box.appendChild(row);
    }
  }

  /* ----------------------------------------------------- folder extensions */

  function renderFolders() {
    const box = $('foldersList');
    box.textContent = '';
    const list = state.extensions || [];
    $('cntFolders').textContent = list.length;

    if (!list.length) {
      box.appendChild(el('div', 'empty', 'Расширения ещё не установлены. Откройте вкладку «Chrome Web Store» и вставьте ссылку на расширение или нажмите «Установить из папки…» и выберите папку с manifest.json.'));
      return;
    }

    for (const ext of list) {
      const row = el('div', 'ext' + (ext.enabled === false ? ' off' : ''));

      const hasCss = ext.cssCount > 0;
      const hasJs = ext.jsCount > 0;
      let ico;
      const fallbackLetter = () => {
        ico.className = 'ext-ico' + (hasCss && hasJs ? ' both' : hasJs ? ' java' : '');
        ico.textContent = (ext.name || '?').trim().charAt(0).toUpperCase() || '?';
      };
      if (ext.icon) {
        ico = el('div', 'ext-ico img');
        const img = document.createElement('img');
        img.src = ext.icon;
        img.alt = '';
        img.addEventListener('error', fallbackLetter);
        ico.appendChild(img);
      } else {
        ico = el('div', 'ext-ico' + (hasCss && hasJs ? ' both' : hasJs ? ' java' : ''), (ext.name || '?').trim().charAt(0).toUpperCase());
      }
      row.appendChild(ico);

      const main = el('div', 'ext-main');
      const top = el('div', 'ext-top');
      top.appendChild(el('span', 'ext-name', ext.name));
      top.appendChild(el('span', 'ext-ver', 'v' + (ext.version || '1.0')));
      if (ext.source === 'store') top.appendChild(el('span', 'badge store', 'Chrome Web Store'));
      else top.appendChild(el('span', 'badge', 'папка'));
      main.appendChild(top);
      if (ext.description) main.appendChild(el('p', 'ext-desc', ext.description));

      const badges = el('div', 'ext-badges');
      if (ext.storeId) badges.appendChild(el('span', 'badge id', ext.storeId));
      if (ext.cssCount) badges.appendChild(el('span', 'badge', 'CSS: ' + ext.cssCount));
      if (ext.jsCount) badges.appendChild(el('span', 'badge', 'JS: ' + ext.jsCount));
      const masks = ext.matches || [];
      const shown = masks.slice(0, 5);
      for (const m of shown) badges.appendChild(el('span', 'badge site', shortMask(m)));
      if (masks.length > shown.length) badges.appendChild(el('span', 'badge', '+' + (masks.length - shown.length)));
      main.appendChild(badges);

      if (Array.isArray(ext.warnings) && ext.warnings.length) {
        main.appendChild(el('p', 'ext-warn', '⚠ ' + ext.warnings.join(' · ')));
      }
      row.appendChild(main);

      const actions = el('div', 'ext-actions');
      const sw = el('label', 'switch');
      sw.title = ext.enabled === false ? 'Включить расширение' : 'Выключить расширение';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = ext.enabled !== false;
      cb.addEventListener('change', async () => {
        try {
          const res = await bridge.toggleFolder(ext.id, cb.checked);
          if (res && res.state) applyState(res.state);
          toast(cb.checked ? 'Расширение включено' : 'Расширение выключено');
        } catch {
          toast('Не удалось переключить расширение', true);
        }
      });
      sw.append(cb, el('span', 'slider'));
      actions.appendChild(sw);

      const delBtn = el('button', 'btn danger-ghost small', 'Удалить');
      delBtn.type = 'button';
      arm(delBtn, 'Точно удалить?', async () => {
        try {
          const res = await bridge.removeFolder(ext.id);
          if (res && res.ok && res.state) {
            applyState(res.state);
            toast('Расширение «' + ext.name + '» удалено');
          } else {
            toast('Не удалось удалить: ' + ((res && res.error) || 'неизвестная ошибка'), true);
          }
        } catch (err) {
          toast('Не удалось удалить: ' + (err && err.message ? err.message : err), true);
        }
      });
      actions.appendChild(delBtn);
      row.appendChild(actions);

      box.appendChild(row);
    }
  }

  $('installExt').addEventListener('click', async () => {
    const btn = $('installExt');
    const note = $('installNote');
    note.hidden = true;
    btn.disabled = true;
    btn.textContent = 'Выберите папку…';
    try {
      const res = await bridge.installFromFolder();
      if (!res || res.canceled) return;
      if (!res.ok) {
        note.textContent = 'Не удалось установить расширение: ' + (res.error || 'неизвестная ошибка');
        note.classList.add('error');
        note.hidden = false;
        toast('Не удалось установить расширение', true);
        return;
      }
      if (res.state) applyState(res.state);
      toast('Расширение «' + res.name + '» установлено и применено к открытым вкладкам');
    } catch (err) {
      note.textContent = 'Не удалось установить расширение: ' + (err && err.message ? err.message : err);
      note.classList.add('error');
      note.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Установить из папки…';
    }
  });

  /* --------------------------------------------------- Chrome Web Store */

  async function installFromStore() {
    const input = $('storeInput');
    const btn = $('installStore');
    const note = $('storeNote');
    const value = input.value.trim();
    note.hidden = true;
    note.classList.remove('error');
    if (!value) {
      note.textContent = 'Вставьте ссылку из Chrome Web Store или ID расширения';
      note.classList.add('error');
      note.hidden = false;
      input.focus();
      return;
    }
    btn.disabled = true;
    btn.textContent = 'Загрузка…';
    input.disabled = true;
    try {
      const res = await bridge.installFromStore(value);
      if (!res) {
        note.textContent = 'Не удалось установить расширение: нет ответа от браузера';
        note.classList.add('error');
        note.hidden = false;
        return;
      }
      if (!res.ok) {
        note.textContent = 'Не удалось установить расширение: ' + (res.error || 'неизвестная ошибка');
        note.classList.add('error');
        note.hidden = false;
        toast('Не удалось установить из Chrome Web Store', true);
        return;
      }
      if (res.state) applyState(res.state);
      input.value = '';
      const parts = [`«${res.name}» v${res.version || '1.0'} установлено`];
      if (!res.contentCount) parts.push('в манифесте нет content_scripts — стили и скрипты на сайтах не применяются');
      else parts.push('content_scripts: ' + res.contentCount);
      if (Array.isArray(res.warnings) && res.warnings.length) parts.push('предупреждения: ' + res.warnings.join('; '));
      note.textContent = 'Расширение ' + parts.join(' · ') + '. Открытые вкладки получили стили сразу; JS-скрипты применятся после перезагрузки страниц.';
      note.hidden = false;
      toast('Расширение «' + res.name + '» установлено из Chrome Web Store');
    } catch (err) {
      note.textContent = 'Не удалось установить расширение: ' + (err && err.message ? err.message : err);
      note.classList.add('error');
      note.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Установить';
      input.disabled = false;
    }
  }

  $('installStore').addEventListener('click', installFromStore);
  $('storeInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      installFromStore();
    }
  });
  $('openStore').addEventListener('click', () => bridge.openStore(''));

  /* ------------------------------------------------------------- boot */

  resetEditor();

  window.kleverInternal?.onState?.(() => { refreshState(); });
  refreshState();
})();
