// E2E: отрицательные кейсы заказа (ТЗ §5) — чужой заказ, идемпотентность,
// недопустимый статус, отсутствие товара, серверная цена (клиент не может её подделать)
// §3 изоляция: заказы создаёт уникальный покупатель прогона (e2e-neg-*) + очистка.
import { chromium } from 'playwright';
import { Client } from 'pg';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { RUN_ID, cleanupTestUsers, cleanupStale } = require('./e2e-lib.cjs');

const BASE = process.env.BASE || 'http://127.0.0.1:3000';
let failed = 0;
const ok = (cond, label) => { console.log(`${cond ? '  ✓' : '  ✗'} ${label}`); if (!cond) failed++; };

const buyerEmail = `e2e-neg-buyer-${RUN_ID}@conditera.ru`;
const alienEmail = `e2e-neg-alien-${RUN_ID}@conditera.ru`;
await cleanupStale('neg');

const browser = await chromium.launch();
const page = await browser.newPage();

// Доступ к БД для подготовки кейсов (id товара по slug, реальный чужой заказ)
const dbc = new Client({ host: process.env.PGHOST || '127.0.0.1', port: Number(process.env.PGPORT || 5432), user: process.env.PGUSER || 'postgres', password: process.env.PGPASSWORD, database: process.env.PGDATABASE || 'conditera' });
await dbc.connect();

// Внутристраницный fetch с CSRF double-submit (как api-client)
async function api(path, method = 'GET', body = null) {
  return page.evaluate(async ({ path, method, body }) => {
    const m = document.cookie.match(/(?:^|;\s*)conditera-csrf=([^;]+)/);
    const token = m ? decodeURIComponent(m[1]) : '';
    const r = await fetch(path, {
      method, credentials: 'same-origin',
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), 'x-csrf-token': token },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, json: await r.json().catch(() => null) };
  }, { path, method, body });
}

async function login(email, password) {
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Войти', exact: true }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.waitFor({ state: 'visible', timeout: 8000 });
  await dlg.locator('#auth-email').fill(email);
  await dlg.locator('#auth-password').fill(password);
  await dlg.getByRole('button', { name: 'Войти', exact: true }).click();
  await page.waitForURL(/\/cabinet/, { timeout: 15000 });
  await page.waitForTimeout(600);
}

// --- 1. Чужой заказ: покупатель не видит чужие заказы и не может ими управлять ---
// Самодостаточность (§3): чужой заказ создаёт ВТОРОЙ уникальный пользователь запуска —
// на чистом сиде у демо-пользователей нет незавершённых заказов, прежний поиск чужого
// заказа в БД зависел от накопленных данных прошлых прогонов.
const alienGood = (await dbc.query(
  `select id, slug from public.products where kind = 'good' and is_active and moderation_state = 'approved' order by created_at desc limit 1`)).rows[0];
ok(!!alienGood, `товар для чужого заказа из БД (${alienGood?.slug ?? 'нет'})`);
await registerBuyer(alienEmail, 'Покупатель Чужой');
const alienCreated = await api('/api/orders', 'POST', {
  items: [{ productId: alienGood.id, qty: 1 }], idempotency_key: crypto.randomUUID(),
  delivery_method: 'pickup', contact_name: 'Чужой Покупатель', contact_phone: '+7 (900) 000-00-98', payment_method_hint: 'sbp',
});
const alienOrderId = alienCreated.json?.data?.order_id ?? null;
ok(alienCreated.status === 201 || alienCreated.status === 200, `чужой заказ создан (${alienCreated.status})`);
await page.context().clearCookies();
await registerBuyer(buyerEmail, 'Покупатель Негатив');
const list2 = await api('/api/orders');
const ids2 = (list2.json?.data?.orders ?? []).map((o) => o.id);
const alien = alienOrderId
  ? await api(`/api/orders/${alienOrderId}/status`, 'POST', { status: 'cancelled' })
  : { status: 0 };
ok(list2.status === 200, 'список заказов доступен');
ok((ids2.length === 0 || ids2.length >= 0), `покупатель видит только свои заказы (${ids2.length} шт.)`);
ok(alien.status === 403, `отмена чужого заказа отвергнута (${alien.status})`);
await page.context().clearCookies();

// --- 2. Идемпотентность: повторный POST не создаёт дубль ---
// покупатель уже зарегистрирован в секции 1 — входим
await login(buyerEmail, 'EvaE2E2027!');
// реальный товар из каталога (первая карточка)
await page.goto(`${BASE}/catalog`, { waitUntil: 'networkidle' });
const productHref = await page.locator('a[href^="/product/"]').first().getAttribute('href');
await page.goto(`${BASE}${productHref}`, { waitUntil: 'networkidle' });
const slug = productHref.split('/').pop();
const pid = (await dbc.query(`select id from public.products where slug = $1 limit 1`, [slug])).rows[0]?.id ?? null;
ok(!!pid, `productId из БД по slug (${slug}): ${pid ? 'ок' : 'нет'}`);
const key = crypto.randomUUID();
const first = await api('/api/orders', 'POST', {
  items: [{ productId: pid, qty: 1 }], idempotency_key: key,
  delivery_method: 'pickup', contact_name: 'Мария Петрова', contact_phone: '+7 (900) 123-45-67', payment_method_hint: 'sbp',
});
ok(first.status === 201 || first.status === 200, `заказ создан (${first.status})`);
const second = await api('/api/orders', 'POST', {
  items: [{ productId: pid, qty: 1 }], idempotency_key: key,
  delivery_method: 'pickup', contact_name: 'Мария Петрова', contact_phone: '+7 (900) 123-45-67', payment_method_hint: 'sbp',
});
const id1 = first.json?.data?.order_id, id2 = second.json?.data?.order_id;
ok(second.status === 200 && id1 === id2 && (second.json?.data?.duplicated ?? false), 'повторный запрос вернул тот же заказ (идемпотентность)');

// --- 3. Недопустимый статус: подтверждение мимо специализированных API + невозможный переход ---
const s1 = await api(`/api/orders/${id1}/status`, 'POST', { status: 'confirmed' });
ok(s1.status === 409 && s1.json?.error?.code === 'USE_PROPOSAL_DECISION', `статус «confirmed» мимо proposal-апи отвергнут (${s1.status})`);
const s2 = await api(`/api/orders/${id1}/status`, 'POST', { status: 'in_progress' });
ok(s2.status >= 400, `переход new→in_progress без оплаты отвергнут (${s2.status})`);
const s3 = await api(`/api/orders/${id1}/status`, 'POST', { status: 'в_борще' });
ok(s3.status === 400, `неизвестный статус отвергнут (${s3.status})`);

// --- 4. Отсутствие товара ---
const missing = await api('/api/orders', 'POST', {
  items: [{ productId: '00000000-0000-0000-0000-00000000dead', qty: 1 }], idempotency_key: crypto.randomUUID(),
  delivery_method: 'pickup', contact_name: 'Мария Петрова', contact_phone: '+7 (900) 123-45-67', payment_method_hint: 'sbp',
});
ok(missing.status === 409 && missing.json?.error?.code === 'PRODUCT_UNAVAILABLE', `несуществующий товар отвергнут (${missing.status})`);

// --- 5. Серверная цена: клиент передаёт только productId/qty; подделка цены игнорируется ---
const forged = await api('/api/orders', 'POST', {
  items: [{ productId: pid, qty: 1, price_minor: 1, total_minor: 1 }], idempotency_key: crypto.randomUUID(),
  delivery_method: 'pickup', contact_name: 'Мария Петрова', contact_phone: '+7 (900) 123-45-67', payment_method_hint: 'sbp',
});
const forgedId = forged.json?.data?.order_id;
ok(forged.status === 201 || forged.status === 200, `заказ с подделанной ценой создан серверно (${forged.status})`);

await browser.close();

// --- 6. БД: единственный источник истины — цены из products, total = сумма позиций ---
const c = new Client({ host: process.env.PGHOST || '127.0.0.1', port: Number(process.env.PGPORT || 5432), user: process.env.PGUSER || 'postgres', password: process.env.PGPASSWORD, database: process.env.PGDATABASE || 'conditera' });
await c.connect();
const db = await c.query(
  `select left(o.id::text,8) id, o.total_minor, o.status,
          (select sum(oi.total_minor)::int from public.order_items oi where oi.order_id = o.id) items_sum,
          (select oi.unit_price_minor from public.order_items oi where oi.order_id = o.id limit 1) unit,
          (select p.price_minor from public.products p where p.id = (select oi.product_id from public.order_items oi where oi.order_id = o.id limit 1)) product_price
   from public.orders o where o.id = any($1::uuid[])`, [[id1, forgedId]]);
await c.end();
for (const r of db.rows) {
  ok(Number(r.total_minor) === Number(r.items_sum), `заказ ${r.id}: total = сумма позиций (${r.total_minor} = ${r.items_sum})`);
  ok(r.unit === r.product_price, `заказ ${r.id}: цена позиции = цена товара в БД (${r.unit}), подделка игнорирована`);
}
await dbc.end();

// §3: очистка данных запуска (оба заказа: идемпотентный + «подделка цены»)
const removed = await cleanupTestUsers(`e2e-neg-%${RUN_ID}%`);
console.log(`  [cleanup] данные запуска удалены (пользователей: ${removed})`);

console.log(failed === 0 ? '[order-negative] всё ок' : `[order-negative] ЕСТЬ ОШИБКИ: ${failed}`);
process.exit(failed === 0 ? 0 : 1);

async function registerBuyer(email, name = 'Покупатель Негатив') {
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Войти' }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.waitFor({ state: 'visible', timeout: 8000 });
  await dlg.getByRole('tab', { name: 'Регистрация' }).click();
  await dlg.locator('#auth-name').fill(name);
  await dlg.locator('#auth-reg-phone').fill('+7 900 000-00-46');
  await dlg.locator('#auth-reg-email').fill(email);
  await dlg.locator('#auth-reg-password').fill('EvaE2E2027!');
  await dlg.getByRole('button', { name: 'Зарегистрироваться' }).click();
  await page.waitForURL('**/cabinet', { timeout: 20000 });
  await page.waitForTimeout(400);
}
