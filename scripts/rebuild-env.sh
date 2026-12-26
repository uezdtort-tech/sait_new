#!/bin/bash
# Полное восстановление окружения Conditera после перезапуска песочницы (идемпотентно):
# PG17 binaries (zonky) → шимы psql/pg_isready → pgvector (deb.debian.org) → .env.local → npm install → БД → build.
set -e
CON=/home/z/my-project/sait_new/conditera
PGR=/home/z/my-project/conditera/runtime/pg
export PATH="$PGR/bin:$PATH"

echo "=== 1/7 PostgreSQL 17 binaries ==="
if [ ! -x "$PGR/bin/postgres" ]; then
  bash /home/z/my-project/scripts/fetch-pg17.sh
else
  echo "уже на месте: $($PGR/bin/postgres --version)"
fi
mkdir -p "$PGR/bin"
cp /home/z/my-project/scripts/shim-pg-isready.cjs "$PGR/bin/pg_isready"
cp /home/z/my-project/scripts/shim-psql.cjs "$PGR/bin/psql"
chmod +x "$PGR/bin/pg_isready" "$PGR/bin/psql"

echo "=== 2/7 pgvector (postgresql-17-pgvector из Debian pool) ==="
if [ ! -f "$PGR/lib/postgresql/vector.so" ]; then
  DL=/tmp/pgvector-deb; rm -rf "$DL"; mkdir -p "$DL"; cd "$DL"
  curl -sS -m 180 -O "http://deb.debian.org/debian/pool/main/p/pgvector/postgresql-17-pgvector_0.8.0-1_amd64.deb"
  python3 - <<'EOF'
import os
deb = 'postgresql-17-pgvector_0.8.0-1_amd64.deb'
data = open(deb, 'rb').read()
assert data[:8] == b'!<arch>\n'
pos = 8
while pos < len(data):
    hdr = data[pos:pos+60]
    if len(hdr) < 60: break
    name = hdr[0:16].decode().strip()
    size = int(hdr[48:58].decode().strip())
    body = data[pos+60:pos+60+size]
    pos += 60 + size + (size % 2)
    if name.startswith('data.tar'):
        open(name, 'wb').write(body)
        print('member:', name, size)
EOF
  DFILE=$(ls data.tar.* | head -1)
  case "$DFILE" in
    *.xz) TARFLAGS=(-xJf) ;;
    *.gz) TARFLAGS=(-xzf) ;;
    *.zst) TARFLAGS=(--zstd -xf) ;;
  esac
  tar "${TARFLAGS[@]}" "$DFILE"
  cp usr/lib/postgresql/17/lib/vector.so "$PGR/lib/postgresql/"
  cp usr/share/postgresql/17/extension/vector* "$PGR/share/postgresql/extension/"
  echo "vector.so установлен"
else
  echo "vector.so уже на месте"
fi

echo "=== 3/7 .env.local ==="
cd "$CON"
if [ ! -f .env.local ]; then
  SECRET=$(openssl rand -hex 32)
  sed "s/__JWT_SECRET__/$SECRET/" /home/z/my-project/scripts/env-local.template > .env.local
  chmod 600 .env.local
  echo "создан (JWT_SECRET сгенерирован)"
else
  echo "уже есть"
fi
git check-ignore .env.local >/dev/null && echo "gitignore OK"

# Общий runtime PG (вне git): бинари в conditera/runtime/pg, symlink нужен db-bootstrap.mjs.
# ВАЖНО (урок recycle): если $CON/runtime/pg уже существует как каталог с бинарями
# (при старте сервисов до rebuild) — НЕ трогаем его; ln -sfn по каталогу создал бы
# вложенный symlink pg/pg → вне корней Turbopack, и build падал бы «outside configured roots».
if [ -x "$CON/runtime/pg/bin/postgres" ]; then
  echo "runtime/pg уже содержит бинари PG — оставляем"
else
  rm -rf "$CON/runtime/pg" 2>/dev/null
  ln -sfn /home/z/my-project/conditera/runtime/pg "$CON/runtime/pg"
  echo "runtime/pg symlink OK"
fi

echo "=== 4/7 npm install ==="
cd "$CON"
if [ ! -d node_modules/playwright ] || ! node -e "process.exit(require('/home/z/my-project/sait_new/conditera/node_modules/playwright/package.json').version === '1.52.0' ? 0 : 1)" 2>/dev/null; then
  npm install 2>&1 | tail -2
else
  echo "node_modules готовы (playwright 1.52.0)"
fi

echo "=== 5/7 База данных ==="
cd "$CON"
pg_isready -h 127.0.0.1 -p 5432 -t 2 >/dev/null 2>&1 || {
  if [ ! -f runtime/pgdata/PG_VERSION ]; then npm run db:bootstrap 2>&1 | tail -1 || true; fi
  pg_ctl -D runtime/pgdata -l runtime/logs/postgres.log -o "-k /tmp/conditera-pgsock -h 127.0.0.1 -p 5432" start 2>/dev/null || true
}
for i in $(seq 1 40); do pg_isready -h 127.0.0.1 -p 5432 -t 2 >/dev/null 2>&1 && break; sleep 1; done
pg_isready -h 127.0.0.1 -p 5432 -t 2
npm run db:bootstrap 2>&1 | grep -E "\[bootstrap\] (OK|pgvector|grant|создание)" || true
npm run db:migrate 2>&1 | tail -2
npm run db:seed 2>&1 | tail -1

echo "=== 6/7 Playwright chromium ==="
if [ ! -d /home/z/.cache/ms-playwright ] || ! ls /home/z/.cache/ms-playwright | grep -q chromium; then
  npx playwright install chromium 2>&1 | tail -1
else
  echo "chromium уже установлен"
fi

echo "=== 7/7 production build ==="
# ВАЖНО: build НЕ ДЕЛАЕТСЯ под живым сервером — next перезапишет .next, процесс будет
# держать старые манифесты и все маршруты (кроме главной) начнут отдавать 500
# (Invariant: client reference manifest). Останавливаем app, собираем, шаг 8 поднимает.
if pgrep -f "services-start" >/dev/null; then
  pkill -f "services-start" 2>/dev/null; sleep 2
  pkill -f "next-server" 2>/dev/null; sleep 2
  echo "преждние сервисы остановлены перед сборкой"
fi
cd "$CON"
npm run build 2>&1 | tail -3

echo "=== 8/8 запуск сервисов (public preview зависит от :3000) ==="
if curl -s -o /dev/null -m 2 -w '%{http_code}' http://127.0.0.1:3000/ | grep -q 200; then
  echo "app :3000 уже отвечает — сервисы не дублируются"
else
  (cd "$CON" && mkdir -p runtime/logs && nohup npm run start:services:watch > runtime/logs/watch.out 2>&1 &)
  for i in $(seq 1 60); do
    curl -s -o /dev/null -m 2 -w '%{http_code}' http://127.0.0.1:3000/ | grep -q 200 && break
    sleep 1
  done
  curl -s -o /dev/null -w "app :3000 = %{http_code}\n" http://127.0.0.1:3000/
  curl -s -o /dev/null -w "chat :3030 = %{http_code}\n" http://127.0.0.1:3030/health
fi
echo "REBUILD_DONE"
