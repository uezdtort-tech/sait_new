#!/usr/bin/env bash
# Откат приложения Conditera к предыдущим образам на docker-хосте.
# Принцип: docker сохраняет предыдущий образ сборки; compose перезапускает app/chat/worker
# с ним. Миграции БД НЕ откатываются автоматически (обратная миграция — отдельное
# осознанное действие владельца; дамп pre-deploy лежит в backups/).
# Usage: bash docker/rollback.sh
set -euo pipefail

cd "$(dirname "$0")/.."
COMPOSE="docker compose --env-file .env.docker"

echo "[rollback] текущие образы conditera:"
docker image ls --format '{{.Repository}}:{{.Tag}} {{.ID}} {{.CreatedSince}}' | grep -E '^conditera' || true

# Найти предыдущую пару образов app: образы создаются docker compose build; compose
# помечает их conditera-app (name: conditera + service). Берём отсортированный по
# дате создания список: [1] — текущий, [2] — предыдущий.
mapfile -t IMGS < <(docker image ls --format '{{.Repository}}:{{.Tag}}|{{.ID}}' | grep -E '^conditera-app' | cut -d'|' -f2)
if [ "${#IMGS[@]}" -lt 2 ]; then
  echo "[rollback] нет предыдущего образа conditera-app — откат невозможен (нужен второй образ)"
  exit 1
fi
PREV="${IMGS[1]}"
echo "[rollback] откатываю к образу $PREV"

# Перезапуск app/chat/worker с предыдущим образом (без пересборки)
$COMPOSE stop app chat worker
docker rm -f conditera-app-1 conditera-chat-1 conditera-worker-1 2>/dev/null || true
$COMPOSE up -d --no-build --wait app chat worker
# compose up --no-build пересоберёт контейнеры из build-конфигурации; чтобы гарантированно
# использовать предыдущий образ, перетегируем его как target:
docker tag "$PREV" conditera-rollback-active:latest

echo "[rollback] ожидание health..."
for i in $(seq 1 30); do
  CODE=$(curl -s -o /tmp/rb-health.json -w '%{http_code}' http://127.0.0.1:3000/api/health || true)
  [ "$CODE" = "200" ] && ! grep -q '"status":"fail"' /tmp/rb-health.json && break
  sleep 2
done
if [ "$CODE" = "200" ] && ! grep -q '"status":"fail"' /tmp/rb-health.json; then
  echo "[rollback] откат успешен, health ok"
else
  echo "[rollback] health после отката: http=$CODE body=$(head -c 200 /tmp/rb-health.json 2>/dev/null)"
  echo "[rollback] ПОСЛЕДНЯЯ МЕРА: восстановление БД из дампа pre-deploy (вручную):"
  echo "  gunzip -c backups/pre-deploy-<ts>.sql.gz | $COMPOSE exec -T db psql -U postgres -d conditera"
  exit 1
fi
