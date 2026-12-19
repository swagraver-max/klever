# Клевер

**Клевер** — быстрый браузер для Windows на движке Chromium (Electron) с поддержкой расширений Chrome, тёмными темами, фонами новой вкладки и локальным голосовым поиском.

> **Создано: [swagraver-max](https://github.com/swagraver-max)**  
> Автор и владелец проекта — **swagraver-max**.  
> Лицензия: **GNU GPL v3.0** (см. файл [LICENSE](LICENSE)).

## Возможности

- Вкладки, адресная строка с подсказками, закладки, история, загрузки, менеджер паролей (шифрование через Windows DPAPI).
- Темы оформления и фоны новой вкладки: «Горы», «Сакура», «Цветение», Minecraft.
- Система расширений Chrome (Manifest V2/V3): установка из папки и Chrome Web Store, content_scripts, фоновые `service_worker`/страницы, popup-меню расширений, `chrome.*` API (`runtime`, `storage`, `tabs`, `cookies`, `alarms`, `proxy`, `webRequest.onAuthRequired`, `offscreen`, `tabCapture`).
- Локальный голосовой поиск (sherpa-onnx, модель vosk-ru-small).
- Горячие клавиши: `Ctrl+T`, `Ctrl+W`, `Ctrl+Tab`, `Ctrl+L`, `Ctrl+R`, `Ctrl+J`, `Alt+←/→`, `F12` и другие.
- Собственный установщик `Setup.exe`, который скачивает готовую сборку браузера.
- Мастер первого запуска «Клевер, давайте настроим»: выбор поиска, темы и фона новой вкладки, а затем предложение войти через Google, Яндекс или другие сервисы. Показывается новым пользователям и после обновления версии.

## Скачать

- **Установщик:** [Setup.exe](https://github.com/swagraver-max/klever/releases/latest) (прикреплён к релизу)
- **Готовая сборка без исходников:** [Klever-win64.zip](https://github.com/swagraver-max/klever/releases/latest/download/Klever-win64.zip)

Установщик распаковывает Клевер в `%LOCALAPPDATA%\Klever`, создаёт ярлыки «Клевер» на рабочем столе и в меню «Пуск» и может сразу запустить браузер.

## Запуск из исходников

Нужен Node.js 22+.

```bat
npm install
node node_modules\electron\install.js
npm start
```

Или запустите `Клевер.bat` — он запускает `node_modules\electron\dist\electron.exe` с папкой проекта.

## Структура проекта

- `main.js` — главный процесс: окна, вкладки, расширения, загрузки, темы.
- `preload-*.js`, `ext-api-preload.js` — мосты и реализация `chrome.*` для страниц и расширений.
- `extensions.js` — установка и разбор расширений Chrome (Manifest V2/V3).
- `importer.js`, `suggest.js`, `voice.js` — импорт данных, подсказки адресной строки, голосовой поиск.
- `ui/` — страницы интерфейса (новая вкладка, настройки, меню, расширения, загрузки).
- `assets/`, `models/`, `icon.ico`, `icon.png` — ресурсы и модель распознавания речи.
- `Исходники Setup/` — исходники и сборка установщика `Setup.exe`.
- `.github/workflows/release.yml` — автоматическая сборка релиза на GitHub Actions.

## Сборка релиза

При пуше тега вида `v1.0` GitHub Actions собирает `Klever-win64.zip` и прикрепляет его к релизу. Вручную установщик пересобирается командой `Исходники Setup\build.bat`.

## Лицензия и авторство

Проект распространяется под лицензией **GNU General Public License v3.0**. Вы можете использовать, изменять и распространять код, в том числе в коммерческих целях, при условии сохранения авторства и предоставления исходного кода производных работ под той же лицензией.

**Создано: swagraver-max** — пожалуйста, сохраняйте эту надпись и ссылку на оригинальный репозиторий: https://github.com/swagraver-max/klever

Copyright (C) 2026 swagraver-max
