# История разработки

Здесь указаны только этапы, подтверждаемые историей Git. Первоначальная версия была загружена пакетами, поэтому отдельные коммиты для каждого раннего изменения восстановить нельзя.

| Дата | Коммит | Изменение |
|---|---|---|
| 20.12.2026 | `Initial commit` | Создан репозиторий. |
| 20.12.2026 | `Add files via upload` | Загружен первый набор исходных файлов. |
| 20.12.2026 | `Add files via upload` | Загружена версия в `shishka-v2/`, включая модули и тесты. |
| 21.12.2026 | `Очистка репозитория и настройка публикации Шишки` | Удалены дубли корневой версии, оставлена рабочая папка, добавлен `netlify.toml`. |
| 21.12.2026 | `test: make P1 browser checks cross-platform and add third XSS case` | Добавлен поиск Chrome/Chromium для Windows, macOS и Linux; E2E проверяет три вредных строки в поиске. |
| 21.12.2026 | `docs: align README, SPEC and verification notes with current implementation` | Обновлены инструкции, P1, статус автотегов и отчёт тестирования. |
| 21.12.2026 | `security: add security self-review, gitignore and development history` | Добавлены самопроверка безопасности, исключения локальных секретов и журнал разработки. |
| 21.12.2026 | `docs: record exact audit scope and follow-on commit history` | Уточнены границы проверки истории Git и список фактически сделанных изменений. |
| 21.12.2026 | `test: include local audio-file import in the P1 browser scenario` | E2E-сценарий расширен проверкой импорта временного WAV-файла через настоящий файловый input.
| 21.12.2026 | `docs: describe real-file import coverage in README and verification` | Обновлены README и отчёт тестирования: описан новый шаг импорта файла в E2E. |
| 21.12.2026 | `ci: run P1 tests in Chrome on GitHub Actions` | Добавлен workflow, который устанавливает Chrome и запускает полный набор `npm test` при push и pull request. |
| 21.12.2026 | `test: run headless Chrome reliably in GitHub CI and expose launch diagnostics` | Исправлен запуск headless Chrome в Linux CI и добавлен вывод диагностики при старте браузера. |
| 21.12.2026 | `test: stabilize P1 history and theme persistence assertions` | E2E ждёт сохранения истории перед сравнением и проверяет восстановление темы после перезагрузки. |
| 21.12.2026 | `ci: scan full Git history for secrets and update action runtimes` | Добавлен отдельный job сканирования секретов, первоначально с Gitleaks Action. |
| 21.12.2026 | `ci: scan all reachable Git history with Gitleaks` | Переведено сканирование истории на команду Gitleaks с `--log-opts=--all`. |
| 21.12.2026 | `ci: mark Docker-mounted Git workspace safe for full-history scan` | Исправлен доступ контейнера Gitleaks к смонтированному Git-репозиторию. Полный скан завершился: 18 коммитов, утечек не найдено. |

## Что важно про историю

Ранние файлы были добавлены через две массовые загрузки. Поэтому история первоначальной разработки не показывает отдельные шаги создания функций. Это ограничение исходного способа ведения репозитория, и оно не исправляется фиктивным переписыванием дат.

Начиная с аудита 21 декабря изменения разделены на осмысленные коммиты. Дальнейшую работу нужно продолжать такими же небольшими шагами: `feat:`, `fix:`, `test:`, `docs:`. Не объединять несвязанные изменения и не переписывать старую историю.
