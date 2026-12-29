# RUNBOOK — развёртывание Conditera с нуля

Время на чистой машине: ≤ 30 минут. Знания вне документа не требуются.

## Вариант A — машина с Docker (целевая, Windows-хост владельца)

```bash
# 1. Зависимости: Docker 24+ (compose v2.20+ для include) + git
git clone <repo> conditera && cd conditera

# 2. Окружение: сгенерировать обязательные секреты (9 шт., chmod 600) и дополнить провайдеров
bash scripts/gen-docker-env.sh          # пишет .env.docker в текущем каталоге
node scripts/gen-storage-keys.mjs .env.docker   # → вставить STORAGE_*_KEY в .env.docker

# 3. Поднять стек (db + gotrue + postgrest + storage + kong + app + chat + worker + caddy)
#    Миграции применяет контейнер app при старте (контур conditera_migrator).
docker compose --env-file .env.docker up -d --build

# 4. Проверка health
curl http://127.0.0.1:3000/api/health   # status: ok | degraded (без настроенных SMTP/SMS)
```

Что делает среда при первом старте: initdb-контур `docker/initdb/01-runtime-roles.sh`
создаёт роли контуров (conditera_app / conditera_migrator / GoTrue / Storage /
authenticator), права и расширения; app-контейнер применяет миграции из
`supabase/migrations` и поднимает Next.js; worker обрабатывает outbox-уведомления.
Caddy терминирует TLS (conditera.ru — см. docker/Caddyfile) и публикует только 80/443;
PostgreSQL, gateway, chat и worker наружу не выходят.

Резервные копии и восстановление: `npm run db:backup` (дамп + ротация + git-копия),
`npm run db:restore [--force]`. Мониторинг: `node scripts/monitor.mjs` (см. §«Эксплуатация»).

### Windows 11 Pro: исполняемые PowerShell-сценарии (deploy\windows\)

Базовый bash-путь выше работает на любой ОС; для целевой Windows-машины подготовлены
готовые сценарии (UTF-8 BOM, Windows PowerShell 5.1+):

| Сценарий | Назначение |
|---|---|
| `deploy.ps1` | Первый запуск: проверка Docker Desktop, генерация `.env.docker` со всеми 9 обязательными секретами (+ STORAGE_*_KEY), сборка, `up -d --wait`, health-гейты; `-Seed` — идемпотентный сид; `-InitEnv` — пересоздать секреты |
| `restart.ps1` | Обычный перезапуск без пересборки (`-Recreate` — пересоздание контейнеров) |
| `stop.ps1` | Остановка стека (`docker compose stop` — контейнеры и тома сохраняются, без down) |
| `status.ps1` | Контейнеры, health (app/kong/chat/worker-outbox), версия PG, число миграций, тома |
| `update.ps1` | Pre-deploy бэкап → метки `:previous` → сборка → up (миграции в CMD app) → health-гейт → автооткат образа при провале; `-GitPull` — fast-forward исходников |
| `backup.ps1` | pg_dump -Fc внутри контейнера db, проверка `pg_restore --list`, копирование `docker compose cp` на хост, ротация `-Keep 14` |
| `restore.ps1` | Безопасное восстановление: в отдельную БД `conditera_restore` → контрольные проверки → возврат ownership прикладных схем `conditera_migrator` → подмена; прежняя база сохраняется как `conditera_pre_restore_*` |
| `rollback.ps1` | Откат к образам `:previous` (миграции forward-only; данные — только через restore.ps1) |

```powershell
powershell -ExecutionPolicy Bypass -File .\deploy\windows\deploy.ps1 -Seed
powershell -File .\deploy\windows\status.ps1
```

Контур миграций в Docker: `db-migrate.mjs`/`seed.mjs` подключаются под `conditera_migrator`
напрямую (пароль `CONDITERA_MIGRATE_DB_PASSWORD` из compose); пароль суперпользователя
postgres в app-контейнер не передаётся. На dev-хосте (trust-аутентификация) работает прежний
admin-пробив с переключением на мигратора.

Telegram-канал на localhost-развёртывании (публичного webhook-URL нет) включается опциональным
профилем compose: `docker compose --env-file .env.docker --profile telegram up -d telegram-poller`
— без `TELEGRAM_BOT_TOKEN` процесс честно завершается, канал считается неподключённым.

Healthcheck'и compose адаптированы под реальное содержимое образов: GoTrue/Storage —
код ответа wget (alpine, busybox), kong — штатный `kong health`, app — fetch Node 22
(в bookworm-slim нет wget), postgrest — без внутреннего healthcheck (нет HTTP-клиента),
маршрутизация Kong проверяется хост-пробой в status.ps1.

## Вариант B — среда без Docker (проверено в песочнице разработки)

PostgreSQL 17 ставится в каталог проекта как переносимый runtime (полная сборка theseus-rs 17.6 + pgvector 0.8.1, скомпилированный под неё).

```bash
# 1. Node.js 20.9+ (проверено на 24), зависимости
npm install
# 2. .env.local из .env.example, JWT_SECRET обязателен
# 3. Bootstrap БД: initdb → роли Supabase-контура → БД conditera → расширения (vector, pg_trgm, unaccent, pgcrypto, btree_gin)
npm run db:bootstrap
# 4. Миграции (supabase/migrations, порядок нумерации, каждая — транзакция)
npm run db:migrate
# 5. Идемпотентные сиды
npm run db:seed
# 6. Сборка и запуск всех сервисов (app :3000, chat :3030, outbox-worker)
npm run build
node scripts/runtime/services-start.mjs
# 7. Health
curl http://127.0.0.1:3000/api/health
```

Скрипты управления БД: `npm run db:start | db:stop | db:status | db:migrate | db:seed | db:bootstrap`.
Каталог данных — `runtime/pgdata` (никогда не удаляется скриптами). Unix-сокет — `/tmp/conditera-pgsock` (вне дерева исходников: сканеры файлов падают на special-файлах).

## Env-шаблон

Все ключи — в `.env.local` (в `.gitignore`). `.env.example` содержит имена без значений. Обязательные: `PGHOST/PGPORT/PGDATABASE/PGSUPERUSER`, `JWT_SECRET`. Необязательные (честное «не настроено» в health): `SMTP_*`, `SMS_PROVIDER_*`, `TELEGRAM_BOT_TOKEN`, `YANDEX_*/VK_*/GOOGLE_*`, `YOOKASSA_*` (будущий адаптер, escrow выключен), `EMBEDDING_PROVIDER_API_KEY`, `LLM_PROVIDER_API_KEY`.

## Демо-аккаунты (сид, пароль `Demo1234!`)

| Email | Роль |
|---|---|
| anna@conditera.ru | кондитер (Анна) |
| studio@conditera.ru | кондитер (студия «Сладкий уезд») |
| client@conditera.ru / client2@conditera.ru | покупатели |
| admin@conditera.ru | администратор |
| moderator@conditera.ru | модератор |
| support@conditera.ru | поддержка |
| partner@conditera.ru | партнёр лояльности (API-ключ: `runtime/demo-partner-key.txt`) |

## Порядок проверок после запуска

1. `GET /api/health` → `status: degraded` (app ok, database ok, опциональные зависимости not-configured) — это норма без внешних провайдеров.
2. E2E приёмка: `node scripts/e2e-demo.mjs` → «E2E СЦЕНАРИЙ ПРОЙДЕН ПОЛНОСТЬЮ» (регистрация → заказ → приёмка кондитером → заявление о СБП-переводе → раздельное подтверждение → производство → передача → отзыв; идемпотентность и запрет двойного подтверждения проверяются автоматически).
3. RAG: `node scripts/rag-index.mjs && node scripts/rag-acceptance.mjs` → отчёт по 36 контрольным проверкам.
4. Секреты: `grep -rl "JWT_SECRET\|SMTP_PASS" .next/static/` → пусто.
5. lint/tsc: `npx eslint src/ && npx tsc --noEmit` → 0 ошибок.

## Типовые поломки и диагностика

| Симптом | Причина | Действие |
|---|---|---|
| `db:start` пишет «не удалось запустить» | занят порт 5432 или битый каталог | `npm run db:stop`; лог: `runtime/logs/postgres.log` |
| health `status: fail`, `database: unavailable` | БД не запущена | `npm run db:bootstrap` (идемпотентен) |
| `CSRF_INVALID` в API-запросах | нет CSRF-cookie у новой сессии | клиент вызывает `GET /api/csrf` перед первым mutating-запросом (api-client делает это автоматически) |
| Turbopack падает при сборке (os error 6 на socket-файле) | unix-сокет PG внутри дерева проекта | сокет уже вынесен в `/tmp/conditera-pgsock`; не возвращать в проект |
| 500 в `/catalog` | несоответствие SQL-агрегатов | см. `runtime/logs/next.log` («[api] unhandled: …») |
| Письма восстановления не приходят | SMTP не настроен (честное состояние) | dev: токен в ответе `/api/auth/recover`; прод: заполнить SMTP_* |
| Чат «подключение…» | chat-сервис не поднят | `node services/chat/index.mjs`; доступ — только через gateway `/socket.io` |
| Уведомления не появляются | worker не запущен | `node services/worker/index.mjs` (единственный экземпляр, pid-файл в runtime/logs) |

## Бэкап и восстановление (производственная готовность)

```bash
# бэкап во внешнее хранилище (НЕ на тот же диск)
pg_dump -h 127.0.0.1 -U postgres -d conditera -Fc -f /<внешнее-хранилище>/conditera-$(date +%F).dump
# восстановление на ОТДЕЛЬНОМ PostgreSQL 17 + проверка целостности
pg_restore -h <отдельный-хост> -U postgres -d conditera --clean --if-exists conditera-YYYY-MM-DD.dump
psql -h <отдельный-хост> -U postgres -d conditera -c "select count(*) from public.orders;"
```

Производственная готовность подтверждается только фактическим restore-упражнением на отдельном PostgreSQL 17 (ТЗ §9.10). Локальная копия на том же компьютере внешним бэкапом не считается.

## Контуры БД (миграции 20261222000000–20261227000000)

Приложение НЕ подключается под суперпользователем. Три контура:

| Роль | Кто использует | Полномочия |
|---|---|---|
| `postgres` | только bootstrap (`db-bootstrap.mjs`) | администратор кластера: initdb, расширения, CREATE/ALTER ROLE |
| `conditera_migrator` | `db-migrate.mjs`, `seed.mjs` | владелец всех объектов conditera, DDL на public |
| `conditera_app` | Next.js, chat-сервис, worker (`lib/db.ts`) | CRUD под RLS, NOBYPASSRLS, наследует `service_role` (RLS-политики пропускают) |

- Пароли: `CONDITERA_DB_PASSWORD` (app) и `CONDITERA_MIGRATE_DB_PASSWORD` (migrator) — только из окружения; в dev — trust-аутентификация на 127.0.0.1, в prod (start.sh) роль получает пароль из env.
- RLS включён на всех 65 таблицах public и auth.*; границы пользователя — политики `authenticated` через `auth.uid()`, серверный контур — `service_role`.
- Негативные проверки (`scripts/e2e-security.cjs`): DDL под app запрещён, эскалация роли запрещена, системные колонки auth.users недоступны.

## Docker-стек (Вариант A, docker/)

`docker/compose.yml` поднимает полный стек: postgres:17 + настоящий Supabase GoTrue + PostgREST + Storage-API + Kong (DB-less, declarative `docker/kong/kong.yml` с реальными upstream) + приложение (Dockerfile: standalone + миграции в контуре migrator). Запуск:

```bash
docker compose --env-file .env.docker up -d --wait
curl -s http://localhost:8000/auth/v1/health   # GoTrue через Kong: {"version":"..."}
curl -s http://127.0.0.1:3000/api/health
```

До миграции на GoTrue приложение продолжает использовать собственную auth-схему `auth.*` (bcrypt + ротация refresh-токенов) — она совместима со структурой таблиц GoTrue (users/sessions/refresh_tokens/identities), но НЕ является GoTrue. Перенос учёток — отдельным шагом после запуска стека.

## Автоматизированное восстановление (restore-env.sh)

Один шаг восстанавливает рабочую среду из чистого checkout (проверено после полного отката
среды: сборка PG → pgvector → .env.local → npm ci → кластер → миграции → seed → запуск):

```bash
bash scripts/runtime/restore-env.sh
```

- Идемпотентен: готовые шаги пропускаются; повторный запуск безопасен.
- Сборка PostgreSQL 17.4 из исходников (в `runtime/src/`, результат в `runtime/pg/`) —
  bison/flex из официальных .deb (ftp.gnu.org из песочницы недоступен), contrib точечно
  (pg_trgm/unaccent/btree_gin; pgcrypto линкуется с системной libcrypto: сборка «из коробки»
  оставляет EVP_* неразрешёнными на OpenSSL 3.x → «undefined symbol» при dlopen).
- `.env.local` генерируется на месте (JWT_SECRET свежий) и исключён из Git — секреты в
  репозиторий и snapshot не попадают.
- Миграции применяются, если в схеме нет опорных таблиц (menu_items/orders/wishes), —
  проверка по таблицам, а не по расширению vector: bootstrap создаёт расширения до миграций.
- Логи: /tmp/restore-env.log; приложение: /tmp/conditera-app.log; health: /api/health
  (status «degraded» без SMTP/SMS — честное состояние, не ошибка).

## Эксплуатация: бэкапы, мониторинг, деплой, откат

### Резервное копирование и восстановление (проверено дриллом)
```bash
npm run db:backup                  # pg_dump → gzip → runtime/backups/<ts>.sql.gz (+ git-копия backups/conditera-latest.sql.gz, ротация KEEP=5)
npm run db:restore [файл] --force  # восстановление (без --force отказывается перезаписывать непустую БД)
```
Дрилл 2026-12-28: дамп 255 КБ восстановлен в scratch-БД; расхождений по строкам нет
(orders 46, organizations 23, organization_members 42, order_status_history 102, products 50, auth.users 29).

### Мониторинг
```bash
node scripts/monitor.mjs                    # опрос /api/health каждые 30с + Health Center раз в час
node scripts/monitor.mjs --interval=10 --heavy-every=86400
node scripts/health-run.mjs                 # разовый полный прогон Health Center (24 проверки)
```
Алерты: журнал `runtime/logs/monitor-alerts.log` всегда; Telegram — только при настроенных
`TELEGRAM_BOT_TOKEN` + `TELEGRAM_ADMIN_CHAT_IDS` (честное состояние «не настроено» в противном случае).

### Деплой (self-hosted, только вручную)
`.github/workflows/deploy.yml` — workflow_dispatch с подтверждением `confirm=deploy`:
pre-deploy дамп БД → build → `up -d --wait` → ворота /api/health → при провале автоматический
откат. Деплой требует самохостед-раннер с доступом к docker и `.env.docker`.

### Откат
```bash
bash docker/rollback.sh   # перезапуск app/chat/worker с предыдущим образом; миграции БД автоматически НЕ откатываются
```
Последняя мера при несовместимой миграции — восстановление БД из pre-deploy дампа
(команда напечатается скриптом). Git-операции (push/merge/reset) откатом не являются и регламентом запрещены.

### Staging (изоляция от production)
Тот же compose-стек под отдельным проектом compose и доменом:
```bash
bash scripts/gen-staging-env.sh         # .env.staging: СВОИ 9 секретов (не пересекаются с production), chmod 600
node scripts/gen-storage-keys.mjs .env.staging   # → вставить STORAGE_*_KEY в .env.staging
node scripts/runtime/env-guard.mjs      # изоляция: пустые секреты/пересечения staging↔production запрещены
docker compose --project-name conditera-staging --env-file .env.staging up -d --build
# Полный E2E против staging: BASE — адрес приложения, PG* — контур БД для прямых проверок данных.
# Без PG* DB-проверки сценариев уйдут в локальную dev-БД и сравнение «БД = UI» станет некорректным.
BASE=https://staging.<домен> PGPORT=<порт-staging-БД> npm run test:e2e    # 18 сценариев
```
- Отдельные тома (`db-data`, `storage-data`) создаются per-project — данные production не пересекаются.
- Guard (`scripts/runtime/env-guard.mjs`) падает (exit 1), если хоть один обязательный секрет пуст,
  короче 24 символов, содержит dev-заглушку или СОВПАДАЕТ с соседним контуром. Проверять после
  каждой генерации env-файлов; деплой при падении guard запрещён.
- Направление runtime-скриптов в другой контур — только через переменные окружения
  (process env старше .env.local, см. scripts/runtime/env.mjs): `PGPORT=5433 npm run db:migrate`.
  Скрипты seed/rag-index/unit-tests используют тот же загрузчик; частные парсеры .env.local у них удалены.
