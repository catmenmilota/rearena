# Сборка ReArena Studio 0.4.2

## Устройство программы

Основной редактор работает в WebView2 внутри нативного окна Rust (Wry и Tao). Для встроенного композитора используется Rust + wgpu. Параметр --ensure-runtime проверяет наличие WebView2 и при необходимости запускает официальный загрузчик Microsoft. В режиме разработки скопируйте WebView2Loader.dll и MicrosoftEdgeWebview2Setup.exe из installer/webview2 рядом с исполняемым файлом. Экспериментальная версия egui сохранена под флагом --native-preview.

Сервер на Rust запускается в процессе приложения. [Пульт](PHONE.md) и сетевой приёмник открываются в браузере. Графический модуль WebAssembly встроен в EXE для сетевого просмотра. Изменения ресурсов, подключённых через `include_bytes!` или `include_str!`, требуют пересборки EXE.

Для декодирования видео, захвата и локального аудио предусмотрены отдельные программы FFmpeg. Документы преобразуются в страницы через Windows PowerShell и системные компоненты Windows. Возможности форматов описаны в [разделе источников](SOURCES.md).

## Сборка Windows x64

Команды выполняются в PowerShell 7 из корня репозитория. Нужны Rust stable с целью wasm32-unknown-unknown, wasm-bindgen-cli 0.2.100 и инструменты сборки Windows. В конфигурации GNU используются LLVM-MinGW, windres, ar и rust-lld. Скрипты поддерживают локальный комплект в `.tools` и инструменты в PATH. Зависимости зафиксированы в `Cargo.lock` и `native/Cargo.lock`.

```powershell
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.100 --locked
.\build-native.ps1
```

Первый этап обновляет файлы в `gpu`, второй создаёт `native\target\release\rearena.exe`. Если модуль для зрителя уже собран и его исходники не менялись, допустим `.\build-native.ps1 -SkipGpu`. Запускайте полученный EXE напрямую для проверки последней сборки. Скрипт `start.cmd` сначала ищет упакованную версию 0.4.2, затем локальную сборку. `start-lan.cmd` добавляет параметр `--lan`.

## Публикация обновлений

Для автоматического обновления публикуйте стабильный выпуск в `catmenmilota/rearena` с тегом `vX.Y.Z` и признаком Latest. Сначала загрузите в черновик `ReArena-Setup-x64.exe`, архив и контрольные суммы. Проверьте, что GitHub API возвращает для установщика `state=uploaded` и `digest=sha256:…`. Версия тега должна совпадать с `native/Cargo.toml` и `installer/ReArena.iss`. Проверьте правила выбора релиза через `powershell -NoProfile -File tests/updates.ps1` и интерфейс через `node tests/updates.cjs`.

Проверку выполняет фоновый процесс Windows PowerShell, запущенный оболочкой Rust. Он получает только метаданные публичного выпуска и установщик. В каталоге `%LOCALAPPDATA%\ReArena\Updates` хранятся загруженный файл, флаг отключения и сообщение о последней ошибке установки. Установка начинается после выхода процесса. При наличии `ReArena.install` используется обычное обновление, иначе установщик распаковывает файлы с `/ISOLATED=1` без регистрации. Сохраняйте этот режим в следующих версиях установщика. При изменении состава пакета проверяйте обновление поверх старой копии.

## Медиакомпоненты

Используется архив `ffmpeg-n8.1-latest-win64-lgpl-shared-8.1.zip` в варианте shared LGPL x64 из [сборок FFmpeg](https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases). Имя latest может указывать на другой выпуск. Точная версия, ссылки и контрольная сумма зафиксированы в `installer/ffmpeg-notice.txt`. Сохраните соответствующий архив как `.tools/ffmpeg-lgpl.zip`. Для тестирования сборки разработчика распакуйте его до запуска приложения.

```powershell
$archive = '.tools/ffmpeg-lgpl.zip'
$hash = '070a4496c0d4855404f29cfffd88843f917b0daf87af9c33666a08b3128ead8e'
if ((Get-FileHash $archive).Hash -ne $hash) { throw 'Unexpected FFmpeg archive' }
Expand-Archive -LiteralPath $archive -DestinationPath .tools/ffmpeg-lgpl
```

В `.tools/ffmpeg-lgpl/ffmpeg-n8.1-latest-win64-lgpl-shared-8.1/bin` должны находиться ffmpeg.exe, ffprobe.exe, ffplay.exe и DLL. Упаковщик использует этот каталог или проверяет и распаковывает архив при отсутствии ffmpeg.exe. У пользователя все компоненты расположены в `ffmpeg\bin` относительно ReArena.exe. Сохраняйте структуру папок переносимой версии.

## Проверки

Для тестов с примерами укажите абсолютный путь к `tests/media`. Там находятся двухстраничный PDF, тестовый слайд PPTX и секундный VP9 WebM с полупрозрачностью. Без переменной REARENA_FIXTURES проверка импорта пропускается.

```powershell
$env:REARENA_FIXTURES = (Resolve-Path tests/media).Path
cargo test --release --locked --manifest-path native/Cargo.toml
```

Если компоновщик GNU по умолчанию недоступен, используйте rust-lld в той же среде, что и для сборки. Для полностью заполненного кеша Cargo доступен флаг `--offline`.

```powershell
$env:RUSTFLAGS = '-C link-self-contained=yes'
$messages = cargo rustc --release --locked --manifest-path native/Cargo.toml --tests --message-format=json -- -C linker=rust-lld -C linker-flavor=ld.lld
if ($LASTEXITCODE) { throw 'Test build failed' }
$tests = $messages | ConvertFrom-Json | Where-Object { $_.profile.test -and $_.executable }
if (-not $tests) { throw 'Test executable missing' }
foreach ($test in $tests) {
    & $test.executable
    if ($LASTEXITCODE) { throw 'Native tests failed' }
}
```

Для проверки запуска с GPU выполните следующую команду в графической сессии Windows. Режим `--smoke` проверяет сохранение и чтение временного проекта и открывает тестовые окна. Параметр REARENA_SHOTS задаёт существующий каталог снимков. Для обновления руководства используйте `docs` в качестве каталога. Не задавайте переменную, если снимки не требуются.

```powershell
$env:REARENA_SHOTS = (Resolve-Path docs).Path
$process = Start-Process .\native\target\release\rearena.exe -ArgumentList '--smoke' -Wait -PassThru
if ($process.ExitCode) { throw 'GPU smoke test failed' }
```

Автоматические проверки не измеряют задержку реальных мониторов. Перед показом проверьте маршрутизацию каждого выхода, разрешение, захват устройств и воспроизведение на целевой видеокарте. Прежние тесты браузерного редактора не подтверждают работу нативного интерфейса.

## Переносимый архив и установщик

Нужны Node.js с доступным модулем marked, локальный кеш исходников Cargo для генерации уведомлений и Inno Setup 6 с русской локализацией. Скрипт `installer/manual.cjs` собирает `docs/Guide.html` со встроенными иллюстрациями. Для упаковки уже собранного EXE выполните следующую команду. Если требуется пересборка перед упаковкой, уберите `-SkipBuild`.

```powershell
.\installer\package.ps1 -SkipBuild -Compiler 'C:\Program Files (x86)\Inno Setup 6\ISCC.exe'
```

В `dist\0.4.2` появятся следующие файлы.

| Путь | Назначение |
|---|---|
| `ReArena\ReArena.exe` | Запуск из распакованного каталога со всеми компонентами |
| `ReArena-Portable-x64.zip` | Переносимая сборка |
| `ReArena-Setup-x64.exe` | Установка для текущего пользователя, ярлыки и выбор ассоциации .arena |
| `SHA256SUMS.txt` | SHA-256 установщика и архива |

Старый каталог `dist\ReArena` не используется. Если в папке нового выпуска обнаружены посторонние файлы, упаковка останавливается. Сохраните такие файлы вне каталога дистрибутива.
