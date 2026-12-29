#!/usr/bin/env python3
# Обновление docs/RUNBOOK.md: Вариант A под консолидированный compose + PowerShell-пакет.
p = '/home/z/my-project/conditera/docs/RUNBOOK.md'
s = open(p, encoding='utf-8').read()

old_a = """## Вариант A — машина с Docker (целевая, Windows-хост владельца)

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

Caddy терминирует TLS и публикует только 80/443; PostgreSQL, gateway и chat наружу не выходят."""

new_a = """## Вариант A — машина с Docker (целевая, Windows 11 Pro)

Единственный compose-файл целевого стека — `docker/compose.yml` (корневой docker-compose.yml удалён:
он был дублирующим источником истины и ссылался на несуществующий `infra/supabase/kong.yml`).
Состав: db (pgvector/pgvector:pg17) → GoTrue/PostgREST/Storage → Kong → migrate (однократно) → app/chat/worker → Caddy 80/443.
Realtime НЕ включён: приложение не использует Supabase Realtime (чат — socket.io через Caddy).

Развёртывание на Windows — исполняемые PowerShell-сценарии `deploy\\windows\\`:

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
powershell -ExecutionPolicy Bypass -File .\\deploy\\windows\\deploy.ps1 -Seed
# 3. Проверка состояния:
powershell -File .\\deploy\\windows\\status.ps1
```

Секреты живут только в `.env.docker` (не коммитится). Внешние провайдеры (SMTP/OAuth/Telegram/SMS)
с пустыми значениями честно помечены not-configured — приложение это отражает в /api/health.
initdb-контур: `docker/initdb/01-extensions.sh` (vector, pgcrypto, pg_trgm, unaccent, btree_gin) и
`docker/initdb/02-roles.sh` (роли Supabase-контура + conditera_app/conditera_migrator с паролями из окружения).
Caddy терминирует TLS и публикует только 80/443 (`SITE_ADDRESS` в .env.docker); db/kong/app — только на 127.0.0.1 хоста."""

assert old_a in s, "Variant A block not found"
s = s.replace(old_a, new_a)

old_docker = """## Docker-стек (Вариант A, docker/)

`docker/compose.yml` поднимает полный стек: postgres:17 + настоящий Supabase GoTrue + PostgREST + Storage-API + Kong (DB-less, declarative `docker/kong/kong.yml` с реальными upstream) + приложение (Dockerfile: standalone + миграции в контуре migrator). Запуск:

```bash
docker compose --env-file .env.docker up -d --wait
curl -s http://localhost:8000/auth/v1/health   # GoTrue через Kong: {"version":"..."}
curl -s http://127.0.0.1:3000/api/health
```"""

new_docker = """## Docker-стек (Вариант A, docker/)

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
healthcheck (в образе нет HTTP-клиента), маршрутизация Kong проверяется хост-пробой в status.ps1."""

assert old_docker in s, "Docker stack block not found"
s = s.replace(old_docker, new_docker)
open(p, 'w', encoding='utf-8').write(s)
print("RUNBOOK updated OK")
