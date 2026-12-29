#!/usr/bin/env bash
# Backup/restore-дрилл на ИЗОЛИРОВАННОМ кластере (порт 5433, /tmp):
#   чистая база -> initdb-скрипт -> migrate -> seed -> маркер -> backup ->
#   gunzip -t -> restore в ВТОРУЮ (пустую) базу того же кластера ->
#   сверка таблиц/связей/журнала миграций -> db-migrate «схема актуальна».
# Dev-кластер (5432) не трогается; git-копия бэкапа защищена CONDITERA_BACKUP_GIT_COPY=0.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PG="$ROOT/runtime/pg/bin"
D=/tmp/br-pg; S=/tmp/br-sock
PORT=5433
DB=conditera_br
DB2=conditera_br_restore

PG_PW="br_$(head -c 12 /dev/urandom | od -An -tx1 | tr -d ' \n')"
MIG_PW="brm_$(head -c 12 /dev/urandom | od -An -tx1 | tr -d ' \n')"

cleanup() { "$PG/pg_ctl" -D "$D" -m fast stop >/dev/null 2>&1 || true; }
trap cleanup EXIT

echo "=== 1. Чистый кластер + роли (initdb-скрипт) ==="
rm -rf "$D" "$S"; mkdir -p "$S"
printf '%s\n' "$PG_PW" > /tmp/br-pw
"$PG/initdb" -D "$D" -U postgres --auth-host=scram-sha-256 --auth-local=trust --pwfile=/tmp/br-pw --encoding=UTF8 >/dev/null 2>&1
"$PG/pg_ctl" -D "$D" -o "-p $PORT -k $S -h 127.0.0.1" -l /tmp/br-pg.log -w start >/dev/null
export PGPASSWORD="$PG_PW"
"$PG/psql" -h 127.0.0.1 -p $PORT -U postgres -d postgres -c "CREATE DATABASE $DB" >/dev/null
(
  export PATH="$PG:$PATH" PGHOST=127.0.0.1 PGPORT=$PORT PGDATABASE=$DB
  export POSTGRES_USER=postgres POSTGRES_DB=$DB PGPASSWORD="$PG_PW"
  export CONDITERA_APP_DB_PASSWORD="a_$PG_PW" CONDITERA_MIGRATOR_DB_PASSWORD="$MIG_PW"
  export GOTRUE_DB_PASSWORD="g_$PG_PW" STORAGE_DB_PASSWORD="s_$PG_PW" AUTHENTICATOR_DB_PASSWORD="au_$PG_PW"
  bash "$ROOT/docker/initdb/01-runtime-roles.sh" >/dev/null 2>&1
)
echo "кластер готов"

echo "=== 2. migrate + seed на чистой базе ==="
(
  export PGHOST=127.0.0.1 PGPORT=$PORT PGDATABASE=$DB PGPASSWORD="$PG_PW" CONDITERA_MIGRATE_DB_PASSWORD="$MIG_PW"
  cd "$ROOT"
  node scripts/runtime/db-migrate.mjs >/dev/null
  SEED_DEMO_USERS=1 node scripts/seed.mjs | tail -1
)

echo "=== 3. Маркер данных: уникальный товар + связь с категорией ==="
"$PG/psql" -h 127.0.0.1 -p $PORT -U postgres -d "$DB" -tAc "
  with cat as (select id from public.categories limit 1)
  insert into public.products (slug, title, description, price_minor, category_id, conditer_id, is_active, moderation_state)
  select 'br-drill-marker', 'BR-дрилл маркер', 'маркер целостности бэкапа', 123400, cat.id,
         (select id from public.profiles limit 1), true, 'approved'
  from cat
  returning id" | { read -r PID && echo "маркер product id=$PID"; }

echo "=== 4. Backup (контур дрилла: git-копия отключена) ==="
(
  export PGHOST=127.0.0.1 PGPORT=$PORT PGDATABASE=$DB PGPASSWORD="$PG_PW"
  export CONDITERA_BACKUP_GIT_COPY=0
  cd "$ROOT" && node scripts/runtime/db-backup.mjs
)
DUMP=$(ls -t "$ROOT/runtime/backups/"conditera-*.sql.gz | head -1)
echo "дамп: $DUMP ($(stat -c%s "$DUMP") байт)"

echo "=== 5. Целостность архива ==="
gunzip -t "$DUMP" && echo "gunzip -t OK"
for tbl in 'CREATE TABLE public.products' 'CREATE TABLE public.orders' 'CREATE TABLE public.categories' 'CREATE TABLE auth.users'; do
  if zgrep -q "$tbl" "$DUMP"; then echo "в дампе есть: $tbl"; else echo "НЕТ в дампе: $tbl"; exit 1; fi
done

echo "=== 6. Restore во вторую пустую базу (guard users>0 не требуется) ==="
"$PG/psql" -h 127.0.0.1 -p $PORT -U postgres -d postgres -c "CREATE DATABASE $DB2" >/dev/null
(
  export PGHOST=127.0.0.1 PGPORT=$PORT PGDATABASE=$DB2 PGPASSWORD="$PG_PW"
  cd "$ROOT" && node scripts/runtime/db-restore.mjs "$DUMP" 2>&1 | grep -E "restore|ownership|готово" | head -5
)

echo "=== 7. Сверка: таблицы, связи, журнал миграций ==="
SRC_C=$("$PG/psql" -h 127.0.0.1 -p $PORT -U postgres -d "$DB" -tAc "select count(*) from public.products")
DST_C=$("$PG/psql" -h 127.0.0.1 -p $PORT -U postgres -d "$DB2" -tAc "select count(*) from public.products")
SRC_U=$("$PG/psql" -h 127.0.0.1 -p $PORT -U postgres -d "$DB" -tAc "select count(*) from auth.users")
DST_U=$("$PG/psql" -h 127.0.0.1 -p $PORT -U postgres -d "$DB2" -tAc "select count(*) from auth.users")
MARK=$("$PG/psql" -h 127.0.0.1 -p $PORT -U postgres -d "$DB2" -tAc "select title || ' -> ' || (select title from public.categories where id = category_id) from public.products where slug='br-drill-marker'")
MIG=$("$PG/psql" -h 127.0.0.1 -p $PORT -U postgres -d "$DB2" -tAc "select count(*) from supabase_migrations.schema_migrations")
OWN=$("$PG/psql" -h 127.0.0.1 -p $PORT -U postgres -d "$DB2" -tAc "select pg_get_userbyid(n.nspowner) from pg_namespace n where n.nspname='supabase_migrations'")
FK=$("$PG/psql" -h 127.0.0.1 -p $PORT -U postgres -d "$DB2" -tAc "
  select count(*) from public.products p join public.categories c on c.id = p.category_id where p.slug='br-drill-marker'")
echo "products: источник=$SRC_C восстановлено=$DST_C"
echo "auth.users: источник=$SRC_U восстановлено=$DST_U"
echo "маркер: $MARK (FK-связь живая: $FK)"
echo "журнал миграций: $MIG; владелец схемы: $OWN"
[ "$SRC_C" = "$DST_C" ] && [ "$SRC_U" = "$DST_U" ] && [ "$FK" = "1" ] || { echo "РАСХОЖДЕНИЕ ДАННЫХ"; exit 1; }

echo "=== 8. db-migrate на восстановленной базе: контур согласован ==="
(
  export PGHOST=127.0.0.1 PGPORT=$PORT PGDATABASE=$DB2 PGPASSWORD="$PG_PW" CONDITERA_MIGRATE_DB_PASSWORD="$MIG_PW"
  cd "$ROOT" && node scripts/runtime/db-migrate.mjs | tail -1
)

echo "BR-DRILL OK"
