# Health & Development Center — конфигурация и эксплуатация

Встроенная подсистема самоконтроля Conditera. Не отдельная панель — часть приложения.
Архитектура — пять уровней (§3 ТЗ): сбор фактов → детерминированные проверки → диагностика → ИИ-советы → управляемое исполнение.

## Где что лежит (карта интеграции)

| Компонент | Расположение |
|---|---|
| Миграция (7 таблиц, схема `health`, RLS) | `supabase/migrations/20270101000006_health_center.sql` |
| Реестр детерминированных проверок (20) | `src/lib/health/checks.ts` |
| Раннер (хранение прогонов, находки, дедупликация) | `src/lib/health/runner.ts` |
| Классификация и приоритеты | `src/lib/health/diagnostics.ts` |
| Маскирование перед внешней передачей | `src/lib/health/masking.ts` |
| Адаптеры локальной/облачной модели и агента | `src/lib/health/adapters.ts` |
| API | `src/app/api/admin/health/{route.ts,tasks/route.ts,adapters/route.ts}` |
| Интерфейс | `/admin/health` (страница `src/app/admin/health/page.tsx`, компонент `src/components/admin-health-center.tsx`), вкладка «Центр качества» в `/admin` |
| CLI-раннер (CI/расписание) | `scripts/health-run.mjs` |
| Очередь агента (файловый обмен) | `project-health/agent-inbox/` (pending/, done/, PROTOCOL.md) |
| Конституция (источник требований проверок) | `PROJECT_CONSTITUTION.md` |
| Self-тест подсистемы | `scripts/health-selftest.mjs` |

## Проверки (20, все детерминированные)

- **technical**: app_http, api_health, db_connect, pg_extensions, migrations_applied, worker_heartbeat.
- **consistency**: transition_matrix (матрица переходов), price_integrity (сумма = позициям), settlement_match, server_side_pricing (static-проверка исходника API).
- **flow**: flow_invalid_transition (409 на недопустимый переход), flow_order_visibility (изоляция заказа), flow_lifecycle (полный 17-этапный сценарий, тяжёлая — отдельно).
- **security**: rls_enabled, auth_required, register_rate_limit, secrets_in_repo.
- **performance**: perf_home.
- **ai**: ai_local_llm (честно skip, если не настроена), agent_inbox.

Ограничения: повторный ручной прогон не чаще 30 с (HC_RATE 409); тяжёлая проверка lifecycle запускается только явно (кнопка «Полный прогон», `--heavy`, или в группе `flow` при явном выборе).

## Локальная модель (без установки моделей)

OpenAI-compatible endpoint. Переменные окружения сервера:

```
HC_LLM_URL=http://127.0.0.1:11434/v1   # Ollama / LM Studio / llama.cpp server
HC_LLM_MODEL=qwen2.5-coder:7b          # имя модели на сервере
HC_LLM_TIMEOUT_MS=20000
```

Включение: `health.adapter_config` (kind=`local_llm`, name=`local-openai-compatible`, enabled=true) — через `/api/admin/health/adapters` или SQL.
Модель **не устанавливается автоматически**. Недоступность модели — состояние `warn`/`skip`, базовые проверки продолжают работать. Модель получает только маскированный контекст и не меняет статусы.

## Облачная модель

```
HC_CLOUD_PROVIDER=openrouter|openai
HC_CLOUD_MODEL=...
HC_CLOUD_API_KEY=...     # только переменная окружения, в БД не сохраняется
```

По умолчанию выключена. Перед отправкой — `maskSensitive()` (токены, JWT, ключи, пароли, e-mail, телефоны) и усечение контекста.

## Локальный агент

Подтверждённый механизм — файловый обмен: `project-health/agent-inbox/pending/<task-id>.json` → агент кладёт `done/<task-id>.json` (`claimed_fixed`, `diff`, `notes`, `branch`). См. `project-health/agent-inbox/PROTOCOL.md`. Если у агента появится CLI/HTTP/MCP — добавить адаптер в `adapters.ts` (интерфейс `AgentAdapter`), не меняя бизнес-логику.

Гарантии: `claimed_fixed` **не** закрывает задачу; `resolved` ставит только `verify` (независимый перезапуск проверки находки); опасные операции — через `health.approvals` (granted только администратором); каждое действие — в `health.agent_audit`.

## Очередь задач

Состояния: detected → triaged → planned → (awaiting_approval) → in_progress → verification → resolved | rejected | blocked.
Независимая проверка: кнопка «Независимая проверка» (или `POST tasks {action:'verify'}`) — перезапускает проверку, связанную с находкой; pass → resolved (+закрытие находки), fail → blocked.

## CI и расписание

- `scripts/health-run.mjs` — вход под демо-админом, прогон через API, exit 1 при упавших проверках.
- CI: job `health` в `.github/workflows/tests.yml` (после сборки/старта приложения) + еженедельный cron.
- Ручной прогон в браузере: Админ-панель → Центр качества → «Запустить все быстрые проверки».

## Честность

- Результаты только реальные; «skip» — честное «не проверено» (например, ИИ не настроен).
- Дедупликация находок: повторный провал обновляет находку, не плодит дубли.
- Секреты в `health.adapter_config` не сохраняются (фильтр key/secret/token/password).
- RLS: таблицы `health.*` читают/пишут только администраторы (JWT-контекст), серверный контур — как у остальных технических схем.
