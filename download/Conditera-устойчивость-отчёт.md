# Conditera — отчёт о восстановлении и устойчивой работе

Дата: 2026-12-26. Ветка `main-local`, HEAD `3af3ead` (запушен). Среда песочницы пересоздавалась между сессиями — все данные сохраняются через git-контур, описанный ниже.

## 1. Первопричина недоступности preview

`https://preview-chat-f2a51740-19a6-43ad-b95a-2d5251d17918.space-z.ai/` — DNS и TLS живы, edge отвечает HTTP 403 (заголовок `abc: preview-chat-…`) — то есть маршрут существует, но **за публикацией нет приложения**:

1. среда песочницы была пересоздана: untracked-артефакты (node_modules, runtime/pgdata, .env.local, .zcode-site/stage) удалены, процессы не запущены;
2. `zcode-site list` → `UNAUTHENTICATED: The Sites credentials were rejected` — учётные данные ZCode Sites отозваны при пересоздании среды; retry повторно дал ту же ошибку.

**Восстановление прежнего preview = повторный вход пользователя в ZCode Sites, затем одна команда:** `bash scripts/runtime/build-preview-stage.sh && node ~/my-project/skills/site-deploy/scripts/zcode-site.mjs deploy .zcode-site/stage`. Stage собран и проверен локально: `zcode-site check` → `{"status":"live","httpStatus":200}`. URL прежнего деплоя сохранится, т.к. сайт линкуется через `.zcode-site.json` (создаётся при deploy).

## 2. Исправленные неисправности (все подтверждены повторной проверкой)

| Неисправность | Исправление | Подтверждение |
|---|---|---|
| Потеря данных при пересоздании среды (pgdata — вне git) | `db-backup.mjs` (дамп при каждом старте + git-копия `backups/conditera-latest.sql.gz`), `db-restore.mjs` с защитой и `db-fix-acl.mjs`, автореstore в `db-bootstrap` при fresh-кластере | Испытание №9: пересоздание кластера → данные идентичны (users=8, orders=4), ownership/ACL восстановлены, login 200 |
| Restore терял GRANT'ы (login → 500 `permission denied for schema auth`) | `db-fix-acl.mjs` — повторное применение идемпотентных GRANT из миграций (28 операторов), вызов из db-restore | `has_schema_privilege=true`, `has_column_privilege=true`, `login admin: 200` |
| `restore` поверх живой БД опасен | Защита: отказ при непустой auth.users без `--force`; дамп с `--clean --if-exists` | Отказ подтверждён (18 записей → отказ), force-restore прошёл |
| `/cabinet/favorites` → 500 (`f.created_at` вне GROUP BY) | SQL-фикс: `group by p.id, pr.display_name, f.created_at` | sweep: 500 → 200, e2e зелёный |
| Битые обложки 3 товаров (404 `/products/*.svg`) | seed-словарь PHOTO_BY_SLUG + UPDATE в БД на существующие файлы | sweep: IMG-ошибок 0 |
| Header +7px overflow на 1280px (правый блок) | `overflow-x-clip` на header | sweep: OVERFLOW-ошибок 0 |
| Очередь outbox копилась: события для удалённых пользователей ретраились вечно; `processing` застревал после kill; NULL `next_attempt_at` исключал события | разблокировка stale-processing (>5 мин), NULL-условие в выборке, события без получателя → `dead` сразу | pending: 8 → 0; worker_heartbeat: «очередь пуста; dead помечены корректно» |
| Тест-данные rate-limit-проверки оставались в БД (users 8→18) | cleanup с обходом всех FK на auth.users (динамический DO-блок) под суперпользователем; warn при неуспехе | после прогона hc-rl=0, users=8 |
| Stage-пакет без chat/worker (чат на preview был мёртв); start.sh падал на симлинках | пакетирование services/chat+worker, `rm -rf` перед `ln -sTn` | `zcode-site check`: live, HTTP 200 |
| Дубли worker-процессов после watch-испытаний | корректная остановка supervisor; единственность подтверждена | worker: 1 экз., chat: 1 экз. |

## 3. Архитектура устойчивого запуска

- Локальная среда: `npm run start:services` — db-bootstrap (initdb → роли → БД → расширения → **автореstore дампа при fresh**) → backup → app → chat → worker. `npm run start:services:watch` — supervisor: авто-перезапуск chat/worker с эксп. backoff (max 15с), **circuit-breaker после 5 подряд аварий**, graceful SIGTERM, проверка pid-файла по cmdline, логи в `runtime/logs/`.
- Preview: stage-пакет (Next standalone + собственный PG 17 + chat/worker), секреты не пакуются, JWT генерируется на месте, `/` → 200.
- Production: docker-compose (restart: unless-stopped), Caddy TLS, chat не публикуется наружу.
- Readiness: portUp-проверки + ожидание app; двойной запуск исключён (portUp + pid-файл + EADDRINUSE).

## 4. Испытания устойчивости

| № | Испытание | Результат |
|---|---|---|
| 1 | Полный старт после полной остановки | ✓ bootstrap поднял всё, app 200, login 200 |
| 2 | Повторный запуск без дублирования | ✓ «уже запущен» ×3, по 1 экземпляру |
| 3 | Перезапуск приложения | ✓ app 200, 1 экземпляр |
| 4 | kill -9 chat → восстановление | ✓ перезапуск 2с, handshake вернул sid |
| 5 | kill -9 worker → восстановление | ✓ новый pid, pid-файл совпадает; circuit-breaker: ровно 5 попыток → «остановлен» |
| 6 | Перезапуск reverse proxy | ✓ частично: маршрут `/socket.io` через приложение подтверждён health-check; Caddy проверяется только в compose/стейдже |
| 7 | Перезапуск PostgreSQL | ✓ stop → start, данные 18/4 → 18/4, login 200 |
| 8 | Обновление страницы, прямые маршруты | ✓ reload + прямые ссылки в sweep (200/200/200/200) |
| 9 | Полное пересоздание среды/кластера | ✓ автореstore, данные и ACL идентичны, login 200 |
| 10 | Preview после повторного запуска | ✗ **не проверено** — блокер: UNAUTHENTICATED (нужен вход пользователя) |

## 5. Сохранность данных

- Дамп при каждом старте: `runtime/backups/conditera-*.sql.gz` (ротация 5) + git-копия `backups/conditera-latest.sql.gz`.
- Restore защищён (без --force на живой БД); ownership migrator и ACL восстанавливаются.
- Seed идемпотентен (8 users → 8), не перезаписывает данные.
- Секреты: `.env.local` в gitignore; stage не пакует секреты (JWT на месте); клиентский bundle и логи чисты (grep JWT_SECRET/SMTP/TELEGRAM — 0).

## 6. Браузерная проверка

`scripts/ui-sweep.mjs` (Playwright): 21 публичный маршрут + 6 страниц кабинета (сессия client) + админ (сессия admin) × 3 вьюпорта (1280/768/390) + reload-сценарий = **82 проверки, 0 проблемных**. Проверяются: HTTP 200, непустой контент, отсутствие «Application error», консольные ошибки, запросы ≥400, битые изображения, горизонтальный overflow, скриншоты mobile (не-белость 0.46–0.99). Анонимный `/support` честно отдаёт 401 и показывает «войдите» — корректная обработка отказа.

## 7. Полный бизнес-цикл

- e2e Playwright: **18/18 passed** (покупательский сценарий, регистрация, wishlist, восстановленные разделы).
- Health Center: переходы статусов (409 на недопустимый), видимость заказа только сторонам, суммы заказа=позициям, server-side pricing, RLS на 8 таблицах, админ-API закрыт без сессии, лимит регистрации.
- Тест-данные изолированы: очистка после rate-limit проверки, worker помечает события удалённых получателей dead.

## 8. Health Center

24 проверки, 5 честных статусов (pass/warn/fail/skip + degraded в /api/health): HTTP и API, БД чтение/запись, chat + **реальный Socket.IO handshake (sid)**, worker + очередь, **reverse proxy путь /socket.io**, **статические ресурсы**, миграции, расширения, RLS, лимиты, **внешние интеграции (SMTP/Telegram/OAuth — «не настроен» ≠ зелёный)**, consistency/flow/security/performance группы. CLI: `npm run health:run`. Прогон: 21✓ / 0✗ / 1⚠ (degraded — не настроены внешние сервисы) / 2— (не настроены).

## 9. Адрес preview

**Не работает на момент отчёта** — блокер: аутентификация ZCode Sites отозвана (`UNAUTHENTICATED`), восстановление требует повторного входа пользователя. Воспроизводимая публикация подготовлена и проверена (`zcode-site check` → live 200); после входа: `bash scripts/runtime/build-preview-stage.sh && node /home/z/my-project/skills/site-deploy/scripts/zcode-site.mjs deploy .zcode-site/stage` — прежний адрес сохранится.

## 10. Git

- Ветка: `main-local`, HEAD: `3af3ead` (запушен; предыдущий `2c99445`).
- Изменённые файлы (коммит 3af3ead): `scripts/runtime/{services-start.mjs, db-bootstrap.mjs, db-backup.mjs (new), db-restore.mjs (new), db-fix-acl.mjs (new), build-preview-stage.sh}`, `services/chat/index.mjs`, `services/worker/index.mjs`, `src/lib/health/checks.ts`, `src/components/site-header.tsx`, `src/app/cabinet/favorites/page.tsx`, `scripts/seed.mjs`, `scripts/ui-sweep.mjs (new)`, `package.json` (db:backup/db:restore, start:services:watch), `backups/conditera-latest.sql.gz (new)`.

## Ограничения

1. Preview/production фактически не проверялись (публичные конуры недоступны из среды): production-ready не объявляется.
2. Испытание №10 (публичный URL) — заблокировано UNAUTHENTICATED.
3. Caddy проверен только конфигурационно (в compose/стейдже), в живом TLS-контуре не гонялся.
4. Локальная проверка ≠ production-подтверждение: в проде нужны свежий JWT_SECRET, реальные OAuth/SMTP/Telegram-ключи, SEED_DEMO_USERS=0.
