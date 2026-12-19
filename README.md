# Клевер — многофайловый сайт браузера

Открывается локально без интернета: три HTML-страницы, отдельные CSS и JavaScript-файлы, SVG-логотип и иконка. Внешние ссылки ведут только на GitHub-релизы и репозиторий.

## Структура

- `index.html` — главная: hero с интерактивным макетом браузера (вкладки «Новая вкладка», «Расширения», «Голосовой поиск»), демонстрация поиска, блоки возможностей, сцены новой вкладки, горячие клавиши.
- `features.html` — подробные возможности и интерактивный выбор фона новой вкладки («Горы», «Сакура», «Цветение», Minecraft).
- `download.html` — ссылки на `Setup.exe` и `Klever-win64.zip`, кнопка копирования прямой ссылки, шаги установки и запуск из исходников.
- `assets/css/styles.css` — общие стили, три цветовые темы (фиолетовая, изумрудная, розовая), адаптивная вёрстка.
- `assets/js/main.js` — переключение тем (с безопасным `localStorage`), мобильное меню, год в подвале, появление секций.
- `assets/js/home.js` — вкладки макета браузера, часы, локальные подсказки поиска, демонстрация голосового поиска.
- `assets/js/features.js` — выбор и предпросмотр сцены новой вкладки.
- `assets/js/download.js` — копирование ссылки на установщик с резервным выделением текста.
- `assets/img/logo.svg`, `assets/img/clover-outline.svg`, `assets/img/icon.png` — локальные изображения.

## Открыть

Откройте `index.html` в браузере (в том числе в Клевере) двойным кликом или перетащите файл в окно. Все пути относительные, сервер не нужен.

## Проверка

Из корня рабочей папки (рядом с `klever-site`):

```text
multitool-node --skill websites site.cjs check-directory klever-site
multitool-node --skill websites verify.cjs klever-site/index.html
multitool-node --skill websites verify.cjs klever-site/features.html
multitool-node --skill websites verify.cjs klever-site/download.html
```

Для локального предпросмотра по HTTP:

```text
multitool-node --skill websites site.cjs preview klever-site
```

Результаты браузерной проверки сохраняются в скрытой папке `.office-verify` и не входят в архив `klever-site.zip`.
