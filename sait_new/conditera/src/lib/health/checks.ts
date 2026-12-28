// Health & Development Center — детерминированный реестр проверок (Уровень B).
// Никакой ИИ не участвует в вынесении статусов: проверки — обычный код и SQL.
// Правило честности: отсутствие ошибки не считается доказательством работоспособности,
// поэтому у каждой проверки есть честные состояния pass/fail/warn/skip/untested.
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve, join } from 'node:path';
import { query, queryOne } from '@/lib/db';

// Корень проекта: cwd при next start и CLI — каталог conditera (в standalone-стейдже — корень стейджа)
export const PROJECT_ROOT = process.cwd();
export const BASE_URL = process.env.HC_BASE_URL || 'http://127.0.0.1:3000';

export type CheckStatus = 'pass' | 'fail' | 'warn' | 'skip';
export type CheckResult = {
  check_id: string;
  group: string;
  status: CheckStatus;
  message: string;
  duration_ms: number;
  evidence: Record<string, unknown>;
  severity?: 'critical' | 'major' | 'minor' | 'info';
  module?: string;
  repro?: string;
};
export type CheckContext = { commitSha: string | null };
type CheckFn = (ctx: CheckContext) => Promise<CheckResult>;
export type CheckDef = {
  id: string;
  group: string;
  title: string;
  /** Тяжёлые проверки (создание одноразовых данных) не входят в быстрый прогон */
  heavy?: boolean;
  fn: CheckFn;
};

const ms = async <T>(fn: () => Promise<T>): Promise<{ r: T; d: number }> => {
  const t0 = Date.now();
  const r = await fn();
  return { r, d: Date.now() - t0 };
};
const res = (o: Partial<CheckResult> & Pick<CheckResult, 'check_id' | 'group' | 'status' | 'message'>, d: number): CheckResult =>
  ({ duration_ms: d, evidence: {}, ...o });

async function get(path: string, init?: RequestInit): Promise<{ status: number; body: string; ms: number }> {
  const t0 = Date.now();
  const r = await fetch(`${BASE_URL}${path}`, { signal: AbortSignal.timeout(8000), ...init });
  const body = await r.text().catch(() => '');
  return { status: r.status, body, ms: Date.now() - t0 };
}

// ---------- техническое состояние ----------
const checkAppHttp: CheckFn = async (ctx) => {
  const { r, d } = await ms(() => get('/'));
  if (r.status === 200) return res({ check_id: 'app_http', group: 'technical', status: 'pass', message: `GET / → 200 (${r.ms} мс)`, evidence: { status: r.status, ms: r.ms, commit: ctx.commitSha } }, d);
  if (r.status >= 500) return res({ check_id: 'app_http', group: 'technical', status: 'fail', severity: 'critical', module: 'app', message: `Приложение отвечает ошибкой: ${r.status}`, evidence: { status: r.status, body: r.body.slice(0, 400) }, repro: 'curl -I http://127.0.0.1:3000/' }, d);
  return res({ check_id: 'app_http', group: 'technical', status: 'warn', message: `GET / → ${r.status} (нестандартный ответ)`, evidence: { status: r.status } }, d);
};

const checkApiHealth: CheckFn = async (ctx) => {
  const { r, d } = await ms(() => get('/api/health'));
  let parsed: Record<string, unknown> = {};
  try { parsed = JSON.parse(r.body); } catch { /* тело не JSON — фиксируем как есть */ }
  const status = String(parsed.status ?? 'unknown');
  if (r.status !== 200) return res({ check_id: 'api_health', group: 'technical', status: 'fail', severity: 'critical', module: 'api', message: `/api/health → ${r.status}`, evidence: { body: r.body.slice(0, 300) } }, d);
  if (status === 'ok') return res({ check_id: 'api_health', group: 'technical', status: 'pass', message: '/api/health: ok', evidence: { features: parsed.features ?? null, ms: r.ms } }, d);
  if (status === 'degraded') return res({ check_id: 'api_health', group: 'technical', status: 'warn', message: '/api/health: degraded — не настроенные внешние сервисы (честное состояние, не сбой)', evidence: { deps: parsed.dependencies ?? null } }, d);
  return res({ check_id: 'api_health', group: 'technical', status: 'fail', severity: 'major', module: 'api', message: `/api/health: неожиданное состояние «${status}»`, evidence: { body: r.body.slice(0, 300) } }, d);
};

const checkDbConnect: CheckFn = async () => {
  const { r, d } = await ms(async () => queryOne<{ v: string }>('select version() as v'));
  if (r) return res({ check_id: 'db_connect', group: 'technical', status: 'pass', message: 'PostgreSQL отвечает', evidence: { version: r.v?.split(',').slice(0, 2).join(',') } }, d);
  return res({ check_id: 'db_connect', group: 'technical', status: 'fail', severity: 'critical', module: 'db', message: 'Подключение к PostgreSQL не удалось' }, d);
};

const checkPgExtensions: CheckFn = async () => {
  const { r, d } = await ms(() => query<{ extname: string }>("select extname from pg_extension where extname in ('vector','pgcrypto','pg_trgm','unaccent','btree_gin')"));
  const have = r.map((x) => x.extname);
  const missing = ['vector', 'pgcrypto', 'pg_trgm', 'unaccent', 'btree_gin'].filter((e) => !have.includes(e));
  if (missing.length === 0) return res({ check_id: 'pg_extensions', group: 'technical', status: 'pass', message: 'Расширения схемы установлены', evidence: { installed: have } }, d);
  return res({ check_id: 'pg_extensions', group: 'technical', status: 'fail', severity: 'major', module: 'db', message: `Отсутствуют расширения: ${missing.join(', ')}`, evidence: { installed: have }, repro: 'npm run db:bootstrap' }, d);
};

const checkMigrationsApplied: CheckFn = async () => {
  const { r, d } = await ms(async () => {
    const dir = join(PROJECT_ROOT, 'supabase', 'migrations');
    const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).map((f) => String(f.split('_')[0])).sort();
    // Журнал миграций закрыт для app-контура (осознанная изоляция): читаем суперпользовательским
    // контуром, как делает db-migrate; если он недоступен — честный skip, а не ложный pass.
    try {
      const { Client } = await import('pg');
      const c = new Client({ host: process.env.PGHOST || '127.0.0.1', user: process.env.PGSUPERUSER || 'postgres', database: process.env.PGDATABASE || 'conditera' });
      await c.connect();
      const applied = (await c.query('select version::text from supabase_migrations.schema_migrations')).rows.map((x: { version: string }) => String(x.version));
      await c.end();
      return { files: files.length, applied: applied.length, missing: files.filter((v) => !applied.includes(v)), accessible: true };
    } catch (e) {
      return { files: files.length, applied: null, missing: [], accessible: false, reason: (e as Error).message };
    }
  });
  if (!r.accessible) return res({ check_id: 'migrations_applied', group: 'technical', status: 'skip', message: 'Журнал миграций недоступен из этого контура — состояние «не проверено»', evidence: { reason: r.reason } }, d);
  if (r.missing.length === 0) return res({ check_id: 'migrations_applied', group: 'technical', status: 'pass', message: `Все ${r.files} миграций применены`, evidence: { files: r.files, applied: r.applied } }, d);
  return res({ check_id: 'migrations_applied', group: 'technical', status: 'fail', severity: 'critical', module: 'db', message: `Не применены миграции: ${r.missing.join(', ')}`, evidence: { missing: r.missing }, repro: 'npm run db:migrate' }, d);
};

const checkWorkerHeartbeat: CheckFn = async () => {
  // Задержка = только события в статусе pending/processing (реальный бэклог);
  // dead-события (получатели удалены) и уже доставленные в возраст не попадают,
  // иначе кластер старых dead-событий рисовал «Outbox стоит N часов» при пустой очереди.
  const { r, d } = await ms(() => queryOne<{ pending: string; in_flight: string; dead: string; oldest_sec: string | null }>(
    "select count(*) filter (where status = 'pending')::text as pending, count(*) filter (where status = 'processing')::text as in_flight, count(*) filter (where status = 'dead')::text as dead, coalesce(round(extract(epoch from (now() - min(created_at))))::text, null) as oldest_sec from public.outbox_events where status in ('pending','processing')"
  ));
  const pending = Number(r?.pending ?? 0);
  const inFlight = Number(r?.in_flight ?? 0);
  const dead = Number(r?.dead ?? 0);
  if (pending === 0 && inFlight === 0) return res({ check_id: 'worker_heartbeat', group: 'technical', status: 'pass', message: dead ? `Очередь пуста; ${dead} событий помечены dead (получатели удалены) — корректно` : 'Очередь событий пуста', evidence: { pending, in_flight: inFlight, dead } }, d);
  if (pending === 0 && inFlight > 0) return res({ check_id: 'worker_heartbeat', group: 'technical', status: 'pass', message: `Воркер обрабатывает события сейчас (в работе: ${inFlight})`, evidence: { pending, in_flight: inFlight, dead } }, d);
  const oldest = Number(r?.oldest_sec ?? 0);
  if (oldest < 600) return res({ check_id: 'worker_heartbeat', group: 'technical', status: 'pass', message: `Outbox-воркер забирает события (незабранных: ${pending}, старейшее ${oldest} с)`, evidence: { pending, oldest_sec: oldest } }, d);
  if (oldest < 3600) return res({ check_id: 'worker_heartbeat', group: 'technical', status: 'warn', severity: 'major', module: 'worker', message: `Outbox не обрабатывается ${Math.round(oldest / 60)} мин — уведомления задерживаются`, evidence: { pending, oldest_sec: oldest }, repro: 'npm run start:worker' }, d);
  return res({ check_id: 'worker_heartbeat', group: 'technical', status: 'fail', severity: 'major', module: 'worker', message: `Outbox стоит ${Math.round(oldest / 60)} мин (${pending} событий)`, evidence: { pending, oldest_sec: oldest }, repro: 'npm run start:worker' }, d);
};

// Чат поддержки живёт в отдельном процессе (services/chat, :3030, публикуется через /socket.io).
// Без него /support для авторизованных не работает, а остальные health-проверки этого не видят:
// /api/health показывает лишь «feature configured», GET / остаётся 200. Проверяем реальный
// handshake socket.io через gateway — как это делает браузер.
const checkChatService: CheckFn = async () => {
  const { r, d } = await ms(() => get('/socket.io/?EIO=4&transport=polling'));
  const handshake = r.status === 200 && r.body.trimStart().startsWith('0{');
  if (handshake) return res({ check_id: 'chat_service', group: 'technical', status: 'pass', message: `Chat-сервис отвечает (socket.io handshake, ${r.ms} мс)`, evidence: { status: r.status, ms: r.ms } }, d);
  if (r.status >= 500) return res({ check_id: 'chat_service', group: 'technical', status: 'fail', severity: 'major', module: 'chat', message: `Chat-сервис не отвечает: gateway вернул ${r.status} — поддержка недоступна`, evidence: { status: r.status, body: r.body.slice(0, 200) }, repro: 'node services/chat/index.mjs (CHAT_PORT=3030)' }, d);
  return res({ check_id: 'chat_service', group: 'technical', status: 'warn', message: `Chat-сервис ответил нестандартно: ${r.status} (ожидается handshake socket.io)`, evidence: { status: r.status, body: r.body.slice(0, 120) }, repro: 'node services/chat/index.mjs (CHAT_PORT=3030)' }, d);
};

const CRITICAL_TABLES = ['orders', 'order_items', 'order_proposals', 'direct_settlements', 'reviews', 'profiles', 'favorites', 'media'];
const checkRlsEnabled: CheckFn = async () => {
  const { r, d } = await ms(() => query<{ tablename: string; rowsecurity: boolean }>(
    `select tablename, rowsecurity from pg_tables where schemaname='public' and tablename = any($1)`, [CRITICAL_TABLES]
  ));
  const missing = r.filter((x) => !x.rowsecurity).map((x) => x.tablename);
  const absent = CRITICAL_TABLES.filter((t) => !r.some((x) => x.tablename === t));
  if (missing.length === 0 && absent.length === 0) return res({ check_id: 'rls_enabled', group: 'security', status: 'pass', message: `RLS включён на ${CRITICAL_TABLES.length} критических таблицах`, evidence: { checked: CRITICAL_TABLES } }, d);
  return res({ check_id: 'rls_enabled', group: 'security', status: 'fail', severity: 'critical', module: 'security', message: `RLS не включён: ${missing.join(', ') || '—'}; таблицы не найдены: ${absent.join(', ') || '—'}`, evidence: { rows: r } }, d);
};

// ---------- согласованность UI/API/БД ----------
const checkPriceIntegrity: CheckFn = async () => {
  const { r, d } = await ms(() => query<{ id: string; status: string; total_minor: string; items_sum: string; age_days: string }>(
    `select o.id, o.status, o.total_minor::text, coalesce(sum(oi.total_minor),0)::text as items_sum,
            round(extract(epoch from (now() - o.created_at)) / 86400)::text as age_days
     from public.orders o left join public.order_items oi on oi.order_id = o.id
     where o.kind = 'cart' and o.status <> 'requested'
     group by o.id, o.status, o.total_minor, o.created_at order by o.created_at desc limit 20`
  ));
  // Для товарного заказа сумма заказа обязана равняться сумме позиций (конституция §3).
  // Услуговые заявки не проверяются здесь: их цена — результат согласования предложения.
  const bad = r.filter((x) => Number(x.total_minor) !== Number(x.items_sum));
  const fresh = bad.filter((x) => Number(x.age_days) <= 7);
  if (bad.length === 0) return res({ check_id: 'price_integrity', group: 'consistency', status: 'pass', message: `Суммы ${r.length} последних товарных заказов совпадают с составом позиций`, evidence: { checked: r.length } }, d);
  if (fresh.length === 0) {
    return res({ check_id: 'price_integrity', group: 'consistency', status: 'warn', severity: 'major', module: 'orders/pricing',
      message: `Исторические расхождения (старше 7 дней): ${bad.length} из ${r.length} — актуальной регрессии не зафиксировано`,
      evidence: { bad: bad.map((x) => ({ id: x.id.slice(0, 8), status: x.status, total: x.total_minor, items: x.items_sum, age_days: x.age_days })) },
      repro: 'SQL: select id,total_minor from orders where kind=cart; сравнить с sum(order_items.total_minor)' }, d);
  }
  return res({ check_id: 'price_integrity', group: 'consistency', status: 'fail', severity: 'critical', module: 'orders/pricing', message: `Расхождение суммы заказа и позиций: ${fresh.length} свежих из ${bad.length} всех`, evidence: { bad: bad.map((x) => ({ id: x.id.slice(0, 8), status: x.status, total: x.total_minor, items: x.items_sum, age_days: x.age_days })) }, repro: 'POST /api/orders с qty>1 и сверка total' }, d);
};

const checkSettlementMatch: CheckFn = async () => {
  const { r, d } = await ms(() => query<{ id: string; amount_minor: string; total_minor: string }>(
    `select s.id, s.amount_minor::text, o.total_minor::text
     from public.direct_settlements s join public.orders o on o.id = s.order_id
     where s.status in ('reported','confirmed')`
  ));
  const bad = r.filter((x) => Number(x.amount_minor) !== Number(x.total_minor));
  if (bad.length === 0) return res({ check_id: 'settlement_match', group: 'consistency', status: 'pass', message: `Суммы прямых расчётов соответствуют заказам (${r.length})`, evidence: { checked: r.length } }, d);
  return res({ check_id: 'settlement_match', group: 'consistency', status: 'fail', severity: 'critical', module: 'payments', message: `Сумма расчёта не равна сумме заказа: ${bad.length}`, evidence: { bad } }, d);
};

const EXPECTED_TRUE: readonly (readonly [string, string])[] = [
  ['new', 'awaiting_payment'], ['awaiting_payment', 'payment_reported'], ['payment_reported', 'payment_confirmed'],
  ['payment_confirmed', 'in_progress'], ['in_progress', 'ready'], ['ready', 'delivering'], ['delivering', 'completed'],
];
const EXPECTED_FALSE: readonly (readonly [string, string])[] = [
  ['requested', 'completed'], ['negotiating', 'completed'], ['new', 'completed'], ['payment_reported', 'in_progress'],
  ['ready', 'payment_reported'], ['completed', 'in_progress'],
];
const checkTransitionMatrix: CheckFn = async () => {
  const { r, d } = await ms(async () => {
    const q = async (from: string, to: string) => {
      const row = await queryOne<{ v: boolean }>('select public.order_transition_allowed($1,$2) as v', [from, to]);
      return Boolean(row?.v);
    };
    const trues = [] as string[];
    const falses = [] as string[];
    for (const pair of EXPECTED_TRUE) { const [f, t] = pair; if (!(await q(f, t))) trues.push(`${f}→${t}`); }
    for (const pair of EXPECTED_FALSE) { const [f, t] = pair; if (await q(f, t)) falses.push(`${f}→${t}`); }
    return { trues, falses };
  });
  if (r.trues.length === 0 && r.falses.length === 0) return res({ check_id: 'transition_matrix', group: 'consistency', status: 'pass', message: 'Матрица переходов статусов соответствует ожиданиям', evidence: { expected_true: EXPECTED_TRUE.length, expected_false: EXPECTED_FALSE.length } }, d);
  return res({ check_id: 'transition_matrix', group: 'consistency', status: 'fail', severity: 'critical', module: 'orders', message: `Матрица переходов расходится: лишние ${r.falses.join(', ') || '—'}; отсутствуют ${r.trues.join(', ') || '—'}`, evidence: { ...r, expected_true: EXPECTED_TRUE, expected_false: EXPECTED_FALSE } }, d);
};

const checkServerSidePricing: CheckFn = async () => {
  const { r, d } = await ms(async () => {
    const src = readFileSync(join(PROJECT_ROOT, 'src', 'app', 'api', 'orders', 'route.ts'), 'utf8');
    const acceptClientTotal = /body\??\.total_minor|body\??\.total_rub/.test(src);
    const hasServerCalc = /computeTotals|parseAmountToMinorRub|unit_price_minor|price_minor/.test(src);
    return { acceptClientTotal, hasServerCalc };
  });
  if (!r.acceptClientTotal && r.hasServerCalc) return res({ check_id: 'server_side_pricing', group: 'consistency', status: 'pass', message: 'Цена заказа считается сервером; поле total из запроса не принимается', evidence: { api: 'src/app/api/orders/route.ts' } }, d);
  return res({ check_id: 'server_side_pricing', group: 'consistency', status: 'fail', severity: 'critical', module: 'orders', message: 'API принимает клиентскую сумму или не считает цену на сервере', evidence: r, repro: 'POST /api/orders с подменённым total_minor' }, d);
};

// ---------- бизнес-процессы: одноразовые детерминированные пробы ----------
async function loginProbe(email: string): Promise<{ cookie: string; csrf: string }> {
  const c0 = await fetch(`${BASE_URL}/api/csrf`, { headers: { Origin: BASE_URL } });
  const jar = new Map<string, string>();
  for (const s of c0.headers.getSetCookie?.() ?? []) { const p = String(s.split(';')[0]); const i = p.indexOf('='); if (i > 0) jar.set(p.slice(0, i), p.slice(i + 1)); }
  // Лимит входов считается по IP (скользящее окно). Пробы идут пакетами — 429 повторяем с паузой,
  // иначе мониторинг краснеет из-за соседних проверок, а не из-за реального дефекта.
  let lr: Response | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    lr = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; '), origin: BASE_URL, 'x-csrf-token': jar.get('conditera-csrf') ?? '' },
      body: JSON.stringify({ email, password: 'Demo1234!' }),
    });
    if (lr.status !== 429) break;
    await new Promise((r) => setTimeout(r, 8000));
  }
  if (!lr!.ok) throw new Error(`login ${email} → ${lr!.status}`);
  for (const s of lr!.headers.getSetCookie?.() ?? []) { const p = String(s.split(';')[0]); const i = p.indexOf('='); if (i > 0) jar.set(p.slice(0, i), p.slice(i + 1)); }
  return { cookie: [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; '), csrf: jar.get('conditera-csrf') ?? '' };
}
async function probeApi(s: { cookie: string; csrf: string }, method: string, path: string, body?: unknown) {
  const r = await fetch(`${BASE_URL}${path}`, { method, headers: { 'content-type': 'application/json', cookie: s.cookie, origin: BASE_URL, 'x-csrf-token': s.csrf }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10000) });
  return { status: r.status, body: await r.json().catch(() => null) };
}
async function cleanupOrder(id: string) {
  for (const sql of [
    'delete from public.reviews where order_id = $1', 'delete from public.order_proposals where order_id = $1',
    'delete from public.direct_settlements where order_id = $1', 'delete from public.order_status_history where order_id = $1',
    'delete from public.financial_ledger_entries where order_id = $1', 'delete from public.loyalty_transactions where order_id = $1',
    'delete from public.order_items where order_id = $1', 'delete from public.orders where id = $1',
  ]) await query(sql, [id]);
}

const checkFlowInvalidTransition: CheckFn = async () => {
  const { r, d } = await ms(async () => {
    const client = await loginProbe('client@conditera.ru');
    // Кондитер-владелец: продукт и его исполнитель определяются динамически (каталог расширяется)
    // Владелец — ТОЛЬКО сид-кондитер с известным паролем (Demo1234!): e2e-прогоны создают
    // продавцов с случайными паролями и товарами; недетерминированный limit 1 без ORDER BY
    // ловил их и краснел на 401. Детерминированно: studio/anna, старейший активный товар.
    const owner = (await query<{ email: string }>(
      `select u.email from public.products p join public.profiles pr on pr.id = p.conditer_id join auth.users u on u.id = pr.id
       where p.kind = 'good' and p.is_active and p.moderation_state = 'approved'
         and u.email in ('studio@conditera.ru','anna@conditera.ru')
       order by p.created_at asc limit 1`
    ))[0];
    if (!owner) return { error: 'в каталоге нет одобренных изделий', oid: null, jump: null };
    const conditer = await loginProbe(owner.email);
    const prod = (await query<{ id: string }>(`select p.id from public.products p join public.profiles pr on pr.id = p.conditer_id join auth.users u on u.id = pr.id where u.email = $1 and p.kind = 'good' order by p.created_at asc limit 1`, [owner.email]))[0];
    if (!prod) return { error: 'не найдено изделие владельца', oid: null, jump: null };
    const created = await probeApi(client, 'POST', '/api/orders', {
      items: [{ productId: prod.id, qty: 1 }],
      contact_name: 'Health Probe', contact_phone: '+7 000 000-00-00', delivery_method: 'pickup',
      idempotency_key: `health-${crypto.randomUUID()}`,
    });
    const oid = created.body?.data?.order_id as string | undefined;
    if (!oid) return { error: `создание заказа: ${created.status}`, oid: null, jump: null };
    const jump = await probeApi(conditer, 'POST', `/api/orders/${oid}/status`, { status: 'completed' });
    await cleanupOrder(oid);
    return { error: null, oid: oid.slice(0, 8), jump: jump.status };
  });
  if (r.error) return res({ check_id: 'flow_invalid_transition', group: 'flow', status: 'warn', message: `Проба не выполнена: ${r.error}`, evidence: r }, d);
  const okJump = r.jump === 409;
  return res({
    check_id: 'flow_invalid_transition', group: 'flow', status: okJump ? 'pass' : 'fail',
    severity: okJump ? undefined : 'critical', module: 'orders',
    message: okJump ? 'Недопустимый переход (new→completed) отклонён сервером (409)' : `Недопустимый переход вернул ${r.jump} вместо 409`,
    evidence: r, repro: 'создать заказ и отправить status=completed минуя оплату',
  }, d);
};

const checkFlowVisibility: CheckFn = async () => {
  const { r, d } = await ms(async () => {
    const client = await loginProbe('client@conditera.ru');
    const ownerRow = (await query<{ email: string }>(
      `select u.email from public.products p join public.profiles pr on pr.id = p.conditer_id join auth.users u on u.id = pr.id
       where p.kind = 'good' and p.is_active and p.moderation_state = 'approved'
         and u.email in ('studio@conditera.ru','anna@conditera.ru')
       order by p.created_at asc limit 1`
    ))[0];
    if (!ownerRow) return { error: 'в каталоге нет одобренных изделий', oid: null, owner: null, foreign: null };
    // Второй участник пробы — второй сид-кондитер (известный пароль, детерминированный выбор)
    const foreignRow = (await query<{ email: string }>(
      `select u.email from auth.users u join public.user_roles ur on ur.user_id = u.id join public.roles rl on rl.id = ur.role_id
       where rl.slug = 'conditer' and u.email in ('studio@conditera.ru','anna@conditera.ru') and u.email <> $1
       order by u.email limit 1`, [ownerRow.email]
    ))[0];
    if (!foreignRow) return { error: 'нет второго кондитера для пробы', oid: null, owner: null, foreign: null };
    const conditer = await loginProbe(ownerRow.email);
    const other = await loginProbe(foreignRow.email);
    const prod = (await query<{ id: string }>(`select p.id from public.products p join public.profiles pr on pr.id = p.conditer_id join auth.users u on u.id = pr.id where u.email = $1 and p.kind = 'good' order by p.created_at asc limit 1`, [ownerRow.email]))[0];
    if (!prod) return { error: 'не найдено изделие владельца', oid: null, owner: null, foreign: null };
    const created = await probeApi(client, 'POST', '/api/orders', {
      items: [{ productId: prod.id, qty: 1 }],
      contact_name: 'Health Probe', contact_phone: '+7 000 000-00-00', delivery_method: 'pickup',
      idempotency_key: `health-${crypto.randomUUID()}`,
    });
    const oid = created.body?.data?.order_id as string | undefined;
    if (!oid) return { error: `создание заказа: ${created.status}`, oid: null, owner: null, foreign: null };
    const ownerList = await probeApi(conditer, 'GET', '/api/orders');
    const foreignList = await probeApi(other, 'GET', '/api/orders');
    const ids = (list: { body: { data?: { orders?: { id: string }[] | unknown[] } } } | null) => JSON.stringify(list?.body?.data ?? {}).includes(oid);
    const ownerSees = ids(ownerList);
    const foreignSees = ids(foreignList);
    await cleanupOrder(oid);
    return { error: null, oid: oid.slice(0, 8), owner_sees: ownerSees, foreign_sees: foreignSees };
  });
  if (r.error) return res({ check_id: 'flow_order_visibility', group: 'flow', status: 'warn', message: `Проба не выполнена: ${r.error}`, evidence: r }, d);
  const okVis = r.owner_sees === true && r.foreign_sees === false;
  return res({
    check_id: 'flow_order_visibility', group: 'flow', status: okVis ? 'pass' : 'fail',
    severity: okVis ? undefined : 'critical', module: 'security',
    message: okVis ? 'Заказ виден исполнителю и отсутствует в списке постороннего кондитера' : `Изоляция нарушена: владелец видит=${r.owner_sees}, посторонний видит=${r.foreign_sees}`,
    evidence: r, repro: 'GET /api/orders под другим кондитером',
  }, d);
};

const checkFlowLifecycle: CheckFn = async () => {
  const { r, d } = await ms(async () => {
    const auditScript = ['scripts', 'lifecycle-audit.mjs'].reduce((a, b) => `${a}/${b}`); // вычисляемый путь: сборщик не резолвит его статически
    const proc = spawnSync('node', [auditScript], { cwd: PROJECT_ROOT, encoding: 'utf8', timeout: 240_000 });
    return { code: proc.status, tail: ((proc.stderr || '') + (proc.stdout || '')).slice(-400) };
  });
  if (r.code === 0) return res({ check_id: 'flow_lifecycle', group: 'flow', status: 'pass', message: 'Полный жизненный цикл (17 этапов) пройден независимым прогоном', evidence: { script: 'scripts/lifecycle-audit.mjs', exit: 0 } }, d);
  return res({ check_id: 'flow_lifecycle', group: 'flow', status: 'fail', severity: 'critical', module: 'orders', message: 'Полный сценарий жизненного цикла упал — см. lifecycle-audit', evidence: r, repro: 'npm run test:flow' }, d);
};

// ---------- безопасность ----------
const checkAuthRequired: CheckFn = async () => {
  const { r, d } = await ms(() => get('/api/admin/users'));
  if (r.status === 401 || r.status === 403) return res({ check_id: 'auth_required', group: 'security', status: 'pass', message: `Админ-API без сессии закрыт (${r.status})`, evidence: { status: r.status } }, d);
  return res({ check_id: 'auth_required', group: 'security', status: 'fail', severity: 'critical', module: 'security', message: `Админ-API отвечает без авторизации: ${r.status}`, evidence: { status: r.status, body: r.body.slice(0, 200) } }, d);
};

const checkSecretsInRepo: CheckFn = async () => {
  const { r, d } = await ms(async () => {
    const patterns = [/github_pat_[A-Za-z0-9_]{20,}/, /ghp_[A-Za-z0-9]{20,}/, /sk-[A-Za-z0-9]{20,}/, /-----BEGIN (RSA|EC|OPENSSH) PRIVATE KEY-----/];
    const hits: { file: string }[] = [];
    const skipDirs = ['node_modules', '.next', 'runtime', '.git', 'test-results', 'playwright-report', '.zcode-site'];
    const walk = (dir: string, depth: number) => {
      if (depth > 4) return;
      for (const name of readdirSync(dir)) {
        if (skipDirs.includes(name) || name.startsWith('.env')) continue;
        const p = join(dir, name);
        const st = statSync(p);
        if (st.isDirectory()) walk(p, depth + 1);
        else if (/\.(ts|tsx|mjs|cjs|js|sql|md|json|yml|yaml|sh)$/.test(name) && st.size < 2_000_000) {
          const text = readFileSync(p, 'utf8');
          if (patterns.some((re) => re.test(text))) hits.push({ file: p.replace(`${PROJECT_ROOT}/`, '') });
        }
      }
    };
    walk(PROJECT_ROOT, 0);
    return { hits };
  });
  if (r.hits.length === 0) return res({ check_id: 'secrets_in_repo', group: 'security', status: 'pass', message: 'Явных секретов в исходниках не найдено', evidence: { scanned: 'исходники, 4 уровня' } }, d);
  return res({ check_id: 'secrets_in_repo', group: 'security', status: 'fail', severity: 'critical', module: 'security', message: `Найдены секреты в файлах: ${r.hits.map((h) => h.file).join(', ')}`, evidence: r }, d);
};

const checkRegisterRateLimit: CheckFn = async () => {
  const { r, d } = await ms(async () => {
    const multiplier = Math.max(1, Number(process.env.CONDITERA_RATE_LIMIT_MULTIPLIER) || 1);
    const c0 = await fetch(`${BASE_URL}/api/csrf`, { headers: { origin: BASE_URL }, signal: AbortSignal.timeout(8000) });
    const t0 = /conditera-csrf=([^;]+)/.exec(c0.headers.getSetCookie?.().join('; ') ?? '')?.[1] ?? '';
    const codes: number[] = [];
    for (let i = 0; i < 12 * multiplier + 5; i++) {
      const rr = await fetch(`${BASE_URL}/api/auth/register`, { method: 'POST', signal: AbortSignal.timeout(8000), headers: { 'content-type': 'application/json', cookie: `conditera-csrf=${t0}`, 'x-csrf-token': t0, origin: BASE_URL }, body: JSON.stringify({ email: `hc-rl-${crypto.randomUUID().slice(0, 8)}@x.ru`, password: 'RateLimit123!', display_name: 'HC' }) });
      codes.push(rr.status);
    }
    // Cleanup выполняется суперпользовательским соединением: у conditera_app нет прав
    // на служебные таблицы (audit_log и др.) — это осознанная граница, а не поломка.
    let cleaned = false;
    let cleanErr = '';
    try {
      const { Client } = await import('pg');
      const c = new Client({ host: process.env.PGHOST || '127.0.0.1', port: Number(process.env.PGPORT || 5432), user: process.env.PGSUPERUSER || 'postgres', database: process.env.PGDATABASE || 'conditera' });
      await c.connect();
      await c.query(`do $hcrl$
      declare r record;
      begin
        for r in select conrelid::regclass::text as tbl,
                        (select a.attname from unnest(conkey) k join pg_attribute a on a.attrelid = conrelid and a.attnum = k limit 1) as col
                 from pg_constraint where confrelid = 'auth.users'::regclass and contype = 'f' and confdeltype in ('a','n') loop
          begin
            execute format('delete from %s where %I in (select id from auth.users where email like %L)', r.tbl, r.col, 'hc-rl-%');
          exception when others then null;
          end;
        end loop;
      end $hcrl$;
      delete from auth.users where email like 'hc-rl-%';`);
      await c.end();
      cleaned = true;
    } catch (e) { cleaned = false; cleanErr = e instanceof Error ? e.message : String(e); }
    return { codes, multiplier, cleaned, cleanErr };
  });
  if (r.codes.includes(429) && r.cleaned) return res({ check_id: 'register_rate_limit', group: 'security', status: 'pass', message: `Лимит регистрации работает (429 присутствует при ×${r.multiplier}); тестовые пользователи удалены`, evidence: { codes: r.codes.slice(0, 20) } }, d);
  if (r.codes.includes(429)) return res({ check_id: 'register_rate_limit', group: 'security', status: 'warn', message: `Лимит регистрации работает, но очистка тестовых пользователей не удалась — в БД остаются hc-rl-* записи`, severity: 'minor', module: 'security', evidence: { codes: r.codes.slice(0, 20), clean_err: r.cleanErr }, repro: 'delete from public.audit_log where actor_user_id in (select id from auth.users where email like \'hc-rl-%\'); delete from auth.users where email like \'hc-rl-%\'' }, d);
  return res({ check_id: 'register_rate_limit', group: 'security', status: 'fail', severity: 'major', module: 'security', message: 'Лимит регистрации не сработал ни разу', evidence: { codes: r.codes } }, d);
};

// ---------- производительность ----------
const checkPerfHome: CheckFn = async () => {
  const { r, d } = await ms(() => get('/'));
  if (r.status === 200 && r.ms < 2000) return res({ check_id: 'perf_home', group: 'performance', status: 'pass', message: `Главная отвечает за ${r.ms} мс`, evidence: { ms: r.ms } }, d);
  if (r.status === 200) return res({ check_id: 'perf_home', group: 'performance', status: 'warn', message: `Главная медленно: ${r.ms} мс`, evidence: { ms: r.ms } }, d);
  return res({ check_id: 'perf_home', group: 'performance', status: 'fail', message: `Главная недоступна: ${r.status}` }, d);
};

// ---------- reverse proxy, Socket.IO и статика (фактическая работоспособность, не только порт) ----------
const CHAT_URL = process.env.CHAT_URL || 'http://127.0.0.1:3030';

const checkSocketHandshake: CheckFn = async () => {
  const { r, d } = await ms(async () => {
    const t0 = Date.now();
    const resp = await fetch(`${CHAT_URL}/socket.io/?EIO=4&transport=polling`, { signal: AbortSignal.timeout(6000) });
    const body = await resp.text().catch(() => '');
    return { status: resp.status, body, ms: Date.now() - t0 };
  });
  let sid: string | null = null;
  try { sid = (JSON.parse(r.body.slice(r.body.indexOf('{'))) as { sid?: string }).sid ?? null; } catch { /* не JSON — ниже fail */ }
  if (r.status === 200 && sid) return res({ check_id: 'socket_handshake', group: 'technical', status: 'pass', message: `Socket.IO handshake через chat-сервис (${r.ms} мс, sid получен)`, evidence: { status: r.status, ms: r.ms, sid: sid.slice(0, 6) + '…' } }, d);
  if (r.status === 0) return res({ check_id: 'socket_handshake', group: 'technical', status: 'fail', severity: 'major', module: 'chat', message: 'chat-сервис не отвечает на handshake (Socket.IO неработоспособен при живом процессе)', evidence: { chat_url: CHAT_URL } }, d);
  return res({ check_id: 'socket_handshake', group: 'technical', status: 'fail', severity: 'major', module: 'chat', message: `Handshake не удался: HTTP ${r.status}`, evidence: { status: r.status, body: r.body.slice(0, 200) } }, d);
};

const checkSocketProxy: CheckFn = async () => {
  const { r, d } = await ms(() => get('/socket.io/?EIO=4&transport=polling'));
  let sid: string | null = null;
  try { sid = (JSON.parse(r.body.slice(r.body.indexOf('{'))) as { sid?: string }).sid ?? null; } catch { /* ниже по статусу */ }
  if (r.status === 200 && sid) return res({ check_id: 'socket_proxy', group: 'technical', status: 'pass', message: 'Socket.IO доступен через маршрут приложения (reverse proxy /socket.io)', evidence: { status: r.status, ms: r.ms } }, d);
  return res({ check_id: 'socket_proxy', group: 'technical', status: 'fail', severity: 'major', module: 'proxy', message: `Маршрут /socket.io через приложение не работает: HTTP ${r.status}`, evidence: { status: r.status }, repro: 'curl "http://127.0.0.1:3000/socket.io/?EIO=4&transport=polling"' }, d);
};

const checkStaticAssets: CheckFn = async () => {
  const { r, d } = await ms(async () => {
    const home = await get('/');
    const m = home.body.match(/\/_next\/static\/[^"']+\.(?:js|css)/);
    if (!m) return { status: 0, asset: null, ct: '', ms: home.ms };
    const asset = m[0];
    const t0 = Date.now();
    const resp = await fetch(`${BASE_URL}${asset}`, { signal: AbortSignal.timeout(8000) });
    return { status: resp.status, asset, ct: resp.headers.get('content-type') ?? '', ms: Date.now() - t0 };
  });
  if (r.status === 200 && r.asset && r.ct) return res({ check_id: 'static_assets', group: 'technical', status: 'pass', message: 'Статические ресурсы отдаются корректно', evidence: { asset: r.asset.slice(-48), status: r.status, content_type: r.ct.split(';')[0], ms: r.ms } }, d);
  if (!r.asset) return res({ check_id: 'static_assets', group: 'technical', status: 'fail', severity: 'major', module: 'app', message: 'В HTML главной не найден ни один /_next/static ресурс — сборка повреждена', evidence: {} }, d);
  return res({ check_id: 'static_assets', group: 'technical', status: 'fail', severity: 'major', module: 'app', message: `Статический ресурс отдаётся с ошибкой: HTTP ${r.status}`, evidence: { asset: r.asset, status: r.status } }, d);
};

// ---------- внешние интеграции (честные статусы: не настроен ≠ неисправен) ----------
const checkExternalIntegrations: CheckFn = async () => {
  const net = await import('node:net');
  const tcpUp = (host: string, port: number) => new Promise<boolean>((ok) => {
    const s = net.connect({ host, port, timeout: 4000 });
    s.on('connect', () => { s.destroy(); ok(true); });
    s.on('timeout', () => { s.destroy(); ok(false); });
    s.on('error', () => ok(false));
  });
  const { r: items, d } = await ms(async () => {
    const out: { name: string; state: string; detail: string }[] = [];
    const smtpHost = process.env.SMTP_HOST;
    if (smtpHost) {
      const up = await tcpUp(smtpHost, Number(process.env.SMTP_PORT || 587));
      out.push({ name: 'smtp', state: up ? 'pass' : 'fail', detail: `${smtpHost}:${process.env.SMTP_PORT || 587} ${up ? 'доступен' : 'недоступен'}` });
    } else out.push({ name: 'smtp', state: 'skip', detail: 'не настроен (email-канал отключён)' });
    if (process.env.TELEGRAM_BOT_TOKEN) {
      try {
        const resp = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/getMe`, { signal: AbortSignal.timeout(6000) });
        out.push({ name: 'telegram', state: resp.ok ? 'pass' : 'fail', detail: `getMe → ${resp.status}` });
      } catch { out.push({ name: 'telegram', state: 'fail', detail: 'api.telegram.org недоступен' }); }
    } else out.push({ name: 'telegram', state: 'skip', detail: 'не настроен (бот в dry-run: dev_replies)' });
    for (const [name, hostVar, host] of [['yandex', 'YANDEX_CLIENT_ID', 'oauth.yandex.ru'], ['vk', 'VK_CLIENT_ID', 'id.vk.com'], ['google', 'GOOGLE_CLIENT_ID', 'accounts.google.com']] as const) {
      if (process.env[hostVar]) {
        const up = await tcpUp(host, 443);
        out.push({ name, state: up ? 'pass' : 'fail', detail: `${host} ${up ? 'доступен' : 'недоступен'}` });
      } else out.push({ name, state: 'skip', detail: 'OAuth не настроен (вход по паролю работает)' });
    }
    return out;
  });
  const failures = items.filter((i) => i.state === 'fail');
  if (failures.length) return res({ check_id: 'external_integrations', group: 'external', status: 'fail', severity: 'major', module: 'integrations', message: `Внешние интеграции недоступны: ${failures.map((f) => f.name).join(', ')}`, evidence: { items } }, d);
  if (items.every((i) => i.state === 'skip')) return res({ check_id: 'external_integrations', group: 'external', status: 'skip', message: 'Внешние интеграции не настроены — работает без них (не зелёный статус)', evidence: { items } }, d);
  return res({ check_id: 'external_integrations', group: 'external', status: 'pass', message: `Интеграции: ${items.filter((i) => i.state === 'pass').map((i) => i.name).join(', ')} доступны`, evidence: { items } }, d);
};

// ---------- ИИ-слой (честные состояния, не влияют на базовые проверки) ----------
const checkLocalLlm: CheckFn = async () => {
  const { r, d } = await ms(async () => {
    const cfg = (await queryOne<{ config: Record<string, string>; enabled: boolean }>("select config, enabled from health.adapter_config where kind='local_llm' and name='local-openai-compatible' limit 1"));
    if (!cfg || !cfg.enabled) return { configured: false, endpoint: null };
    const url = `${(cfg.config.endpoint ?? '').replace(/\/+$/, '')}/models`;
    const rr = await fetch(url, { signal: AbortSignal.timeout(3000) });
    return { configured: true, endpoint: url, status: rr.status };
  });
  if (!r.configured) return res({ check_id: 'ai_local_llm', group: 'ai', status: 'skip', message: 'Локальная модель не настроена (adapter_config disabled) — проверки работают без ИИ', evidence: { howto: 'docs/HEALTH-CENTER.md §Локальная модель' } }, d);
  const okLlm = r.status === 200;
  return res({ check_id: 'ai_local_llm', group: 'ai', status: okLlm ? 'pass' : 'warn', message: okLlm ? 'Локальная модель отвечает' : `Локальная модель недоступна (HTTP ${r.status}) — базовые проверки продолжают работать`, evidence: { endpoint: r.endpoint } }, d);
};

const checkAgentInbox: CheckFn = async () => {
  const { r, d } = await ms(async () => {
    const inbox = join(PROJECT_ROOT, 'project-health', 'agent-inbox');
    const pending = join(inbox, 'pending');
    const done = join(inbox, 'done');
    return { inbox: existsSync(inbox), pending: existsSync(pending), done: existsSync(done), protocol: existsSync(join(inbox, 'PROTOCOL.md')) };
  });
  if (r.inbox && r.pending && r.done && r.protocol) return res({ check_id: 'agent_inbox', group: 'ai', status: 'pass', message: 'Файловый обмен с агентом готов (pending/done + протокол)', evidence: r }, d);
  return res({ check_id: 'agent_inbox', group: 'ai', status: 'warn', message: 'Очередь агента не инициализирована', evidence: r, repro: 'создать project-health/agent-inbox (см. docs/HEALTH-CENTER.md)' }, d);
};

// ---------- реестр ----------
export const CHECKS: CheckDef[] = [
  { id: 'app_http', group: 'technical', title: 'Приложение отвечает', fn: checkAppHttp },
  { id: 'api_health', group: 'technical', title: 'API health-эндпоинт', fn: checkApiHealth },
  { id: 'db_connect', group: 'technical', title: 'PostgreSQL доступен', fn: checkDbConnect },
  { id: 'pg_extensions', group: 'technical', title: 'Расширения схемы', fn: checkPgExtensions },
  { id: 'migrations_applied', group: 'technical', title: 'Миграции применены', fn: checkMigrationsApplied },
  { id: 'worker_heartbeat', group: 'technical', title: 'Outbox-воркер жив', fn: checkWorkerHeartbeat },
  { id: 'chat_service', group: 'technical', title: 'Chat-сервис поддержки', fn: checkChatService },
  { id: 'transition_matrix', group: 'consistency', title: 'Матрица переходов статусов', fn: checkTransitionMatrix },
  { id: 'price_integrity', group: 'consistency', title: 'Сумма заказа = сумме позиций', fn: checkPriceIntegrity },
  { id: 'settlement_match', group: 'consistency', title: 'Суммы прямых расчётов', fn: checkSettlementMatch },
  { id: 'server_side_pricing', group: 'consistency', title: 'Цена считается сервером', fn: checkServerSidePricing },
  { id: 'rls_enabled', group: 'security', title: 'RLS на критических таблицах', fn: checkRlsEnabled },
  { id: 'auth_required', group: 'security', title: 'Админ-API закрыт без сессии', fn: checkAuthRequired },
  { id: 'register_rate_limit', group: 'security', title: 'Лимит регистрации', fn: checkRegisterRateLimit },
  { id: 'secrets_in_repo', group: 'security', title: 'Секреты не попали в репозиторий', fn: checkSecretsInRepo },
  { id: 'flow_invalid_transition', group: 'flow', title: 'Недопустимый переход отклоняется', fn: checkFlowInvalidTransition },
  { id: 'flow_order_visibility', group: 'flow', title: 'Заказ виден только сторонам', fn: checkFlowVisibility },
  { id: 'flow_lifecycle', group: 'flow', title: 'Полный жизненный цикл (lifecycle-audit)', heavy: true, fn: checkFlowLifecycle },
  { id: 'perf_home', group: 'performance', title: 'Скорость главной', fn: checkPerfHome },
  { id: 'socket_handshake', group: 'technical', title: 'Socket.IO handshake (фактический)', fn: checkSocketHandshake },
  { id: 'socket_proxy', group: 'technical', title: 'Socket.IO через reverse proxy', fn: checkSocketProxy },
  { id: 'static_assets', group: 'technical', title: 'Статические ресурсы (CSS/JS)', fn: checkStaticAssets },
  { id: 'external_integrations', group: 'external', title: 'Внешние интеграции (SMTP/Telegram/OAuth)', fn: checkExternalIntegrations },
  { id: 'ai_local_llm', group: 'ai', title: 'Локальная модель (честное состояние)', fn: checkLocalLlm },
  { id: 'agent_inbox', group: 'ai', title: 'Очередь агента готова', fn: checkAgentInbox },
];
