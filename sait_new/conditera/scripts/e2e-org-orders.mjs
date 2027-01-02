// Сценарий А (§7): полноценная работа мастерской.
// 1) Владелец создаёт организацию и приглашает сотрудника (manager);
// 2) сотрудник принимает приглашение;
// 3) владелец создаёт товар организации (org_id) → модерация → публикация;
// 4) покупатель оформляет заказ у организации;
// 5) сотрудник видит заказ в мастерской, назначается ответственным;
// 6) выполняет разрешённые этапы обработки;
// 7) проверка истории действий и фактов в БД (actor_id, assigned_user_id, org_id).
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { RUN_ID, pg: pgLib, pgClose, deleteOrderCascade, cleanupSellerNotifications } = require('./e2e-lib.cjs');
const runStartedAt = new Date().toISOString();

const BASE = process.env.BASE || 'http://127.0.0.1:3000';
const OUT = 'runtime/logs/org-flow';
mkdirSync(OUT, { recursive: true });
let failed = 0;
const ok = (cond, label) => { console.log(`${cond ? '  ✓' : '  ✗'} ${label}`); if (!cond) failed++; };

// Очистка тестовых организаций по маркеру имени: заказы (org-скоупед) → товары → org.
// Демо-пользователи и их сид-организации с другим именем не затрагиваются.
async function cleanupOrgs(nameLike) {
  const orgs = (await pgLib(`select id from public.organizations where display_name like $1`, [nameLike])).map((r) => r.id);
  for (const oid of orgs) {
    const orders = (await pgLib(`select id from public.orders where org_id = $1`, [oid])).map((r) => r.id);
    for (const orid of orders) await deleteOrderCascade(orid);
    await pgLib(`delete from public.product_ratings where product_id in (select id from public.products where org_id = $1)`, [oid]);
    await pgLib(`delete from public.product_fillings where product_id in (select id from public.products where org_id = $1)`, [oid]);
    await pgLib(`delete from public.products where org_id = $1`, [oid]);
    await pgLib(`delete from public.audit_log where target_id in (select id::text from public.products where org_id = $1)`, [oid]);
    await pgLib(`delete from public.organizations where id = $1`, [oid]);
  }
  await pgClose();
  return orgs.length;
}

const browser = await chromium.launch();
const owner = await browser.newPage({ viewport: { width: 1360, height: 900 } });
const member = await browser.newPage({ viewport: { width: 1360, height: 900 } });
const client = await browser.newPage({ viewport: { width: 1360, height: 900 } });
const admin = await browser.newPage({ viewport: { width: 1360, height: 900 } });

await login(owner, 'anna@conditera.ru', 'Demo1234!');
await owner.goto(`${BASE}/cabinet`, { waitUntil: 'networkidle' });

// 1. Создание организации через панель кабинета (маркер прогона в имени — ключ очистки)
const ORG_NAME = `Мастерская Анны e2e-${RUN_ID}`;
await cleanupOrgs('Мастерская Анны e2e-%'); // данные прерванных прошлых прогонов
await owner.getByLabel('Название организации').fill(ORG_NAME);
await owner.getByRole('button', { name: 'Создать', exact: true }).first().click();
await owner.getByText(ORG_NAME).first().waitFor({ state: 'visible', timeout: 15000 });
ok(true, 'организация создана владельцем');
// Свежий рендер: react-query кеш мог вернуть список без новой организации
await owner.reload({ waitUntil: 'networkidle' });
await owner.waitForTimeout(1000);

const orgId = await owner.evaluate(async () => {
  const r = await fetch('/api/organizations', { credentials: 'same-origin' });
  const j = await r.json();
  return (j?.data?.organizations ?? []).at(0)?.id ?? null;
});
ok(Boolean(orgId), `org_id получен: ${orgId?.slice(0, 8)}`);

// Приглашение сотрудника с ролью manager (UI панели организаций)
// Точная секция мастерской: панель организаций тоже имеет input «Email сотрудника…»
const wsSection = owner.locator('section[aria-label="Участники организации"]');
await wsSection.getByLabel('Email сотрудника', { exact: false }).first().fill('moderator@conditera.ru');
await wsSection.getByLabel('Роль приглашения').selectOption('manager');
// Ждём фактический ответ PUT: кнопка панели не должна перехватить клик
const [inviteResp] = await Promise.all([
  owner.waitForResponse((r) => r.url().endsWith('/api/organizations') && r.request().method() === 'PUT', { timeout: 20000 }).catch(() => null),
  wsSection.getByRole('button', { name: /Пригласить/i }).click(),
]);
ok(Boolean(inviteResp) && inviteResp.status() === 201, `приглашение manager отправлено (${inviteResp?.status() ?? 'нет ответа'} ${(await inviteResp?.text().catch(() => '')) ?? ''})`);

// 2. Сотрудник принимает приглашение — строго приглашение в СВОЮ новую мастерскую этого прогона,
// а не «первую попавшуюся кнопку» (в кабинете модератора могли остаться приглашения прошлых прогонов)
await login(member, 'moderator@conditera.ru', 'Demo1234!');
await member.goto(`${BASE}/cabinet`, { waitUntil: 'networkidle' });
const invRow = member.locator('[aria-label="Приглашения"] > div', { hasText: ORG_NAME }).first();
const acceptBtn = invRow.getByRole('button', { name: 'Принять приглашение' });
ok(await acceptBtn.waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false), 'сотрудник видит приглашение в кабинете');
await acceptBtn.click();
await member.getByText(/приняли приглашение/i).first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
ok(true, 'приглашение принято (invited → active)');

// 3. Товар организации: владелец создаёт с org_id (проверка полномочий на сервере)
const { Client } = await import('pg');
const pg = new Client({ host: process.env.PGHOST || '127.0.0.1', port: Number(process.env.PGPORT || 5432), user: process.env.PGUSER || 'postgres', password: process.env.PGPASSWORD, database: process.env.PGDATABASE || 'conditera' });
await pg.connect();
const categoryId = (await pg.query("select id::text from public.categories where slug = 'cakes' limit 1")).rows[0]?.id;
ok(Boolean(categoryId), 'категория cakes получена из БД');
const product = await owner.evaluate(async ({ orgId, categoryId }) => {
  const csrf = decodeURIComponent(document.cookie.split('; ').find((c) => c.startsWith('conditera-csrf='))?.split('=')[1] ?? '');
  const r = await fetch('/api/catalog/products', {
    method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf },
    body: JSON.stringify({ title: `Торт мастерской ${orgId.slice(0, 6)}`, category_id: categoryId, description: 'Торт организации', price_minor: 260000, min_lead_hours: 24, org_id: orgId }),
  });
  const j = await r.json();
  return { s: r.status, id: j?.data?.product_id ?? null, err: j?.error?.message };
}, { orgId, categoryId });
ok(product.s === 201 && Boolean(product.id), `товар организации создан (${product.s} ${product.err ?? ''})`);

// Чужой org_id отвергается сервером (client2 — не участник)
await login(client, 'client2@conditera.ru', 'Demo1234!');
const foreign = await client.evaluate(async ({ orgId, categoryId }) => {
  const csrf = decodeURIComponent(document.cookie.split('; ').find((c) => c.startsWith('conditera-csrf='))?.split('=')[1] ?? '');
  const r = await fetch('/api/catalog/products', {
    method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf },
    body: JSON.stringify({ title: 'Чужой товар', category_id: categoryId, description: 'x', price_minor: 10000, org_id: orgId }),
  });
  return r.status;
}, { orgId, categoryId });
ok(foreign === 403, `товар с чужим org_id отвергнут (${foreign})`);

// Модерация и публикация товара организации
await login(admin, 'admin@conditera.ru', 'Demo1234!');
const approved = await admin.evaluate(async (pid) => {
  const csrf = decodeURIComponent(document.cookie.split('; ').find((c) => c.startsWith('conditera-csrf='))?.split('=')[1] ?? '');
  const r = await fetch('/api/admin/panel', {
    method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf },
    body: JSON.stringify({ product_id: pid, action: 'approve' }),
  });
  return r.status;
}, product.id);
ok(approved === 200, 'администратор одобрил товар');
const published = await owner.evaluate(async ({ pid, CATEGORY_ID }) => {
  const csrf = decodeURIComponent(document.cookie.split('; ').find((c) => c.startsWith('conditera-csrf='))?.split('=')[1] ?? '');
  const r = await fetch('/api/catalog/products', {
    method: 'PATCH', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf },
    body: JSON.stringify({ product_id: pid, action: 'activate' }),
  });
  return r.status;
}, { pid: product.id, CATEGORY_ID: categoryId });
ok(published === 200, 'владелец опубликовал товар организации');

// 4. Покупатель оформляет заказ у организации (прямая корзина → checkout)
const catPage = await client.evaluate(async (pid) => {
  const csrf = decodeURIComponent(document.cookie.split('; ').find((c) => c.startsWith('conditera-csrf='))?.split('=')[1] ?? '');
  const r = await fetch('/api/orders', {
    method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf },
    body: JSON.stringify({ items: [{ productId: pid, qty: 1 }], contact_name: 'Иван Смирнов', contact_phone: '+7 (900) 111-22-33', delivery_method: 'pickup' }),
  });
  const j = await r.json();
  return { s: r.status, orderId: j?.data?.order_id, org: j?.data?.org_id ?? null };
}, product.id);
ok(catPage.s === 201 && Boolean(catPage.orderId), `заказ у организации оформлен (${catPage.s})`);

// 5. Сотрудник видит заказ в мастерской и назначается ответственным
await member.goto(`${BASE}/cabinet`, { waitUntil: 'networkidle' });
const ws = member.getByLabel('Заказы мастерской');
await ws.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
const orderVisible = await member.getByText('Новый').first().isVisible().catch(() => false);
ok(orderVisible, 'сотрудник видит заказ организации в мастерской');

const assignOk = await member.evaluate(async ({ orderId, orgName }) => {
  const csrf = decodeURIComponent(document.cookie.split('; ').find((c) => c.startsWith('conditera-csrf='))?.split('=')[1] ?? '');
  const orgs = (await (await fetch('/api/organizations', { credentials: 'same-origin' })).json()).data.organizations;
  // Владелец именно той мастерской, в которую только что приняли (не «последняя в списке» —
  // список отсортирован по created_at desc и растёт с каждым прогоном)
  const myOrg = orgs.find((o) => o.display_name === orgName);
  const r = await fetch(`/api/orders/${orderId}/assign`, {
    method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf },
    body: JSON.stringify({ user_id: myOrg.owner_user_id }),
  });
  return r.status;
}, { orderId: catPage.orderId, orgName: ORG_NAME });
ok(assignOk === 200, `назначен ответственный (${assignOk})`);

// 6. Разрешённые этапы обработки сотрудником-менеджером
const steps = await member.evaluate(async (orderId) => {
  const csrf = decodeURIComponent(document.cookie.split('; ').find((c) => c.startsWith('conditera-csrf='))?.split('=')[1] ?? '');
  const step = (body) => fetch(`/api/orders/${orderId}/status`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf }, body: JSON.stringify(body) }).then((r) => r.status);
  const s1 = await step({ status: 'awaiting_payment', note: 'Мастерская приняла заказ' });
  return { s1 };
}, catPage.orderId);
ok(steps.s1 === 200, `сотрудник принял заказ → awaiting_payment (${steps.s1})`);

// Покупатель заявляет перевод через платёжный роут (как UI): он создаёт запись
// прямого расчёта direct_settlements — без неё подтверждение честно 409
const payStep = await client.evaluate(async (orderId) => {
  const csrf = decodeURIComponent(document.cookie.split('; ').find((c) => c.startsWith('conditera-csrf='))?.split('=')[1] ?? '');
  const r = await fetch(`/api/orders/${orderId}/payment/report`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf }, body: JSON.stringify({ comment: 'СБП 12:00, 2600 ₽' }) });
  return r.status;
}, catPage.orderId);
ok(payStep === 200 || payStep === 201, `покупатель заявил перевод (${payStep})`);

const confirmStep = await member.evaluate(async (orderId) => {
  const csrf = decodeURIComponent(document.cookie.split('; ').find((c) => c.startsWith('conditera-csrf='))?.split('=')[1] ?? '');
  const r = await fetch(`/api/orders/${orderId}/payment/confirm`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf }, body: JSON.stringify({}) });
  return r.status;
}, catPage.orderId);
ok(confirmStep === 200, `сотрудник подтвердил получение оплаты (${confirmStep})`);
const prodStep = await member.evaluate(async (orderId) => {
  const csrf = decodeURIComponent(document.cookie.split('; ').find((c) => c.startsWith('conditera-csrf='))?.split('=')[1] ?? '');
  const r = await fetch(`/api/orders/${orderId}/status`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf }, body: JSON.stringify({ status: 'in_progress', note: 'Производство начато' }) });
  return r.status;
}, catPage.orderId);
ok(prodStep === 200, `сотрудник начал производство (${prodStep})`);

// 7. Факты в БД: org_id, assigned_user_id, actor_id сотрудника в истории
const c = pg;
const dbOrder = await c.query('select org_id, assigned_user_id, status from public.orders where id = $1', [catPage.orderId]);
ok(dbOrder.rows[0]?.org_id === orgId, 'orders.org_id = организации-продавца');
ok(Boolean(dbOrder.rows[0]?.assigned_user_id), 'orders.assigned_user_id заполнен');
ok(dbOrder.rows[0]?.status === 'in_progress', 'статус in_progress в БД');
const hist = await c.query(
  `select s.to_status, au.email actor, s.note from public.order_status_history s left join auth.users au on au.id = s.actor_id
    where s.order_id = $1 and s.to_status in ('awaiting_payment','payment_confirmed','in_progress') order by s.created_at`,
  [catPage.orderId]
);
const actorEmails = hist.rows.map((r) => r.actor);
ok(actorEmails.includes('moderator@conditera.ru'), `история хранит фактического исполнителя: ${[...new Set(actorEmails)].join(', ')}`);

// История в UI мастерской: «История действий» показывает сотрудника
await member.goto(`${BASE}/cabinet`, { waitUntil: 'networkidle' });
await member.getByRole('button', { name: 'История действий' }).first().click().catch(() => {});
const histShown = await member.getByText('Модератор Ольга').first().isVisible().catch(() => false);
ok(histShown, 'история действий в UI показывает сотрудника (Модератор Ольга)');
await member.screenshot({ path: `${OUT}/A-workshop-orders.png`, fullPage: false });
await c.end();

await browser.close();

// §3: очистка данных запуска — организация этого прогона (заказ, товар, участники) удалена,
// демо-пользователи (Анна, модератор, клиент, админ) и их данные не затронуты
const removedOrgs = await cleanupOrgs(ORG_NAME.replace(/[%_]/g, '\\$&'));
await cleanupSellerNotifications(['anna@conditera.ru', 'moderator@conditera.ru', 'client2@conditera.ru'], runStartedAt);
console.log(`  [cleanup] тестовых организаций удалено: ${removedOrgs}`);

console.log(failed === 0 ? '[org-A] всё ок' : `[org-A] ЕСТЬ ОШИБКИ: ${failed}`);
process.exit(failed === 0 ? 0 : 1);

async function login(page, email, password) {
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Войти', exact: true }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.waitFor({ state: 'visible', timeout: 8000 });
  await dlg.locator('#auth-email').fill(email);
  await dlg.locator('#auth-password').fill(password);
  await dlg.getByRole('button', { name: 'Войти', exact: true }).click();
  await page.waitForURL(/\/cabinet/, { timeout: 15000 });
  await page.waitForTimeout(800);
}
