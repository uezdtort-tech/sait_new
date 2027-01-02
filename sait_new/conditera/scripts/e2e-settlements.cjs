// Проверка истории расчётов (§7): полный цикл API → БД → обратное чтение.
// 1. Создаём заказ e2e-клиентом у сид-кондитера; 2. заявление о переводе; 3. подтверждение кондитером;
// 4. GET /settlements обеими сторонами: settlement + ledger честные; 5. чужой пользователь → 403;
// 6. UI: блок «История расчётов» рендерится в кабинете обеих сторон; 7. очистка.
const { chromium } = require('playwright');
const { adminConnString } = require('./runtime/db-conn.cjs');
const { Client } = require('pg');

const BASE = process.env.BASE || 'http://127.0.0.1:3000';
const stamp = Date.now();
const clientEmail = `settle-${stamp}@test.local`;
let failures = 0;
const ok = (m) => console.log(`  ✓ ${m}`);
const fail = (m) => { console.error(`  ✗ ${m}`); failures++; };
const check = (c, m) => (c ? ok(m) : fail(m));

async function getCsrf(headers = {}) {
  const res = await fetch(`${BASE}/api/csrf`, { headers });
  const sc = res.headers.get('set-cookie') ?? '';
  const csrf = /conditera-csrf=([^;]+)/.exec(sc)?.[1] ?? '';
  headers['cookie'] = `conditera-csrf=${csrf}`;
  headers['x-csrf-token'] = csrf;
  return headers;
}

async function registerApi(email) {
  const h = await getCsrf();
  const res = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...h },
    body: JSON.stringify({ email, password: 'Settle2026!', display_name: 'Сетл Тестов', role: 'client' }),
  });
  const body = await res.json();
  if (!body.ok) throw new Error(`register: ${JSON.stringify(body).slice(0, 150)}`);
  const sc = res.headers.get('set-cookie') ?? '';
  return { access: /conditera-access=([^;]+)/.exec(sc)?.[1] ?? '', csrf: h['x-csrf-token'] };
}

async function loginApi(email, password) {
  const h = await getCsrf();
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...h },
    body: JSON.stringify({ email, password }),
  });
  const body = await res.json();
  if (!body.ok) throw new Error(`login ${email}: ${JSON.stringify(body).slice(0, 150)}`);
  const sc = res.headers.get('set-cookie') ?? '';
  return { access: /conditera-access=([^;]+)/.exec(sc)?.[1] ?? '', csrf: h['x-csrf-token'] };
}

function api(auth, method, path, body) {
  return fetch(`${BASE}${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie: `conditera-access=${auth.access}; conditera-csrf=${auth.csrf}`, 'x-csrf-token': auth.csrf },
    body: body ? JSON.stringify(body) : undefined,
  });
}

(async () => {
  const pg = new Client({ connectionString: adminConnString() });
  await pg.connect();

  // §3: данные прерванных прошлых прогонов (пользователи settle-*) — наружу до начала сценария
  const { cleanupTestUsers } = require('./e2e-lib.cjs');
  const staleN = await cleanupTestUsers('settle-%');
  if (staleN > 0) console.log(`  [cleanup] данные прерванных прошлых прогонов удалены: ${staleN} пользоват.`);

  // 1. Заказ
  const client = await registerApi(clientEmail);
  const product = (await pg.query(`select id, conditer_id from public.products where conditer_id = '11111111-1111-4111-8111-111111111111' limit 1`)).rows[0];
  const created = await (await api(client, 'POST', '/api/orders', {
    items: [{ productId: product.id, qty: 1 }],
    idempotency_key: `settle-${stamp}`,
    delivery_method: 'pickup',
    contact_name: 'Сетл Тестов',
    contact_phone: '+7-900-000-00-00',
    payment_method_hint: 'sbp',
  })).json();
  check(created.ok === true, 'заказ создан');
  const orderId = created.data?.order_id;

  // Кондитер принимает заказ (new → awaiting_payment), иначе заявление о переводе невозможно
  const anna = await loginApi('anna@conditera.ru', 'Demo1234!');
  const accept = await (await api(anna, 'POST', `/api/orders/${orderId}/status`, { status: 'awaiting_payment' })).json();
  check(accept.ok === true, 'заказ принят кондитером (awaiting_payment)');

  // 2. Заявление о переводе покупателем
  const rep = await (await api(client, 'POST', `/api/orders/${orderId}/payment/report`, { comment: 'перевёл 10:15, СБП' })).json();
  check(rep.ok === true, 'заявление о переводе принято');

  // 3. Подтверждение кондитером
  const conf = await (await api(anna, 'POST', `/api/orders/${orderId}/payment/confirm`, { note: 'деньги получены' })).json();
  check(conf.ok === true, 'получение подтверждено кондитером');

  // 4. История расчётов — обе стороны
  const histC = await (await api(client, 'GET', `/api/orders/${orderId}/settlements`)).json();
  const histS = await (await api(anna, 'GET', `/api/orders/${orderId}/settlements`)).json();
  check(histC.ok === true && histC.data.settlement?.status === 'confirmed', `покупатель видит settlement confirmed (${histC.data?.settlement?.status})`);
  check(histC.data.settlement?.payer_name && histC.data.settlement?.payee_name, 'стороны подписаны именами');
  check((histC.data.settlement?.evidence?.comment ?? '').includes('СБП'), 'заявление покупателя в evidence');
  check(histS.ok === true && histS.data.settlement?.id === histC.data.settlement?.id, 'продавец видит ту же запись');
  check(Array.isArray(histC.data.ledger) && histC.data.ledger.length >= 1, `ledger содержит записи (${histC.data.ledger?.length})`);
  const creditEntry = histC.data.ledger.find((e) => e.direction === 'credit');
  check(creditEntry && Number(creditEntry.amount_minor) === Number(histC.data.settlement.amount_minor), 'сумма ledger = сумме расчёта (привязка к заказу)');

  // 5. Чужой пользователь → 403
  const outsider = await registerApi(`settle-out-${stamp}@test.local`);
  const histO = await api(outsider, 'GET', `/api/orders/${orderId}/settlements`);
  check(histO.status === 403, `чужой не видит историю расчётов (HTTP ${histO.status})`);

  // 6. UI: блок в кабинете обеих сторон (вход через форму /login — надёжный путь с серверными куками)
  const browser = await chromium.launch();
  async function uiLogin(page, email, password) {
    await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
    await page.getByLabel('Электронная почта').fill(email);
    await page.getByLabel('Пароль', { exact: true }).fill(password);
    await page.locator('form:has(#auth-email)').getByRole('button', { name: 'Войти' }).click();
    await page.waitForURL(/cabinet/, { timeout: 15000 });
  }
  for (const [who, email, pass] of [['покупатель', clientEmail, 'Settle2026!'], ['продавец', 'anna@conditera.ru', 'Demo1234!']]) {
    const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
    const page = await ctx.newPage();
    await uiLogin(page, email, pass);
    // кондитер после входа попадает на /cabinet/catalog — список заказов на /cabinet
    if (!page.url().endsWith('/cabinet')) {
      await page.goto(`${BASE}/cabinet`, { waitUntil: 'networkidle' });
    }
    await page.waitForTimeout(2000);
    const summary = page.locator('summary', { hasText: 'История расчётов' }).first();
    const visible = await summary.isVisible().catch(() => false);
    check(visible, `UI ${who}: блок «История расчётов» в кабинете`);
    if (visible) {
      await summary.click();
      check(await page.locator('text=Журнал внешнего расчёта').first().isVisible().catch(() => false), `UI ${who}: ledger-записи раскрыты`);
    }
    await ctx.close();
  }
  await browser.close();

  // 7. Очистка (как в e2e-demo)
  const uid = (await pg.query(`select id from auth.users where email = $1`, [clientEmail])).rows[0]?.id;
  const uid2 = (await pg.query(`select id from auth.users where email = $1`, [`settle-out-${stamp}@test.local`])).rows[0]?.id;
  for (const u of [uid, uid2].filter(Boolean)) {
    await pg.query(`delete from public.ai_tool_calls where user_id = $1`, [u]);
    await pg.query(`delete from public.ai_messages where conversation_id in (select id from public.ai_conversations where owner_user_id = $1)`, [u]);
    await pg.query(`delete from public.ai_conversations where owner_user_id = $1`, [u]);
    await pg.query(`delete from public.financial_ledger_entries where order_id in (select id from public.orders where client_id = $1)`, [u]);
    await pg.query(`delete from public.order_status_history where order_id in (select id from public.orders where client_id = $1)`, [u]);
    await pg.query(`delete from public.direct_settlements where order_id in (select id from public.orders where client_id = $1)`, [u]);
    await pg.query(`delete from public.order_items where order_id in (select id from public.orders where client_id = $1)`, [u]);
    await pg.query(`delete from public.orders where client_id = $1`, [u]);
    await pg.query(`delete from public.audit_log where actor_user_id = $1`, [u]);
    await pg.query(`delete from public.favorites where user_id = $1`, [u]);
    await pg.query(`delete from public.loyalty_transactions where account_id in (select id from public.loyalty_accounts where user_id = $1)`, [u]);
    await pg.query(`delete from public.loyalty_accounts where user_id = $1`, [u]);
    await pg.query(`delete from public.notification_deliveries where recipient_user_id = $1`, [u]);
    await pg.query(`delete from public.in_app_notifications where user_id = $1`, [u]);
    await pg.query(`delete from public.notification_preferences where user_id = $1`, [u]);
    await pg.query(`delete from public.outbox_events where payload->>'client_id' = $1::text or payload->>'user_id' = $1::text`, [u]);
    await pg.query(`delete from public.profiles where id = $1`, [u]);
    await pg.query(`delete from public.user_roles where user_id = $1`, [u]);
    await pg.query(`delete from auth.refresh_tokens where user_id = $1`, [u]);
    await pg.query(`delete from auth.sessions where user_id = $1`, [u]);
    await pg.query(`delete from auth.identities where user_id = $1`, [u]);
    await pg.query(`delete from auth.users where id = $1`, [u]);
  }
  const left = (await pg.query(`select count(*)::int as n from auth.users where email = $1`, [clientEmail])).rows[0].n;
  check(left === 0, 'очистка за тестом: пользователи удалены');
  await pg.end();

  console.log(failures ? `\nЕСТЬ ОШИБКИ: ${failures}` : '\nИСТОРИЯ РАСЧЁТОВ: ПОЛНЫЙ ЦИКЛ ПРОЙДЕН');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error('FATAL:', e.message); process.exit(1); });
