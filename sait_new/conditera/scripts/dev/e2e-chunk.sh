#!/usr/bin/env bash
# Порционный запуск полного E2E-пакета: сценарии из e2e-all.mjs по порядку,
# с боевой паузой 70 с между сценариями (как в оркестраторе), с бюджетом времени
# на вызов (BUDGET сек) — переживает смену сессии через файл состояния /tmp/e2e-state.
# Использование: bash scripts/dev/e2e-chunk.sh [BUDGET_SEC]
set -u
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
STATE=/tmp/e2e-state
RESULTS="${2:-/tmp/e2e-results.log}"
BUDGET="${1:-480}"
SCENARIOS=(
  e2e-auth.cjs e2e-wish.cjs e2e-wish-history.cjs e2e-service-market.cjs
  e2e-orders-flow.cjs e2e-seller-selfstart.mjs e2e-order-cancel.mjs e2e-review.mjs
  e2e-organization.mjs e2e-org-orders.mjs e2e-org-security.mjs e2e-order-client.mjs
  e2e-order-fullcycle.mjs e2e-settlements.cjs e2e-order-negative.mjs e2e-security.cjs
  e2e-builder.cjs e2e-features.cjs e2e-mobile.cjs
)
TOTAL=${#SCENARIOS[@]}
IDX=$(cat "$STATE" 2>/dev/null || echo 0)
START=$(date +%s)

while [ "$IDX" -lt "$TOTAL" ]; do
  ELAPSED=$(( $(date +%s) - START ))
  LEFT=$(( BUDGET - ELAPSED ))
  # не начинаем сценарий, если до конца бюджета меньше 3 минут (типичный сценарий 1-3 мин)
  if [ "$LEFT" -lt 180 ] && [ "$IDX" -gt 0 ]; then
    echo "[chunk] бюджет исчерпан ($ELAPSED с), стоп на индексе $IDX"
    break
  fi
  S="${SCENARIOS[$IDX]}"
  echo "[chunk] $((IDX+1))/$TOTAL $S ($(date +%H:%M:%S))"
  if node "$ROOT/scripts/$S" >> "$RESULTS" 2>&1; then
    echo "PASS $S $(date +%H:%M:%S)" >> "$RESULTS"
  else
    echo "FAIL $S (код $?) $(date +%H:%M:%S)" >> "$RESULTS"
  fi
  IDX=$((IDX+1))
  echo "$IDX" > "$STATE"
  if [ "$IDX" -lt "$TOTAL" ]; then
    sleep 70   # боевая пауза оркестратора (rate limit 10/60с на IP)
  fi
done

if [ "$IDX" -ge "$TOTAL" ]; then
  echo "[chunk] ВСЕ $TOTAL СЦЕНАРИЕВ ЗАВЕРШЕНЫ"
fi
echo "--- сводка по текущим результатам:"
grep -E "^(PASS|FAIL)" "$RESULTS" 2>/dev/null | tail -20
