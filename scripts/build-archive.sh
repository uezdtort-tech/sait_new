#!/usr/bin/env bash
# Сборка безопасного архива исходников CONDITERA:
# без ПДн (дампы/история git), без секретов, без генерируемых артефактов.
# Повторный запуск пересобирает архив заново (идемпотентно).
set -euo pipefail

SRC=/home/z/my-project/sait_new
PROJ=conditera
STAGE=/home/z/my-project/scripts/archive-staging
OUT=/home/z/my-project/download/conditera-project-2026-12-30.tar.gz

mkdir -p "$STAGE" "$(dirname "$OUT")"

# 1) Несжатый tar каталога проекта. Исключения якорные (conditera/...) — только
#    генерируемые пути, секреты и локальные артефакты; исключить весь runtime/
#    нельзя, т.к. scripts/runtime/ (скрипты) должен попасть в архив.
TAR="$STAGE/conditera-src.tar"
rm -f "$TAR"
tar -cf "$TAR" -C "$SRC" \
  --exclude="$PROJ/node_modules" \
  --exclude="$PROJ/.next" \
  --exclude="$PROJ/out" \
  --exclude="$PROJ/build" \
  --exclude="$PROJ/.env.local" \
  --exclude="$PROJ/.env.docker" \
  --exclude="$PROJ/.env.production" \
  --exclude="$PROJ/.env.staging" \
  --exclude="$PROJ/runtime/pg" \
  --exclude="$PROJ/runtime/pgdata" \
  --exclude="$PROJ/runtime/pgdata-staging" \
  --exclude="$PROJ/runtime/pgdata-scratch" \
  --exclude="$PROJ/runtime/logs" \
  --exclude="$PROJ/runtime/socks" \
  --exclude="$PROJ/runtime/src" \
  --exclude="$PROJ/runtime/pgvector-src" \
  --exclude="$PROJ/runtime/build-root" \
  --exclude="$PROJ/runtime/backups" \
  --exclude="$PROJ/deploy/backups" \
  --exclude="$PROJ/test-results" \
  --exclude="$PROJ/.test-results" \
  --exclude="$PROJ/playwright-report" \
  --exclude="$PROJ/.zcode-site" \
  --exclude="*.log" \
  --exclude="*.tsbuildinfo" \
  --exclude=".DS_Store" \
  "$PROJ"

# 2) Инструкция по восстановлению — в корень архива (рядом с conditera/)
tar -rf "$TAR" -C "$STAGE" RESTORE.md

# 3) Сжатие в download/ + контрольная сумма
gzip -9 -c "$TAR" > "$OUT"
sha256sum "$OUT" > "$OUT.sha256"
rm -f "$TAR"
echo "OK: $OUT"
du -h "$OUT" "$OUT.sha256"
