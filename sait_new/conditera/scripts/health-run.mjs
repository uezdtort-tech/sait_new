#!/usr/bin/env node
// CLI-раннер Health Center: вход под демо-администратором, запуск проверок через API,
// печать фактической сводки. Используется в CI (health-задача) и по расписанию.
// Usage: node scripts/health-run.mjs [--heavy] [--ci] [--base URL]
const BASE = (process.argv.find((a) => a.startsWith('--base='))?.split('=')[1]) || process.env.HC_BASE_URL || 'http://127.0.0.1:3000';
const heavy = process.argv.includes('--heavy');
const ci = process.argv.includes('--ci');

async function jarOf(r0) {
  const jar = new Map();
  for (const s of r0.headers.getSetCookie?.() ?? []) { const p = String(s.split(';')[0]); const i = p.indexOf('='); if (i > 0) jar.set(p.slice(0, i), p.slice(i + 1)); }
  return jar;
}

(async () => {
  const r0 = await fetch(`${BASE}/api/csrf`, { headers: { Origin: BASE } });
  const jar = await jarOf(r0);
  const lr = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), origin: BASE, 'x-csrf-token': jar.get('conditera-csrf') ?? '' },
    body: JSON.stringify({ email: process.env.HC_ADMIN_EMAIL || 'admin@conditera.ru', password: process.env.HC_ADMIN_PASSWORD || 'Demo1234!' }),
  });
  if (!lr.ok) { console.error(`[health-run] вход администратора не удался: ${lr.status}`); process.exit(2); }
  for (const s of lr.headers.getSetCookie?.() ?? []) { const p = String(s.split(';')[0]); const i = p.indexOf('='); if (i > 0) jar.set(p.slice(0, i), p.slice(i + 1)); }

  const run = await fetch(`${BASE}/api/admin/health`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), origin: BASE, 'x-csrf-token': jar.get('conditera-csrf') ?? '' },
    body: JSON.stringify({ action: 'run', includeHeavy: heavy, trigger: ci ? 'ci' : 'schedule' }),
  });
  const body = await run.json().catch(() => null);
  if (!body?.ok) { console.error(`[health-run] прогон не выполнен: ${run.status} ${JSON.stringify(body?.error ?? {})}`); process.exit(2); }
  const { runId, total, passed, failed, warned, skipped } = body.data;
  console.log(`[health-run] прогон ${runId.slice(0, 8)}: всего ${total}, прошло ${passed}, упало ${failed}, предупреждений ${warned}, пропущено ${skipped}`);

  // Фактические результаты
  const st = await fetch(`${BASE}/api/admin/health`, { headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } });
  const state = await st.json();
  for (const c of state?.data?.checks ?? []) {
    const mark = c.status === 'pass' ? '✓' : c.status === 'fail' ? '✗' : c.status === 'warn' ? '⚠' : '—';
    console.log(`  ${mark} [${c.group_name}] ${c.check_id}: ${c.message}`);
  }
  process.exit(failed > 0 ? 1 : 0);
})().catch((e) => { console.error('[health-run] crash:', e.message); process.exit(2); });
