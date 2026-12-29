#!/usr/bin/env bash
# Scratch-дрилл: чистый кластер PostgreSQL с ПАРОЛЬНОЙ аутентификацией (имитация Docker-контура).
# Проверяет: docker/initdb/01-runtime-roles.sh на чистой базе, db-migrate (оба контура
# подключения), идемпотентность migrate/seed, seed на чистой базе.
# Не трогает dev-кластер (порт 5432): всё на порту 5433, каталог /tmp, после прогона стоп.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PG="$ROOT/runtime/pg/bin"
SCRATCH_DIR=/tmp/scratch-conditera-pg
SCRATCH_SOCK=/tmp/scratch-conditera-pgsock
PORT=5433
DB=conditera_scratch

# Пароли дрилла — одноразовые, не печатаются и не сохраняются
PG_PW="scratch_$(head -c 12 /dev/urandom | od -An -tx1 | tr -d ' \n')"
MIG_PW="mig_$(head -c 12 /dev/urandom | od -An -tx1 | tr -d ' \n')"

cleanup() {
  "$PG/pg_ctl" -D "$SCRATCH_DIR" -m fast stop >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "=== 1. initdb (scram-sha-256 для host-подключений) ==="
rm -rf "$SCRATCH_DIR" "$SCRATCH_SOCK"; mkdir -p "$SCRATCH_SOCK"
printf '%s\n' "$PG_PW" > /tmp/scratch-pwfile
"$PG/initdb" -D "$SCRATCH_DIR" -U postgres --auth-host=scram-sha-256 --auth-local=trust \
  --pwfile=/tmp/scratch-pwfile --encoding=UTF8 >/tmp/scratch-initdb.log 2>&1
rm -f /tmp/scratch-pwfile
echo "initdb OK"

echo "=== 2. Запуск кластера на порту $PORT ==="
"$PG/pg_ctl" -D "$SCRATCH_DIR" -l /tmp/scratch-pg.log \
  -o "-p $PORT -k $SCRATCH_SOCK -h 127.0.0.1" -w start >/dev/null
export PGPASSWORD="$PG_PW"  # далее все psql идут по TCP со scram
"$PG/psql" -h 127.0.0.1 -p "$PORT" -U postgres -d postgres -c "CREATE DATABASE $DB" >/dev/null
echo "кластер поднят, БД $DB создана"

echo "=== 3. initdb-скрипт ролей (тот же файл, что в docker-entrypoint-initdb.d) ==="
(
  export PATH="$PG:$PATH"
  export PGHOST=127.0.0.1 PGPORT=$PORT PGDATABASE=$DB
  export POSTGRES_USER=postgres POSTGRES_DB=$DB
  export PGPASSWORD="$PG_PW"  # TCP-подключение scram — иначе psql уходит в интерактивный промпт
  export CONDITERA_APP_DB_PASSWORD="app_${PG_PW}"
  export CONDITERA_MIGRATOR_DB_PASSWORD="$MIG_PW"
  export GOTRUE_DB_PASSWORD="gt_${PG_PW}"
  export STORAGE_DB_PASSWORD="st_${PG_PW}"
  export AUTHENTICATOR_DB_PASSWORD="auth_${PG_PW}"
  bash "$ROOT/docker/initdb/01-runtime-roles.sh"
) | sed 's/^\[initdb\]/[initdb-script]/'

echo "=== 4. db-migrate: Docker-контур (CONDITERA_MIGRATE_DB_PASSWORD задан) ==="
(
  export PGHOST=127.0.0.1 PGPORT=$PORT PGDATABASE=$DB PGPASSWORD="$PG_PW"
  export CONDITERA_MIGRATE_DB_PASSWORD="$MIG_PW"
  cd "$ROOT" && node scripts/runtime/db-migrate.mjs | tail -3
)

echo "=== 5. db-migrate повторно: идемпотентность ==="
(
  export PGHOST=127.0.0.1 PGPORT=$PORT PGDATABASE=$DB PGPASSWORD="$PG_PW"
  export CONDITERA_MIGRATE_DB_PASSWORD="$MIG_PW"
  cd "$ROOT" && node scripts/runtime/db-migrate.mjs | tail -1
)

echo "=== 6. Миграции применены под conditera_migrator? ==="
export PGPASSWORD="$PG_PW"  # для прямых psql-проверок вне под-шеллов
"$PG/psql" -h 127.0.0.1 -p "$PORT" -U postgres -d "$DB" -tAc \
  "select (select count(*) from supabase_migrations.schema_migrations) || ' миграций; владелец журнала: ' || pg_get_userbyid(n.nspowner) from pg_namespace n where n.nspname='supabase_migrations'"

echo "=== 7. seed на чистой базе (Docker-контур) ==="
(
  export PGHOST=127.0.0.1 PGPORT=$PORT PGDATABASE=$DB PGPASSWORD="$PG_PW"
  export CONDITERA_MIGRATE_DB_PASSWORD="$MIG_PW"
  export SEED_DEMO_USERS=1
  cd "$ROOT" && node scripts/seed.mjs | tail -2
)

echo "=== 8. seed повторно: идемпотентность (счётчики не удваиваются) ==="
C1=$("$PG/psql" -h 127.0.0.1 -p "$PORT" -U postgres -d "$DB" -tAc "select count(*) from public.products")
(
  export PGHOST=127.0.0.1 PGPORT=$PORT PGDATABASE=$DB PGPASSWORD="$PG_PW"
  export CONDITERA_MIGRATE_DB_PASSWORD="$MIG_PW"
  export SEED_DEMO_USERS=1
  cd "$ROOT" && node scripts/seed.mjs >/dev/null
)
C2=$("$PG/psql" -h 127.0.0.1 -p "$PORT" -U postgres -d "$DB" -tAc "select count(*) from public.products")
if [ "$C1" = "$C2" ]; then echo "идемпотентно: products=$C1 до и после повторного сида"; else echo "НЕИДЕМПОТЕНТНО: $C1 -> $C2"; exit 1; fi

echo "=== 9. RLS-контур приложения ==="
"$PG/psql" -h 127.0.0.1 -p "$PORT" -U postgres -d "$DB" -tAc \
  "select 'conditera_app наследует service_role: ' || pg_has_role('conditera_app','service_role','member')"

echo "SCRATCH-DRILL OK"
