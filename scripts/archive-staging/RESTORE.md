# Conditera — архив исходников проекта

- Дата сборки архива: 2026-12-30
- Снимок: коммит `a868327` (ветка `main`), рабочее дерево чистое, remote не настроен (репозиторий никуда не публиковался)
- Архив собран из каталога проекта без git-каталога — см. «Что исключено»

## Состав

Полный исходный код маркетплейса авторских десертов «Уездный кондитер» (CONDITERA):

| Каталог | Содержимое |
| --- | --- |
| `src/` | Приложение Next.js 16 (App Router, React 19, Tailwind 4): страницы, API-маршруты, компоненты, библиотеки (auth/JWT, RBAC, RAG/AI, health-центр) |
| `supabase/migrations/` | SQL-миграции схемы PostgreSQL (RLS, RBAC, каталог, заказы, финансы, экосистема, health) |
| `scripts/` | Runtime-скрипты среды (`provision`, `db-bootstrap/migrate/seed/backup/restore`, `services-start`), dev-инструменты (`ui-check`, дриллы, аудит ПДн и обезличивание дампа) |
| `services/` | chat (socket.io, порт 3030) и outbox-worker |
| `mini-services/`, `docker/`, `deploy/`, `docs/`, `tests/`, `public/` | telegram-poller, Docker-контур и деплой на Windows, документация (RUNBOOK, DATABASE, ROLES), playwright-тесты и снимки, изображения и SVG товаров |
| `backups/preview-seed.sql.gz` | ОБЕЗЛИЧЕННОЕ семя БД для preview — единственный дамп в репозитории, персональных данных не содержит |

## Что исключено и почему

| Исключено | Причина |
| --- | --- |
| `.git` (история репозитория) | В истории до коммита `0af5be1` хранились дампы рабочей БД с персональными данными (ПДн). Распространять их в скачиваемом архиве нельзя, поэтому архив содержит только снимок файлов без истории. Историю можно передать отдельно владельцем репозитория после решения вопроса о её очистке |
| `node_modules/`, `.next/` | Генерируются: `npm ci` и `npm run build` |
| `runtime/pg`, `runtime/pgdata`, `runtime/logs`, `runtime/socks`, `runtime/pgvector-src` и пр. | Создаются при первом запуске `provision.mjs` (бинарии PostgreSQL 17 + pgvector, кластер БД, логи) |
| `.env.local`, `.env.docker`, `.env.production`, `.env.staging` | Секреты окружений; в репозитории только шаблоны `*.example` без значений |
| `*.log`, `test-results/`, `playwright-report/`, `*.tsbuildinfo`, `.zcode-site/` | Локальные артефакты сборки и тестов |

В момент сборки перечисленные каталоги отсутствовали или были пусты (свежая среда), поэтому архив == снимок отслеживаемого Git-содержимого (459 файлов) + настоящая инструкция.

## Как развернуть локальную dev-среду (Linux/macOS)

1. Требования: Node.js 20+, bash, curl, gzip, доступ в интернет (provision скачивает сборку PostgreSQL 17 + pgvector в `runtime/pg`). Целевая Windows-машина использует Docker-контур (`docker/compose.yml`, `deploy/windows/`).
2. Распаковать архив и перейти в каталог `conditera/`.
3. Установить зависимости: `npm ci`
4. Создать `.env.local`:
   - `cp .env.example .env.local`
   - задать `JWT_SECRET` (`openssl rand -hex 32`);
   - для локальной песочницы добавить: `CONDITERA_ALLOW_DEV_SECRET=1`, `CONDITERA_DEV_TOOLS=1`, `CONDITERA_RATE_LIMIT_MULTIPLIER=20`, `APP_URL=http://127.0.0.1:3000`;
   - переменные `PG*` можно не задавать: по умолчанию `127.0.0.1:5432`, суперюзер `postgres`, БД `conditera` (trust-аутентификация локального контура, пароль не требуется).
5. Установить PostgreSQL: `node scripts/runtime/provision.mjs`
6. Собрать приложение: `npm run build`
7. Запустить все сервисы: `node scripts/runtime/services-start.mjs` — поднимет БД (bootstrap), на пустой базе автоматически восстановит обезличенное семя `backups/preview-seed.sql.gz` (fallback-цепочка `db-restore`; недостающие миграции применит `db:migrate`), затем запустит app (:3000), chat (:3030) и worker. Скрипт идемпотентен.
8. Проверка: `curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/api/health` (ожидается 200); главная страница `http://127.0.0.1:3000`. Опционально: `npm run test:health`, `node scripts/dev/ui-check.cjs` (предварительно `npx playwright install chromium`).
9. Тестовые учётные записи семени (обезличенные демо-данные): клиент `client2@conditera.ru`, кондитер `studio@conditera.ru`, пароль `Demo1234!`.

## Политика резервных копий (важно)

Рабочие дампы БД могут содержать ПДн и в Git не хранятся: живой дамп создаётся
`npm run db:backup` в `runtime/backups/` (вне git-отслеживания) и остаётся только на
диске среды. Единственный дамп в репозитории — обезличенное семя
`backups/preview-seed.sql.gz` (пересоздаётся `scripts/dev/anonymize-preview-dump.mjs`).
Git-история в архив не включена — см. таблицу выше.
