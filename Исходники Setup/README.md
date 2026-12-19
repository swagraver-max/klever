# Исходники Setup — установщик браузера Клевер

Папка содержит всё для установки готового браузера Клевер на компьютер без исходников.

## Что внутри

- **Setup.exe** — кастомный установщик Клевера на C++ (Win32 + GDI+, без .NET).
  Тёмно-фиолетовый интерфейс со скруглёнными углами окна, логотипом-клевером, градиентными
  кнопками и чекбоксами. Скачивает готовый `Klever-win64.zip` по ссылке из `config.txt`
  (GitHub Releases), распаковывает в `%LOCALAPPDATA%\Klever`, создаёт ярлыки «Клевер» на
  рабочем столе и в меню «Пуск», может сразу запустить браузер.
- **Klever-win64.zip** — готовая портативная сборка Клевера (Electron + файлы браузера
  + модули распознавания речи, без исходников). Используется как локальный запасной
  вариант, если ссылка на GitHub не настроена или недоступна.
- **config.txt** — настройка: строка `URL=` со ссылкой на `Klever-win64.zip` в GitHub Releases.
  Уже настроена на репозиторий https://github.com/swagraver-max/klever
  (ссылка: https://github.com/swagraver-max/klever/releases/latest/download/Klever-win64.zip).
- **src/Setup.cpp** — исходный код установщика (C++17, Win32 + GDI+, WinHTTP, без сторонних
  библиотек). Автор: swagraver-max, лицензия GPL-3.0-only.
- **src/setup.rc**, **icon.ico** — ресурс иконки программы.
- **build.bat** — пересборка Setup.exe из Setup.cpp через MSVC (Visual Studio 2022,
  Build Tools или Community; `rc.exe` + `cl.exe`).
- **src/Setup.cs** — старая версия установщика на C# (WinForms), не используется.

## Как выложить на GitHub

1. Создайте репозиторий на GitHub (например, `klever`).
2. Загрузите в него исходники Клевера (содержимое папки `Клевер (исходники)`).
3. В репозитории откройте **Releases → Draft a new release**, тег например `v1.0`,
   прикрепите файл `Klever-win64.zip` и опубликуйте релиз.
4. В `config.txt` рядом с Setup.exe укажите ссылку вида:
   `URL=https://github.com/ВАШ_ЛОГИН/klever/releases/latest/download/Klever-win64.zip`
5. Можно прикрепить `Setup.exe` к тому же релизу — пользователи скачают установщик,
   а он сам скачает браузер.

Файл `.github/workflows/release.yml` в корне исходников автоматически собирает
`Klever-win64.zip` и прикрепляет его к GitHub Release при пуше тега `v*`.
