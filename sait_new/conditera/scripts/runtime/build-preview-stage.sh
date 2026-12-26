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
# 4. Сервисы: chat/Socket.IO и outbox-worker (без них чат на preview мёртв) + контур БД
mkdir -p "$STAGE/services/chat" "$STAGE/services/worker" "$STAGE/scripts/runtime" "$STAGE/supabase"
cp "$COND/services/chat/index.mjs" "$STAGE/services/chat/index.mjs"
cp "$COND/services/worker/index.mjs" "$STAGE/services/worker/index.mjs"
cp "$COND/scripts/runtime/db-bootstrap.mjs" "$COND/scripts/runtime/db-migrate.mjs" "$COND/scripts/runtime/db-backup.mjs" "$COND/scripts/runtime/db-fix-acl.mjs" "$COND/scripts/runtime/env.mjs" "$STAGE/scripts/runtime/"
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
mkdir -p runtime
# -T: не прыгать внутрь существующего симлинка; rm -rf: ln не заменяет существующие каталоги
rm -rf runtime/logs runtime/pgdata
ln -sTn "$DATA_DIR/pgdata" runtime/pgdata
ln -sTn "$DATA_DIR/logs" runtime/logs
# Кластер: initdb при первом старте (roles/DB/расширения делает bootstrap), затем migrate+seed
if ! runtime/pg/bin/pg_isready -h 127.0.0.1 -p 5432 -t 2 >/dev/null 2>&1; then
  node scripts/runtime/db-bootstrap.mjs
fi
node scripts/runtime/db-migrate.mjs
node scripts/seed.mjs
node scripts/rag-index.mjs || true
# Фоновые сервисы: chat/Socket.IO (:3030, маршрутизация через /socket.io rewrite приложения)
# и outbox-worker. Логи — в $DATA_DIR/logs. Порты только на loopback — наружу не публикуются.
nohup node services/chat/index.mjs > "$DATA_DIR/logs/chat.log" 2>&1 &
nohup node services/worker/index.mjs > "$DATA_DIR/logs/worker.log" 2>&1 &
exec node server.js
EOF
chmod +x "$STAGE/start.sh"

echo "Стейдж собран: $STAGE"
du -sh "$STAGE" && find "$STAGE" -type f | wc -l
