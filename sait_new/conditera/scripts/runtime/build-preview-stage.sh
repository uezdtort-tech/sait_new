#!/usr/bin/env bash
# Сборка preview-стейджа Conditera для ZCode Sites (Блок 3: preview = конкретный commit).
# Стейдж = standalone-сборка Next + runtime PostgreSQL 17 (собранные linux x86-64 бинари)
# + миграции + seed. Секреты НЕ пакуются: JWT_SECRET генерируется в start.sh на месте.
set -euo pipefail

COND="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"     # .../conditera
STAGE="$COND/.zcode-site/stage"
PG="$COND/runtime/pg"

rm -rf "$STAGE"
mkdir -p "$STAGE"

# 1. Standalone Next-сервер (содержит узкий node_modules для linux)
cp -r "$COND/.next/standalone/." "$STAGE/"
# 2. Статика и публичные файлы
cp -r "$COND/.next/static" "$STAGE/.next/static"
cp -r "$COND/public" "$STAGE/public"
# 3. Runtime PostgreSQL (bin+lib+share; include — только для сборки расширений, в рантайме не нужен)
mkdir -p "$STAGE/runtime/pg"
cp -r "$PG/bin" "$PG/lib" "$PG/share" "$STAGE/runtime/pg/"
# 4. Контур БД: bootstrap/migrate + seed + индексация RAG + миграции
mkdir -p "$STAGE/scripts/runtime" "$STAGE/supabase"
cp "$COND/scripts/runtime/db-bootstrap.mjs" "$COND/scripts/runtime/db-migrate.mjs" "$COND/scripts/runtime/env.mjs" "$STAGE/scripts/runtime/"
cp "$COND/scripts/seed.mjs" "$COND/scripts/rag-index.mjs" "$STAGE/scripts/"
cp -r "$COND/supabase/migrations" "$STAGE/supabase/migrations"
# 5. start.sh (точка входа облака)
cat > "$STAGE/start.sh" << 'EOF'
#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"
# DATA_DIR задаётся облаком (/data); локально (check/тест) — fallback в стейдж
DATA_DIR="${DATA_DIR:-/data}"
if ! mkdir -p "$DATA_DIR/pgdata" "$DATA_DIR/logs" 2>/dev/null; then
  DATA_DIR="$PWD/.data"
  mkdir -p "$DATA_DIR/pgdata" "$DATA_DIR/logs"
fi
# Конфигурация БД (без секретов в пакете; JWT_SECRET генерируется на месте при первом старте)
export PGHOST=127.0.0.1 PGPORT=5432 PGDATABASE=conditera PGSUPERUSER=postgres
export JWT_SECRET="${JWT_SECRET:-$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')}"
export CONDITERA_ALLOW_DEV_SECRET=1 NODE_ENV=production
# HOSTNAME перезаписывается принудительно: системный container-hostname привязывает
# сервер к недоступному извне интерфейсу; PORT уважаем (check/cloud подставляют свой)
export HOSTNAME=0.0.0.0 PORT="${PORT:-3000}" NEXT_TELEMETRY_DISABLED=1
# Записываемые каталоги БД — в $DATA_DIR через симлинки (пакет может быть read-only)
mkdir -p runtime/logs runtime/pgdata
# -T: не прыгать внутрь существующего симлинка (иначе получается runtime/pgdata/pgdata)
ln -sTn "$DATA_DIR/pgdata" runtime/pgdata
ln -sTn "$DATA_DIR/logs" runtime/logs
# Кластер: initdb при первом старте (roles/DB/расширения делает bootstrap), затем migrate+seed
if ! runtime/pg/bin/pg_isready -h 127.0.0.1 -p 5432 -t 2 >/dev/null 2>&1; then
  node scripts/runtime/db-bootstrap.mjs
fi
node scripts/runtime/db-migrate.mjs
node scripts/seed.mjs
node scripts/rag-index.mjs || true
exec node server.js
EOF
chmod +x "$STAGE/start.sh"

echo "Стейдж собран: $STAGE"
du -sh "$STAGE" && find "$STAGE" -type f | wc -l
