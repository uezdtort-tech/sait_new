// Оркестратор e2e-сценариев Conditera («npm run test:e2e»): запускает реальные
// браузерные проверки и падает, если хотя бы один сценарий не прошёл.
// Сценарии ТЗ §14.3: wish (A/B), service-market, security (E), auth, builder, cabinet-wishes.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const scenarios = [
  'e2e-auth.cjs',
  'e2e-wish.cjs',
  'e2e-wish-history.cjs',
  'e2e-service-market.cjs',
  'e2e-orders-flow.cjs',
  'e2e-seller-selfstart.mjs',
  'e2e-order-cancel.mjs',
  'e2e-review.mjs',
  'e2e-organization.mjs',
  'e2e-org-orders.mjs',
  'e2e-org-security.mjs',
  'e2e-order-client.mjs',
  'e2e-order-fullcycle.mjs',
  'e2e-settlements.cjs',
  'e2e-order-negative.mjs',
  'e2e-security.cjs',
  'e2e-production-spec.cjs',
  'e2e-admin-links.cjs',
  'e2e-builder-direct.cjs',
  'e2e-builder.cjs',
  'e2e-features.cjs',
  'e2e-mobile.cjs',
];

let failed = 0;
const retried = [];
for (const s of scenarios) {
  const p = resolve(import.meta.dirname, s);
  if (!existsSync(p)) {
    console.error(`[e2e-all] ✗ ${s}: файл не найден`);
    failed += 1;
    continue;
  }
  console.log(`\n=== ${s} ===`);
  let r = spawnSync(process.execPath, [p], { stdio: 'inherit', cwd: resolve(import.meta.dirname, '..') });
  if (r.status !== 0) {
    // Один ретрай на сценарий: браузерные сценарии под нагрузкой полного прогона изредка
    // ловят транзиентные таймауты навигации (серверных ошибок в этот момент нет —
    // изолированный повтор проходит). Детерминированные падения ретрай не спасает:
    // сценарий всё равно фиксируется упавшим. Ретраи считаются и печатаются в итоге.
    console.error(`[e2e-all] … ${s} упал (код ${r.status}) — ретрай 1/1`);
    retried.push(s);
    r = spawnSync(process.execPath, [p], { stdio: 'inherit', cwd: resolve(import.meta.dirname, '..') });
  }
  if (r.status !== 0) {
    console.error(`[e2e-all] ✗ ${s} завершился с кодом ${r.status} (в том числе после ретрая)`);
    failed += 1;
  }
  // Пауза между сценариями: rate limit регистраций/входов считается по IP (10/60с, скользящее окно) —
  // сценарии регистрируют демо-пользователей и не должны ловить лимит друг друга.
  // E2E_PAUSE_MS переопределяет паузу для локальных быстрых прогонов (по умолчанию — боевое значение 70с).
  const pauseMs = Number(process.env.E2E_PAUSE_MS ?? 70_000);
  await new Promise((res) => setTimeout(res, pauseMs));
}
console.log(failed === 0 ? '\n[e2e-all] все сценарии прошли' : `\n[e2e-all] ПАВШИХ СЦЕНАРИЕВ: ${failed}`);
if (retried.length) console.log(`[e2e-all] ретраи: ${retried.join(', ')}`);
process.exit(failed === 0 ? 0 : 1);
