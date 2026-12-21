# История разработки

Здесь указаны этапы, которые подтверждаются коммитами репозитория. Первоначальные файлы загружались пакетами, поэтому отдельную раннюю историю создания каждой функции восстановить нельзя.

| Дата | Коммит | Изменение |
|---|---|---|
| 20.12.2026 | `Initial commit` | Создан репозиторий. |
| 20.12.2026 | `Add files via upload` | Загружен первый набор исходных файлов. |
| 20.12.2026 | `Add files via upload` | Загружена версия приложения в `shishka-v2/`, включая модули и тесты. |
| 21.12.2026 | `Очистка репозитория и настройка публикации Шишки` | Удалены дубли корневой версии, оставлена рабочая папка, добавлен `netlify.toml`. |
| 21.12.2026 | `test: make P1 browser checks cross-platform and add third XSS case` | Добавлен поиск Chrome/Chromium для Windows, macOS и Linux; E2E проверяет три вредных строки в поиске. |
| 21.12.2026 | `docs: align README, SPEC and verification notes with current implementation` | Уточнены текущие функции, статус автотегов и инструкции запуска. |
| 21.12.2026 | `security: add security self-review, gitignore and development history` | Добавлены SECURITY.md, .gitignore и этот журнал. |
| 21.12.2026 | `test: include local audio-file import in the P1 browser scenario` | Добавлена проверка импорта аудиофайла через настоящий файловый input. |
| 21.12.2026 | `ci: run P1 tests in Chrome on GitHub Actions` | Настроен автоматический запуск unit и E2E тестов с Chrome. |
| 21.12.2026 | `test: run headless Chrome reliably in GitHub CI and expose launch diagnostics` | Исправлен запуск headless Chrome в Linux CI. |
| 21.12.2026 | `test: stabilize P1 history and theme persistence assertions` | Стабилизированы проверки истории и сохранения темы после перезагрузки. |
| 21.12.2026 | `ci: scan all reachable Git history with Gitleaks` | Настроено сканирование всей доступной истории Git с `--log-opts=--all`. |
| 21.12.2026 | `ci: mark Docker-mounted Git workspace safe for full-history scan` | Исправлена работа Gitleaks в Docker; первый полный скан прошёл без найденных секретов. |
| 21.12.2026 | `test: run the full P1 flow on imported local audio files` | Начат перенос E2E-сценария с демо-музыки на импортированные файлы. |
| 21.12.2026 | `test: navigate from imported library to mood selection in P1` | Добавлен пользовательский переход из библиотеки на экран подбора. |
| 21.12.2026 | `test: cover P1 import acceptance with ten local audio files` | Уточнена проверка критерия импорта 10 аудиофайлов. |
| 21.12.2026 | `test: import ten local audio fixtures throughout the P1 scenario` | P1 проходит на 10 временных WAV, импортированных через файловый input, а не на демо-библиотеке. |
| 21.12.2026 | `docs: finalize P1, security and verification evidence` | README, SECURITY.md и VERIFICATION.md синхронизированы с успешным CI: 117 unit, 42 E2E и Gitleaks без утечек. |
| 21.12.2026 | `docs: record latest successful CI results` | Записан последний успешный прогон: 117 unit, 42 E2E; Gitleaks просканировал 30 коммитов (около 611 876 байт), утечек не найдено ([CI №50879723293](https://github.com/kammilla-prog/shiska2.0/actions/runs/50879723293)). |
| 21.12.2026 | `Merge final P1, security and verification preparation` | Финальные документы и доказательства P1 объединены в основную ветку; последняя проверка CI — 117 unit, 42 E2E и Gitleaks без утечек. |
| 21.12.2026 | `docs: synchronize assignment evidence with latest CI` | Сверены README, SECURITY.md и VERIFICATION.md с результатами повторной проверки основной ветки. |

## Что важно про историю

Ранние файлы были добавлены двумя массовыми загрузками. Поэтому ранняя история не показывает каждый отдельный шаг создания функций. Это ограничение исходного способа ведения репозитория; я не создавала фиктивные или задним числом датированные коммиты.

После загрузки первой версии изменения фиксировались отдельными коммитами с сообщениями по смыслу: `feat:`, `fix:`, `test:`, `docs:`, `ci:`.
