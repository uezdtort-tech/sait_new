// Целевые проверки прямого расчёта (payment/report + payment/confirm):
// guards статусов, идемпотентность, откат транзакции при рассинхроне, чужие стороны.
// Дополняет e2e-orders-flow (не заменяет): проверяет именно защитные ветки через реальный API.
// Usage: node scripts/test-payment-guards.mjs   (BASE_URL, .env.local читаются из проекта)
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
let failures = 0;
const ok = (m) => console.log(`  ✓ ${m}`);
const bad = (m) => { console.error(`  ✗ ${m}`); failures += 1; };
const check = (c, m) => (c ? ok(m) : bad(m));

const env = {};
for (const line of readFileSync(resolve(import.meta.dirname, '..', '.env.local'), 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m) env[m[1]] = m[2];
}

const pg = async (sql, params = []) => {
  const c = new Client({ connectionString: `postgresql://${env.PGSUPERUSER || 'postgres'}@${env.PGHOST || '127.0.0.1'}:${env.PGPORT || 5432}/${env.PGDATABASE || 'conditera'}` });
  await c.connect();
  const r = await c.query(sql, params);
  await c.end();
  return r.rows;
};

// Логин через реальный API: cookie-jar + CSRF (double-submit).
// Куки могут перезаписываться при логине — оставляем ПОСЛЕЕ значение каждого имени.
function jarFrom(setCookies) {
  const jar = new Map();
  for (const s of setCookies) {
    const [pair] = s.split(';');
    const idx = pair.indexOf('=');
    if (idx > 0) jar.set(pair.slice(0, idx), pair.slice(idx + 1));
  }
  return jar;
}

async function login(email) {
  const r = await fetch(`${BASE}/api/csrf`, { headers: { Origin: BASE } });
  const jar = jarFrom(r.headers.getSetCookie?.() ?? []);
  const lr = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; '), origin: BASE, 'x-csrf-token': jar.get('conditera-csrf') },
    body: JSON.stringify({ email, password: 'Demo1234!' }),
  });
  const body = await lr.json();
  if (!lr.ok || !body.ok) throw new Error(`login ${email} failed: ${lr.status}`);
  for (const s of lr.headers.getSetCookie?.() ?? []) {
    const [pair] = s.split(';');
    const idx = pair.indexOf('=');
    if (idx > 0) jar.set(pair.slice(0, idx), pair.slice(idx + 1));
  }
  return { cookie: [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; '), csrf: jar.get('conditera-csrf') };
}

async function api(session, method, path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie: session.cookie, origin: BASE, 'x-csrf-token': session.csrf },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, body: await r.json().catch(() => null) };
}

async function createOrder(client, productId, contact) {
  const r = await api(client, 'POST', '/api/orders', {
    items: [{ productId, qty: 1 }],
    contact_name: contact.name,
    contact_phone: contact.phone,
    delivery_method: 'pickup',
    idempotency_key: `guards-${crypto.randomUUID()}`,
  });
  if (!r.body?.ok) throw new Error(`order create failed: ${JSON.stringify(r.body)}`);
  return r.body.data.order_id;
}

const CLIENT = { name: 'Тест Guards', phone: '+7 000 000-00-00' };

async function main() {
  const client = await login('client@conditera.ru');
  // Кондитер определяется владельцем продукта. ВАЖНО: пароль логина — сид-константа
  // (Demo1234!), поэтому продукт берём только у сид-кондитеров — иначе на контуре с
  // самозарегистрированными продавцами (E2E-прогоны, staging) первый попавшийся товар
  // может принадлежать пользователю с другим паролем → 401 вместо проверок guards.
  const products = await pg(`select p.id, p.conditer_id, u.email as conditer_email from public.products p
    join public.profiles pr on pr.id = p.conditer_id join auth.users u on u.id = pr.id
    where p.kind='good' and p.is_active and p.moderation_state='approved'
      and u.email in ('anna@conditera.ru','studio@conditera.ru')
    order by p.created_at limit 1`);
  const conditerId = products[0].conditer_id;
  const conditer = await login(products[0].conditer_email);
  const otherConditer = await pg(
    `select u.id from auth.users u join public.user_roles ur on ur.user_id = u.id join public.roles r on r.id = ur.role_id
     where r.slug = 'conditer' and u.id <> $1 and u.email like '%@conditera.ru' limit 1`, [conditerId]);
  const created = [];

  // ---- Сценарий 1: переход и повторные вызовы (нормальный путь + гонки) ----
  const o1 = await createOrder(client, products[0].id, CLIENT);
  created.push(o1);
  const s1 = await api(conditer, 'POST', `/api/orders/${o1}/status`, { status: 'awaiting_payment' });
  if (!s1.body?.ok) console.error('[diag] awaiting_payment:', s1.status, JSON.stringify(s1.body).slice(0, 160));

  const rep1 = await api(client, 'POST', `/api/orders/${o1}/payment/report`, { comment: 'СБП 14:05, 1990.00 ₽' });
  if (!rep1.body?.ok) console.error('[diag] report:', rep1.status, JSON.stringify(rep1.body).slice(0, 160));
  check(rep1.status === 200 && rep1.body?.data?.status === 'payment_reported', 'заявление о переводе принято (200, payment_reported)');

  const rep2 = await api(client, 'POST', `/api/orders/${o1}/payment/report`, { comment: 'повтор того же заявления' });
  const hist = await pg(`select count(*)::int n from public.order_status_history where order_id=$1 and to_status='payment_reported'`, [o1]);
  check(rep2.status === 409 && rep2.body?.error?.code === 'ORDER_STATE_CONFLICT', `повторное заявление → честный 409 (${rep2.body?.error?.code})`);
  check(hist[0].n === 1, 'история перехода не задублирована (1 запись)');

  const conf1 = await api(conditer, 'POST', `/api/orders/${o1}/payment/confirm`, { note: 'поступление проверено' });
  check(conf1.status === 200 && conf1.body?.data?.status === 'payment_confirmed', 'подтверждение кондитером (200)');
  const st1 = await pg(`select (select status from public.orders where id=$1) os, (select status from public.direct_settlements where order_id=$1) ds`, [o1]);
  check(st1[0].os === 'payment_confirmed' && st1[0].ds === 'confirmed', 'БД: заказ payment_confirmed + расчёт confirmed атомарно');
  const ledger = await pg(`select count(*)::int n from public.financial_ledger_entries where order_id=$1 and account_code='external_direct_settlement'`, [o1]);
  check(ledger[0].n === 2, 'ledger: ровно 2 записи внешнего расчёта');
  const bonus = await pg(`select count(*)::int n from public.loyalty_transactions where order_id=$1 and idempotency_key='order-bonus:'||$1`, [o1]);
  check(bonus[0].n === 1, 'бонус начислен ровно один раз');

  const conf2 = await api(conditer, 'POST', `/api/orders/${o1}/payment/confirm`, {});
  check(conf2.status === 409 && ['ORDER_STATE_CONFLICT', 'SETTLEMENT_STATE_CONFLICT'].includes(conf2.body?.error?.code), `повторное подтверждение → честный 409 (${conf2.body?.error?.code}, current_state=${conf2.body?.error?.details?.current_state ?? 'n/a'})`);

  const foreign = otherConditer[0] ? await login((await pg(`select email from auth.users where id=$1`, [otherConditer[0].id]))[0].email) : null;
  if (foreign) {
    const confF = await api(foreign, 'POST', `/api/orders/${o1}/payment/confirm`, {});
    check(confF.status === 403 && confF.body?.error?.code === 'WRONG_PARTY', 'чужой кондитер → 403 WRONG_PARTY');
    const repF = await api(foreign, 'POST', `/api/orders/${o1}/payment/report`, { comment: 'чужой покупатель?' });
    check(repF.status === 403 || repF.status === 409, 'чужой пользователь не может заявить перевод (403)');
  } else {
    console.log('  – второй кондитер в seed не найден: кейс чужой стороны пропущен');
  }

  // ---- Сценарий 2: рассинхрон расчёта (регрессия главного дефекта) ----
  const o2 = await createOrder(client, products[0].id, CLIENT);
  created.push(o2);
  await api(conditer, 'POST', `/api/orders/${o2}/status`, { status: 'awaiting_payment' });
  await api(client, 'POST', `/api/orders/${o2}/payment/report`, { comment: 'СБП 14:10' });
  await pg(`update public.direct_settlements set status='awaiting_payment' where order_id=$1`, [o2]);
  const c2 = await api(conditer, 'POST', `/api/orders/${o2}/payment/confirm`, {});
  const st2 = await pg(`select (select status from public.orders where id=$1) os, (select status from public.direct_settlements where order_id=$1) ds, (select count(*)::int from public.order_status_history where order_id=$1 and to_status='payment_confirmed') h`, [o2]);
  check(c2.status === 409 && c2.body?.error?.code === 'SETTLEMENT_STATE_CONFLICT', `расчёт не в «reported» → 409 (${c2.body?.error?.code})`);
  check(st2[0].os === 'payment_reported' && st2[0].ds === 'awaiting_payment' && st2[0].h === 0, 'транзакция откатилась целиком: заказ и расчёт не изменены, история чиста');

  // ---- Сценарий 3: сумма расчёта ≠ сумме заказа ----
  await pg(`update public.direct_settlements set status='reported', amount_minor = amount_minor + 100 where order_id=$1`, [o2]);
  const c3 = await api(conditer, 'POST', `/api/orders/${o2}/payment/confirm`, {});
  const st3 = await pg(`select (select status from public.orders where id=$1) os, (select amount_minor from public.direct_settlements where order_id=$1) am`, [o2]);
  check(c3.status === 409 && c3.body?.error?.code === 'SETTLEMENT_AMOUNT_MISMATCH', `расхождение суммы → 409 (${c3.body?.error?.code})`);
  check(st3[0].os === 'payment_reported', 'заказ остался в payment_reported (ничего не подтверждено)');

  // ---- Сценарий 4: confirm до заявления покупателя (расчёт отсутствует) ----
  const o3 = await createOrder(client, products[0].id, CLIENT);
  created.push(o3);
  await api(conditer, 'POST', `/api/orders/${o3}/status`, { status: 'awaiting_payment' });
  const c4 = await api(conditer, 'POST', `/api/orders/${o3}/payment/confirm`, {});
  check(c4.status === 409 && c4.body?.error?.code === 'ORDER_STATE_CONFLICT', 'confirm до перехода в payment_reported → 409 ORDER_STATE_CONFLICT');

  // ---- Cleanup ----
  await pg(`delete from public.orders where id = any($1::uuid[])`, [created]);
  const left = await pg(`select count(*)::int n from public.orders where id = any($1::uuid[])`, [created]);
  check(left[0].n === 0, 'cleanup: тестовые заказы удалены');

  console.log(failures === 0 ? '[payment-guards] ВСЕ ПРОВЕРКИ ПРОЙДЕНЫ' : `[payment-guards] ПРОВАЛОВ: ${failures}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error('[payment-guards] crash:', e.message); process.exit(1); });
