#!/bin/sh
# Conditera initdb (этап 2): роли и контуры доступа (зеркало scripts/runtime/db-bootstrap.mjs).
# Пароли ролей — только из окружения (.env.docker), в репозиторий не попадают.
# supabase_*_admin и authenticator подключаются с POSTGRES_PASSWORD (см. compose),
# conditera_app / conditera_migrator — с собственными секретами из .env.docker.
set -e

DB="${POSTGRES_DB:-conditera}"

run_sql() { psql -v ON_ERROR_STOP=1 -U postgres -d "$DB" -c "$1"; }

ensure_role() {
  # $1 имя, $2 -l (LOGIN) или -n (NOLOGIN), $3 пароль (может быть пустым)
  # Пароль передаётся через psql-переменную :'pwd' — спецсимволы безопасны.
  name="$1"; login="$2"; pass="$3"
  run_sql "DO \$\$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='${name}') THEN
      CREATE ROLE ${name} ${login};
    END IF;
  END \$\$;"
  if [ -n "$pass" ]; then
    psql -v ON_ERROR_STOP=1 -U postgres -d "$DB" -v pwd="$pass" \
      -c "DO \$\$ BEGIN EXECUTE format('ALTER ROLE %I PASSWORD %L', '${name}', :'pwd'); END \$\$;"
  fi
}

echo "[initdb] роли Supabase-совместимого контура"
ensure_role anon        -n ""
ensure_role authenticated -n ""
ensure_role service_role  -n ""
ensure_role authenticator -l "${POSTGRES_PASSWORD}"

echo "[initdb] сервисные роли Supabase (GoTrue, Storage)"
ensure_role supabase_auth_admin    -l "${POSTGRES_PASSWORD}"
ensure_role supabase_storage_admin -l "${POSTGRES_PASSWORD}"

echo "[initdb] роли контуров приложения (app / migrator)"
ensure_role conditera_app      -l "${CONDITERA_APP_DB_PASSWORD}"
ensure_role conditera_migrator -l "${CONDITERA_MIGRATOR_DB_PASSWORD}"

echo "[initdb] grants контуров"
run_sql "GRANT anon, authenticated, service_role TO authenticator;"
run_sql "GRANT service_role TO conditera_app WITH INHERIT TRUE;"
run_sql "ALTER ROLE conditera_app INHERIT;"
run_sql "GRANT CREATE ON DATABASE ${DB} TO conditera_migrator;"
run_sql "GRANT CREATE ON DATABASE ${DB} TO supabase_auth_admin;"
run_sql "GRANT CREATE ON DATABASE ${DB} TO supabase_storage_admin;"
run_sql "GRANT USAGE ON SCHEMA public TO conditera_app;"
run_sql "GRANT USAGE, CREATE ON SCHEMA public TO conditera_migrator;"

echo "[initdb] роли и контуры готовы"
