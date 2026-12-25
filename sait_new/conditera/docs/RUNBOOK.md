# RUNBOOK — развёртывание Conditera с нуля

Время на чистой машине: ≤ 30 минут. Знания вне документа не требуются.

## Вариант A — машина с Docker (целевая, Windows-хост владельца)

```bash
# 1. Зависимости: Docker Desktop + git + Node.js 20.9+
git clone <repo> conditera && cd conditera
cp .env.example .env.local        # заполнить JWT_SECRET (openssl rand -hex 32) и секреты провайдеров
# 2. Поднять стек (app + chat + worker + supabase-gateway + caddy)
docker compose up -d --build
# 3. Миграции и сиды (изнутри контейнера app или с хоста при локальной БД)
npm install && npm run db:migrate && npm run db:seed
# 4. Проверка health
curl http://localhost/api/health   # status: ok | degraded (без настроенных SMTP/SMS)
```

Caddy терминирует TLS и публикует только 80/443; PostgreSQL, gateway и chat наружу не выходят.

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
