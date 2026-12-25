#!/usr/bin/env bash
# Восстановление рабочей среды Conditera из чистого checkout (ТЗ: «проверяемый механизм
# резервирования исходников и восстановления рабочей среды»).
# Идемпотентен: каждый шаг пропускается, если его результат уже есть.
# Этапы: тулчейн (bison/flex) → PostgreSQL 17.4 из исходников → pgvector 0.8.0 →
#        кластер + роли + БД (db:bootstrap) → миграции → seed → .env.local → npm ci → build → запуск.
# Секреты НЕ хранятся в Git: .env.local генерируется на месте и исключён из индекса.
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"   # .../conditera
RUNTIME="$ROOT/runtime"
PG="$RUNTIME/pg"
TOOLS=/tmp/conditera-tools
LOG=/tmp/restore-env.log
mkdir -p "$TOOLS" "$RUNTIME"
: > "$LOG"

log() { echo "[restore] $*" | tee -a "$LOG"; }
ok()  { log "OK: $*"; }
have() { command -v "$1" >/dev/null 2>&1; }

# ---------- 1. Тулчейн сборки PostgreSQL (bison/flex из готовых .deb, m4 есть в системе) ----------
if [ ! -x "$TOOLS/usr/bin/bison" ] || [ ! -x "$TOOLS/usr/bin/flex" ]; then
  log "тулчейн: скачивание bison/flex (.deb)"
  curl -sL -m 300 -o /tmp/bison.deb "https://archive.ubuntu.com/ubuntu/pool/main/b/bison/bison_3.8.2+dfsg-1build1_amd64.deb" || exit 1
  dpkg -x /tmp/bison.deb "$TOOLS/" || exit 1
  if ! curl -sL -m 300 -o /tmp/flex.deb "https://deb.debian.org/debian/pool/main/f/flex/flex_2.6.4-8.2_amd64.deb"; then
    curl -sL -m 300 -o /tmp/flex.deb "https://archive.ubuntu.com/ubuntu/pool/main/f/flex/flex_2.6.4-8build2_amd64.deb" || exit 1
  fi
  dpkg -x /tmp/flex.deb "$TOOLS/" || exit 1
fi
export PATH="$TOOLS/usr/bin:$PATH"
export BISON_PKGDATADIR="$TOOLS/usr/share/bison"
"$TOOLS/usr/bin/bison" --version | grep -q "3.8.2" && ok "bison 3.8.2"
"$TOOLS/usr/bin/flex" --version | grep -q "2.6.4" && ok "flex 2.6.4"

# ---------- 2. PostgreSQL 17.4 из исходников ----------
if [ ! -x "$PG/bin/psql" ]; then
  log "PostgreSQL 17.4: загрузка исходников (~21 МБ)"
  SRC="$RUNTIME/src"
  mkdir -p "$SRC"
  if [ ! -d "$SRC/postgresql-17.4" ]; then
    curl -sL -m 600 -o /tmp/pgsrc.tar.bz2 "https://ftp.postgresql.org/pub/source/v17.4/postgresql-17.4.tar.bz2" || exit 1
    tar -xjf /tmp/pgsrc.tar.bz2 -C "$SRC" || exit 1
  fi
  log "PostgreSQL 17.4: configure + make (несколько минут)"
  ( cd "$SRC/postgresql-17.4" \
    && ./configure --prefix="$PG" --without-readline --without-zlib --without-icu >> "$LOG" 2>&1 \
    && make -j"$(nproc)" >> "$LOG" 2>&1 \
    && make install >> "$LOG" 2>&1 ) || { echo "[restore] СБОРКА PG НЕ УДАЛАСЬ, см. $LOG"; exit 1; }
fi
# Contrib-модули: устанавливаем ТОЛЬКО требуемые схемой (полный contrib тянет cube/slug,
# которым нужен bison на этапе генерации парсеров — не входит в целевую платформу).
# pgcrypto линкуется с системной libcrypto: сборка «из коробки» оставляет EVP_*
# неразрешёнными (OpenSSL 3.x больше не тянется автоматически), → «undefined symbol» при dlopen.
if [ ! -f "$PG/lib/postgresql/pgcrypto.so" ] || [ ! -f "$PG/lib/postgresql/pg_trgm.so" ]; then
  ( cd "$RUNTIME/src/postgresql-17.4/contrib" \
    && for m in pg_trgm unaccent btree_gin; do make install >> "$LOG" 2>&1 || exit 1; done \
    && cd pgcrypto && make clean >> "$LOG" 2>&1 \
    && make SHLIB_LINK="-lcrypto" install >> "$LOG" 2>&1 ) \
    || { echo "[restore] CONTRIBUT НЕ УСТАНОВЛЕН, см. $LOG"; exit 1; }
fi
[ -f "$PG/lib/postgresql/pgcrypto.so" ] && ok "contrib: pgcrypto/pg_trgm/unaccent/btree_gin установлены"
[ -x "$PG/bin/psql" ] && ok "psql: $("$PG/bin/psql" --version)"

# ---------- 3. pgvector 0.8.0 ----------
if [ ! -f "$PG/lib/postgresql/vector.so" ]; then
  log "pgvector 0.8.0: сборка под собранный PG"
  SRC="$RUNTIME/src"
  if [ ! -d "$SRC/pgvector-0.8.0" ]; then
    curl -sL -m 300 -o /tmp/pgvector.tar.gz "https://github.com/pgvector/pgvector/archive/refs/tags/v0.8.0.tar.gz" || exit 1
    tar -xzf /tmp/pgvector.tar.gz -C "$SRC" || exit 1
  fi
  ( cd "$SRC/pgvector-0.8.0" \
    && make -j"$(nproc)" PG_CONFIG="$PG/bin/pg_config" >> "$LOG" 2>&1 \
    && make install PG_CONFIG="$PG/bin/pg_config" >> "$LOG" 2>&1 ) || { echo "[restore] PGVECTOR НЕ УДАЛСЯ, см. $LOG"; exit 1; }
fi
[ -f "$PG/lib/postgresql/vector.so" ] && ok "pgvector: vector.so установлен"

# ---------- 4. .env.local (генерация на месте; в Git не попадает) ----------
cd "$ROOT" || exit 1
if [ ! -f .env.local ]; then
  SECRET=$("$PG/bin/openssl" rand -hex 32 2>/dev/null || head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
  cat > .env.local << EOF
PGHOST=127.0.0.1
PGPORT=5432
PGDATABASE=conditera
PGSUPERUSER=postgres
JWT_SECRET=$SECRET
CONDITERA_ALLOW_DEV_SECRET=1
NEXT_PUBLIC_SITE_URL=http://127.0.0.1:3000
NEXT_PUBLIC_API_URL=http://127.0.0.1:3000
SMTP_HOST=
SMTP_FROM="Conditera <no-reply@conditera.ru>"
APP_URL=http://127.0.0.1:3000
EOF
  chmod 600 .env.local
  ok ".env.local сгенерирован (секреты вне Git)"
fi

# ---------- 5. Зависимости Node ----------
if [ ! -d node_modules/playwright ] || [ ! -f package-lock.json ]; then
  log "npm ci"
  npm ci >> "$LOG" 2>&1 || { echo "[restore] npm ci НЕ УДАЛСЯ"; exit 1; }
fi
ok "node_modules готовы"

# ---------- 6. Кластер + роли + БД + миграции + seed ----------
if ! "$PG/bin/pg_isready" -h 127.0.0.1 -p 5432 -t 2 >/dev/null 2>&1; then
  log "кластер PostgreSQL: bootstrap"
  npm run db:bootstrap >> "$LOG" 2>&1 || { echo "[restore] db:bootstrap НЕ УДАЛСЯ, см. $LOG"; exit 1; }
fi
"$PG/bin/pg_isready" -h 127.0.0.1 -p 5432 -t 2 >/dev/null 2>&1 && ok "PostgreSQL принимает соединения"
# Миграции: идемпотентны — применяем, если схема ещё не полная (проверка по таблицам, а не
# по расширению vector: bootstrap создаёт расширения на пустой БД ДО миграций).
SCHEMA_READY=$("$PG/bin/psql" -h 127.0.0.1 -U postgres -d conditera -tAc \
  "select count(*)::int from pg_tables where schemaname='public' and tablename in ('menu_items','orders','wishes')" 2>/dev/null || echo 0)
if [ "$SCHEMA_READY" != "3" ]; then
  log "миграции + seed (схема готова на $SCHEMA_READY/3 опорных таблиц)"
  npm run db:migrate >> "$LOG" 2>&1 || { echo "[restore] db:migrate НЕ УДАЛСЯ, см. $LOG"; exit 1; }
  npm run db:seed >> "$LOG" 2>&1 || { echo "[restore] db:seed НЕ УДАЛСЯ, см. $LOG"; exit 1; }
fi
ok "БД conditera: схема и демо-данные на месте"

# ---------- 7. Сборка приложения и запуск ----------
if [ ! -f .next/BUILD_ID ]; then
  log "next build"
  npm run build >> "$LOG" 2>&1 || { echo "[restore] build НЕ УДАЛСЯ"; exit 1; }
fi
if ! curl -sf -m 5 http://127.0.0.1:3000/ >/dev/null 2>&1; then
  log "запуск приложения"
  set -a; source .env.local; set +a
  nohup npx next start -H 0.0.0.0 -p 3000 > /tmp/conditera-app.log 2>&1 &
  for i in $(seq 1 30); do curl -sf -m 3 http://127.0.0.1:3000/ >/dev/null 2>&1 && break; sleep 2; done
fi
curl -sf -m 5 http://127.0.0.1:3000/ >/dev/null 2>&1 && ok "приложение: http://127.0.0.1:3000 (200)" \
  || { echo "[restore] приложение НЕ ОТВЕЧАЕТ, см. /tmp/conditera-app.log"; exit 1; }

log "СРЕДА ВОССТАНОВЛЕНА ПОЛНОСТЬЮ"
