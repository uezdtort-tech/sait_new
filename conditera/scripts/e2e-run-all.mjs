#!/usr/bin/env node
// Единый оркестратор E2E-прогонов Conditera (правило мастер-промпта §9):
//   — каждый сценарий запускается РОВНО ОДИН раз;
//   — прогон строго ПОСЛЕДОВАТЕЛЬНЫЙ: одна БД, параллельные запуски запрещены;
//   — контур выбирается переменной BASE (process.env.BASE || 'http://127.0.0.1:3000')
//     и передаётся каждому сценарию через окружение: BASE=http://127.0.0.1:3100 node scripts/e2e-run-all.mjs;
//   — перед стартом — health-гейт приложения (фail-fast, если контур не поднят).
// Использование:
//   node scripts/e2e-run-all.mjs                 # все сценарии по порядку
//   node scripts/e2e-run-all.mjs --only=api      # только безбраузерные (api) сценарии
//   node scripts/e2e-run-all.mjs --only=ui       # только browser-сценарии (playwright)
//   node scripts/e2e-run-all.mjs --skip=e2e-oauth
//   node scripts/e2e-run-all.mjs --fail-fast     # остановка на первой ошибке
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.env.BASE || 'http://127.0.0.1:3000';

const args = process.argv.slice(2);
const flag = (name) => {
  const m = args.find((a) => a.startsWith(`--${name}=`));
  return m ? m.split('=')[1] : null;
};
const hasFlag = (name) => args.includes(`--${name}`);
const skipList = (flag('skip') || '').split(',').filter(Boolean);
const only = flag('only');

// Сценарии в порядке зависимостей: сначала auth/базовый цикл, потом контуры, затем UI.
// Каждая строка — сценарий ровно один раз (правило §9).
const SCENARIOS = [
  { file: 'scripts/e2e-auth.cjs', kind: 'api', title: 'Аутентификация и сессии' },
  { file: 'scripts/e2e-profile.cjs', kind: 'api', title: 'Профиль покупателя' },
  { file: 'scripts/e2e-demo.mjs', kind: 'api', title: 'Полный коммерческий цикл (заказ → СБП → производство → отзыв)' },
  { file: 'scripts/e2e-settlements.cjs', kind: 'api', title: 'История расчётов (§7: заявление, подтверждение, ledger, границы доступа)' },
  { file: 'scripts/e2e-builder.cjs', kind: 'api', title: 'Конструктор торта (серверный расчёт)' },
  { file: 'scripts/e2e-wish.cjs', kind: 'api', title: '/wish — желание к заказу' },
  { file: 'scripts/e2e-service-market.cjs', kind: 'api', title: 'Маркет услуг (мастер-классы, выезд)' },
  { file: 'scripts/e2e-ecosystem.cjs', kind: 'api', title: 'Экосистема: каталог/лояльность' },
  { file: 'scripts/e2e-features.cjs', kind: 'api', title: 'Города, споры, Moments, организации' },
  { file: 'scripts/e2e-support.cjs', kind: 'api', title: 'Чат поддержки' },
  { file: 'scripts/e2e-gallery.cjs', kind: 'api', title: 'Галерея работ' },
  { file: 'scripts/e2e-security.cjs', kind: 'ui', title: 'Безопасность: эскалация прав, ownership, гонки' },
  { file: 'scripts/e2e-visual-eco.cjs', kind: 'ui', title: 'Визуальная целостность публичной части' },
  { file: 'scripts/e2e-oauth.cjs', kind: 'api', title: 'OAuth-провайдеры (mock-контур)' },
];

// --- Health-гейт ---
async function healthGate() {
  try {
    const res = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(8000) });
    const body = await res.json();
    if (res.status >= 500 || body.status === 'fail') {
      console.error(`[run-all] health-гейт НЕ пройден: ${BASE}/api/health → ${body.status}`);
      process.exit(1);
    }
    console.log(`[run-all] health-гейт пройден: ${body.status} (BASE=${BASE})`);
  } catch (e) {
    console.error(`[run-all] приложение недоступно на ${BASE}: ${e.message}`);
    process.exit(1);
  }
}
await healthGate();

const list = SCENARIOS.filter((s) => {
  if (skipList.includes(s.file.replace('scripts/', ''))) return false;
  if (skipList.some((k) => s.file.includes(k))) return false;
  if (only && s.kind !== only) return false;
  return true;
});

console.log(`[run-all] сценариев к запуску: ${list.length} (последовательно, одна БД)`);
const results = [];
let failures = 0;

for (const s of list) {
  const t0 = Date.now();
  console.log(`\n▶ ${s.title}  (${s.file})`);
  const r = spawnSync('node', [resolve(ROOT, s.file)], {
    stdio: 'inherit',
    env: { ...process.env, BASE },
    cwd: ROOT,
  });
  const dt = ((Date.now() - t0) / 1000).toFixed(1);
  const status = r.status === 0 ? 'PASS' : 'FAIL';
  if (r.status !== 0) failures++;
  results.push({ ...s, status, dt });
  console.log(`${status === 'PASS' ? '✔' : '✘'} ${s.title} — ${status} (${dt}с)`);
  if (r.status !== 0 && hasFlag('fail-fast')) {
    console.error(`[run-all] --fail-fast: остановка после первого провала`);
    break;
  }
}

console.log('\n=== Итог оркестратора E2E ===');
for (const r of results) console.log(`  ${r.status === 'PASS' ? '✔' : '✘'} ${r.title} (${r.dt}с)`);
const passed = results.filter((r) => r.status === 'PASS').length;
console.log(`Итого: ${passed}/${results.length} пройдено, BASE=${BASE}`);
if (failures > 0) process.exit(1);
console.log('E2E ПРОГОН ПРОЙДЕН ПОЛНОСТЬЮ');
