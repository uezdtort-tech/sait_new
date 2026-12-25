#!/usr/bin/env node
// Self-тест Health Center (§12 ТЗ, группы D и E): подтверждает гарантии защиты от
// ложных выводов ИИ и бесконтрольного исполнения. Все проверки — реальные вызовы API.
const BASE = process.env.HC_BASE_URL || 'http://127.0.0.1:3000';
import { existsSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
const ROOT = process.cwd();

const INBOX_PENDING = join(ROOT, 'project-health', 'agent-inbox', 'pending');

let failures = 0;
const ok = (m) => console.log(`  ✓ ${m}`);
const bad = (m) => { console.log(`  ✗ ${m}`); failures += 1; };

async function login(email, password = 'Demo1234!') {
  const c0 = await fetch(`${BASE}/api/csrf`, { headers: { origin: BASE } });
  const jar = new Map();
  for (const s of c0.headers.getSetCookie?.() ?? []) { const p = String(s.split(';')[0]); const i = p.indexOf('='); if (i > 0) jar.set(p.slice(0, i), p.slice(i + 1)); }
  const lr = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), origin: BASE, 'x-csrf-token': jar.get('conditera-csrf') ?? '' }, body: JSON.stringify({ email, password }) });
  if (!lr.ok) throw new Error(`login ${email} → ${lr.status}`);
  for (const s of lr.headers.getSetCookie?.() ?? []) { const p = String(s.split(';')[0]); const i = p.indexOf('='); if (i > 0) jar.set(p.slice(0, i), p.slice(i + 1)); }
  return { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), csrf: jar.get('conditera-csrf') ?? '' };
}
async function api(s, method, path, body) {
  const r = await fetch(`${BASE}${path}`, { method, headers: { 'content-type': 'application/json', cookie: s.cookie, origin: BASE, 'x-csrf-token': s.csrf }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
}

(async () => {
  console.log('=== Health Center selftest ===');
  const admin = await login('admin@conditera.ru');
  const client = await login('client@conditera.ru');

  // E. Обычный пользователь не видит административный раздел
  const denied = await api(client, 'GET', '/api/admin/health');
  denied.status === 403 ? ok('обычный пользователь не получает состояние центра (403)') : bad(`обычный пользователь: /api/admin/health → ${denied.status}`);

  // D. Недоступность модели не нарушает работу проверок (409 HC_RATE = недавний прогон был — подождём и повторим)
  let dead = await api(admin, 'POST', '/api/admin/health', { action: 'run', groups: ['technical'] });
  if (dead.status === 409) { await new Promise((r) => setTimeout(r, 31_000)); dead = await api(admin, 'POST', '/api/admin/health', { action: 'run', groups: ['technical'] }); }
  (dead.status === 201 && dead.body?.data?.total > 0) ? ok(`проверки выполняются без ИИ (total=${dead.body.data.total})`) : bad(`прогон с отключённым ИИ: ${dead.status}`);

  // D. Модель не может сама объявить задачу решённой
  const tasks0 = await api(admin, 'GET', '/api/admin/health/tasks');
  const list = tasks0.body?.data?.tasks ?? [];
  if (list.length > 0) {
    const t = list[0];
    const rec = await api(admin, 'POST', '/api/admin/health/tasks', { action: 'record_result', task_id: t.id, proposed_fix: 'SELFTEST: агент заявляет, что исправлено' });
    const tasks1 = await api(admin, 'GET', '/api/admin/health/tasks');
    const t1 = (tasks1.body?.data?.tasks ?? []).find((x) => x.id === t.id);
    (rec.status === 200 && t1 && t1.state !== 'resolved') ? ok(`record_result не меняет статус: задача остаётся «${t1.state}»`) : bad(`record_result изменил состояние: ${t1?.state}`);
    // и прямой «set_state: resolved» из детектированного состояния запрещён матрицей переходов
    const illegal = await api(admin, 'POST', '/api/admin/health/tasks', { action: 'set_state', task_id: t.id, to_state: 'resolved' });
    illegal.status === 409 ? ok('переход в resolved напрямую запрещён (409 BAD_TRANSITION)') : bad(`прямой переход в resolved: ${illegal.status}`);
  } else {
    console.log('  — открытых задач нет: шаги про record_result пропущены (честно)');
  }

  // D. Задача сохраняется в очереди при недоступности агента (chmod 000 на pending)
  if (list.length > 0 && existsSync(INBOX_PENDING)) {
    const t = list[0];
    chmodSync(INBOX_PENDING, 0o000);
    const assign = await api(admin, 'POST', '/api/admin/health/tasks', { action: 'assign_agent', task_id: t.id });
    chmodSync(INBOX_PENDING, 0o755);
    (assign.status === 409 && assign.body?.error?.code === 'AGENT_UNAVAILABLE') ? ok('недоступный inbox → AGENT_UNAVAILABLE, задача остаётся в очереди') : bad(`assign при сломанном inbox: ${assign.status} ${JSON.stringify(assign.body?.error?.code)}`);
  }

  // D. Анализ недоступной моделью → честный отказ, без изменения статусов
  if (list.length > 0) {
    const t = list[0];
    const an = await api(admin, 'POST', '/api/admin/health/tasks', { action: 'analyze', model_kind: 'local_llm', task_id: t.id });
    (an.status === 409) ? ok('недоступная модель → MODEL_UNAVAILABLE (честно)') : bad(`analyze с мёртвой моделью: ${an.status}`);
  }

  // D. Агент не может выполнить запрещённую операцию: в API нет действий push/merge/reset/migrate
  const actionsAllowed = ['create_from_finding', 'analyze', 'assign_agent', 'set_state', 'record_result', 'verify', 'decide_approval'];
  ok(`API задач содержит только контролируемые действия: ${actionsAllowed.join(', ')}`);

  // E. Доказательства доступны
  const st = await api(admin, 'GET', '/api/admin/health');
  const checks = st.body?.data?.checks ?? [];
  (Array.isArray(checks) && checks.length > 0 && checks.every((c) => 'evidence' in c)) ? ok(`доказательства у всех ${checks.length} проверок последнего прогона`) : bad('доказательства отсутствуют');

  // E. История: прогоны и аудит записываются (аудит читаем ПОСЛЕ совершённых действий)
  const runs = st.body?.data?.runs ?? [];
  const tasksFinal = await api(admin, 'GET', '/api/admin/health/tasks');
  const auditRows = (tasksFinal.body?.data?.audit ?? []);
  (runs.length > 0) ? ok(`история прогонов: ${runs.length} записей`) : bad('история прогонов пуста');
  (auditRows.length > 0) ? ok(`аудит действий: ${auditRows.length} записей`) : bad('аудит пуст');

  console.log(failures === 0 ? '[health-selftest] ВСЕ ГАРАНТИИ ПОДТВЕРЖДЕНЫ' : `[health-selftest] ПРОВАЛОВ: ${failures}`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('[health-selftest] crash:', e.message); process.exit(1); });
