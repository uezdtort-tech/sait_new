#!/bin/sh
# Conditera initdb (этап 1): расширения в целевой БД.
# Образ pgvector/pgvector:pg17 содержит PostgreSQL 17 + расширение vector (pgvector 0.8).
# Выполняется ОДИН раз при первичной инициализации пустого тома db-data.
set -e

DB="${POSTGRES_DB:-conditera}"

echo "[initdb] расширения в ${DB}: vector, pgcrypto, pg_trgm, unaccent, btree_gin"
for ext in vector pgcrypto pg_trgm unaccent btree_gin; do
  psql -v ON_ERROR_STOP=1 -U postgres -d "$DB" -c "CREATE EXTENSION IF NOT EXISTS ${ext};"
done
echo "[initdb] расширения готовы"
