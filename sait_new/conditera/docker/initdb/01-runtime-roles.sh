#!/bin/bash
# initdb-контур docker-стека Conditera (docker/compose.yml): роли контуров и права,
# которые в dev-песочнице создаёт scripts/runtime/db-bootstrap.mjs от администратора кластера.
# Без этого чистое развёртывание падало: app-контейнер мигрировал под conditera_migrator,
# у которого не было CREATE ON DATABASE (журнал supabase_migrations не создавался),
# а GoTrue/Storage не имели своих ролей БД. Запускается entrypoint postgres один раз
# при инициализации кластера; идемпотентность — через DO/IF NOT EXISTS.
set -e

: "${CONDITERA_APP_DB_PASSWORD:?CONDITERA_APP_DB_PASSWORD обязателен в db-контейнере}"
: "${CONDITERA_MIGRATOR_DB_PASSWORD:?CONDITERA_MIGRATOR_DB_PASSWORD обязателен в db-контейнере}"
: "${GOTRUE_DB_PASSWORD:?GOTRUE_DB_PASSWORD обязателен в db-контейнере}"
: "${STORAGE_DB_PASSWORD:?STORAGE_DB_PASSWORD обязателен в db-контейнере}"
: "${AUTHENTICATOR_DB_PASSWORD:?AUTHENTICATOR_DB_PASSWORD обязателен в db-контейнере}"

psql_admin() { psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" "$@"; }

# 1. Роли Supabase-контура. authenticator — LOGIN (PostgREST подключается под ним
# и выполняет SET ROLE anon/authenticated по JWT), остальные NOLOGIN
psql_admin -tAc "SELECT 1 FROM pg_roles WHERE rolname='authenticator'" | grep -q 1 || \
  psql_admin -c "CREATE ROLE authenticator LOGIN PASSWORD '$AUTHENTICATOR_DB_PASSWORD'"
for r in anon authenticated service_role; do
  psql_admin -tAc "SELECT 1 FROM pg_roles WHERE rolname='$r'" | grep -q 1 || \
    psql_admin -c "CREATE ROLE $r NOLOGIN"
done

# 2. Роли контуров приложения (пароли только из окружения, не в git)
psql_admin -tAc "SELECT 1 FROM pg_roles WHERE rolname='conditera_app'" | grep -q 1 || \
  psql_admin -c "CREATE ROLE conditera_app LOGIN INHERIT PASSWORD '$CONDITERA_APP_DB_PASSWORD'"
psql_admin -tAc "SELECT 1 FROM pg_roles WHERE rolname='conditera_migrator'" | grep -q 1 || \
  psql_admin -c "CREATE ROLE conditera_migrator LOGIN PASSWORD '$CONDITERA_MIGRATOR_DB_PASSWORD'"

# 3. Служебные роли Supabase runtime (GoTrue/Storage), их схемы — миграции приложения
psql_admin -tAc "SELECT 1 FROM pg_roles WHERE rolname='supabase_auth_admin'" | grep -q 1 || \
  psql_admin -c "CREATE ROLE supabase_auth_admin LOGIN PASSWORD '$GOTRUE_DB_PASSWORD'"
psql_admin -tAc "SELECT 1 FROM pg_roles WHERE rolname='supabase_storage_admin'" | grep -q 1 || \
  psql_admin -c "CREATE ROLE supabase_storage_admin LOGIN PASSWORD '$STORAGE_DB_PASSWORD'"

# 4. Права контуров (зеркало db-bootstrap.mjs)
psql_admin -c "GRANT anon, authenticated, service_role TO authenticator"
psql_admin -c "GRANT service_role TO conditera_app WITH INHERIT TRUE"
psql_admin -c "GRANT CREATE ON DATABASE $POSTGRES_DB TO conditera_migrator"
psql_admin -c "GRANT USAGE, CREATE ON SCHEMA public TO conditera_migrator"
psql_admin -c "GRANT USAGE ON SCHEMA public TO conditera_app"
# Расширения: CREATE EXTENSION — привилегия суперпользователя (vector не trusted),
# мигратор их создать не может — создаём здесь, миграции используют if not exists
for ext in pgcrypto pg_trgm unaccent btree_gin vector; do
  psql_admin -c "CREATE EXTENSION IF NOT EXISTS $ext"
done
# Журнал миграций создаётся сразу под владельцем-мигратором: первый прогон db-migrate
# под conditera_migrator не требует CREATE ON DATABASE до применения миграции контуров
psql_admin -c "CREATE SCHEMA IF NOT EXISTS supabase_migrations AUTHORIZATION conditera_migrator"

echo "[initdb] роли контуров и права готовы ($(date -u +%FT%TZ))"
