# RUNBOOK — развёртывание Conditera с нуля

Время на чистой машине: ≤ 30 минут. Знания вне документа не требуются.

## Вариант A — машина с Docker (целевая, Windows 11 Pro)

Единственный compose-файл целевого стека — `docker/compose.yml` (корневой docker-compose.yml удалён:
он был дублирующим источником истины и ссылался на несуществующий `infra/supabase/kong.yml`).
Состав: db (pgvector/pgvector:pg17) → GoTrue/PostgREST/Storage → Kong → migrate (однократно) → app/chat/worker → Caddy 80/443.
Realtime НЕ включён: приложение не использует Supabase Realtime (чат — socket.io через Caddy).

Развёртывание на Windows — исполняемые PowerShell-сценарии `deploy\windows\`:

| Сценарий | Назначение |
|---|---|
| `deploy.ps1` | Первый запуск: проверка Docker, генерация `.env.docker` с секретами, сборка, up, health-гейты; `-Seed` — идемпотентный сид |
| `restart.ps1` | Обычный перезапуск без пересборки (`-Recreate` — пересоздание контейнеров) |
| `status.ps1` | Контейнеры, health, версия PG, число миграций, очередь outbox, тома |
| `update.ps1` | Pre-deploy бэкап → метки `:previous` → сборка → up+миграции → health-гейт → автооткат образа при провале |
| `backup.ps1` | pg_dump -Fc внутри контейнера, проверка pg_restore --list, копирование на хост, ротация `-Keep 14` |
| `restore.ps1` | Безопасное восстановление: в отдельную БД → проверки → подмена; старая база сохраняется как `conditera_pre_restore_*` |
| `rollback.ps1` | Откат к образам `:previous` (миграции БД forward-only; данные — только через restore.ps1) |

```powershell
# 1. Зависимости: Docker Desktop (Running) — Node.js на хосте не требуется
git clone <repo> conditera && cd conditera
# 2. Первоначальный запуск (генерирует .env.docker с секретами):
powershell -ExecutionPolicy Bypass -File .\deploy\windows\deploy.ps1 -Seed
# 3. Проверка состояния:
powershell -File .\deploy\windows\status.ps1
```

Секреты живут только в `.env.docker` (не коммитится). Внешние провайдеры (SMTP/OAuth/Telegram/SMS)
с пустыми значениями честно помечены not-configured — приложение это отражает в /api/health.
initdb-контур: `docker/initdb/01-extensions.sh` (vector, pgcrypto, pg_trgm, unaccent, btree_gin) и
`docker/initdb/02-roles.sh` (роли Supabase-контура + conditera_app/conditera_migrator с паролями из окружения).
Caddy терминирует TLS и публикует только 80/443 (`SITE_ADDRESS` в .env.docker); db/kong/app — только на 127.0.0.1 хоста.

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

`docker/compose.yml` поднимает полный стек: pgvector/pgvector:pg17 (PostgreSQL 17 + pgvector для RAG) +
Supabase GoTrue + PostgREST + Storage-API + Kong (DB-less, declarative `docker/kong/kong.yml` с реальными upstream) +
приложение (standalone + миграции в контуре migrator), chat (:3030 через Caddy), worker, telegram-poller (профиль `telegram`, стартует только при TELEGRAM_BOT_TOKEN).

Ручной запуск без PowerShell:

```bash
docker compose --env-file .env.docker -f docker/compose.yml up -d --wait
curl -s http://127.0.0.1:8000/auth/v1/health   # GoTrue через Kong: {"name":"GoTrue","version":"..."}
curl -s http://127.0.0.1:3000/api/health        # status: ok | degraded (без настроенных SMTP/SMS)
```

Health-контейнеров адаптированы под содержимое образов: GoTrue/Storage (alpine — busybox wget, код ответа),
kong (штатный `kong health`), app (fetch Node 22 — в bookworm-slim нет wget), postgrest — без внутреннего
healthcheck (в образе нет HTTP-клиента), маршрутизация Kong проверяется хост-пробой в status.ps1.

До миграции на GoTrue приложение продолжает использовать собственную auth-схему `auth.*` (bcrypt + ротация refresh-токенов) — она совместима со структурой таблиц GoTrue (users/sessions/refresh_tokens/identities), но НЕ является GoTrue. Перенос учёток — отдельным шагом после запуска стека.
