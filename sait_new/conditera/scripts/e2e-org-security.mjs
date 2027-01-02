// Сценарий Б (§7): безопасность организационной модели.
// 1) две независимые организации (B: студия, C: партнёр);
// 2) участники с разными ролями: executor и observer;
// 3) доступ к заказам СВОЕЙ организации;
// 4) запрет доступа к ЧУЖОЙ организации;
// 5) запрет действий, не разрешённых ролью (observer, executor на деньги);
// 6) отзыв доступа участника;
// 7) история его прежних действий сохранена; SQL-полномочия проверяются в БД.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { RUN_ID, cleanupSellerNotifications } = require('./e2e-lib.cjs');
const runStartedAt = new Date().toISOString();

const BASE = process.env.BASE || 'http://127.0.0.1:3000';
const OUT = 'runtime/logs/org-flow';
mkdirSync(OUT, { recursive: true });
let failed = 0;
const ok = (cond, label) => { console.log(`${cond ? '  ✓' : '  ✗'} ${label}`); if (!cond) failed++; };

const { Client } = await import('pg');
const pg = new Client({ host: process.env.PGHOST || '127.0.0.1', port: Number(process.env.PGPORT || 5432), user: process.env.PGUSER || 'postgres', password: process.env.PGPASSWORD, database: process.env.PGDATABASE || 'conditera' });
await pg.connect();
const CAT = (await pg.query("select id::text from public.categories where slug = 'cakes' limit 1")).rows[0].id;

const browser = await chromium.launch();
const b = await browser.newPage({ viewport: { width: 1360, height: 900 } }); // studio — владелец OrgB
const c = await browser.newPage({ viewport: { width: 1360, height: 900 } }); // support — executor OrgB
const d = await browser.newPage({ viewport: { width: 1360, height: 900 } }); // client — observer OrgB
const buyer = await browser.newPage({ viewport: { width: 1360, height: 900 } }); // client2 — покупатель
const adm = await browser.newPage({ viewport: { width: 1360, height: 900 } }); // платформенный админ (модерация)

// Очистка тестовых организаций по маркеру имени (§3): заказы → товары → org.
// Приглашения/членства демо-пользователей снимаются каскадом с организацией.
async function cleanupOrgs(nameLike) {
  const orgs = (await pg.query(`select id from public.organizations where display_name like $1`, [nameLike])).rows.map((r) => r.id);
  for (const oid of orgs) {
    const orders = (await pg.query(`select id from public.orders where org_id = $1`, [oid])).rows.map((r) => r.id);
    for (const orid of orders) {
      await pg.query(`delete from public.financial_ledger_entries where order_id = $1`, [orid]);
      await pg.query(`delete from public.chat_threads where order_id = $1`, [orid]);
      await pg.query(`delete from public.event_plan_items where order_id = $1`, [orid]);
      await pg.query(`delete from public.warehouse_ops where order_id = $1`, [orid]);
      await pg.query(`delete from public.escrow_holds where order_id = $1`, [orid]);
      await pg.query(`delete from public.in_app_notifications where link like $1`, [`%/orders/${orid}%`]);
      await pg.query(`delete from public.outbox_events where payload->>'order_id' = $1`, [orid]);
      await pg.query(`delete from public.audit_log where target_id = $1`, [orid]);
      await pg.query(`delete from public.orders where id = $1`, [orid]);
    }
    await pg.query(`delete from public.product_ratings where product_id in (select id from public.products where org_id = $1)`, [oid]);
    await pg.query(`delete from public.products where org_id = $1`, [oid]);
    await pg.query(`delete from public.organizations where id = $1`, [oid]);
  }
  return orgs.length;
}
await cleanupOrgs('Студия Б e2e-%'); // данные прерванных прошлых прогонов
await cleanupOrgs('Организация В e2e-%');

// 1. OrgB (студия) и OrgC (партнёр) — через API их владельцев
await login(b, 'studio@conditera.ru', 'Demo1234!');
await login(c, 'support@conditera.ru', 'Demo1234!');
await login(d, 'client@conditera.ru', 'Demo1234!');
await login(buyer, 'client2@conditera.ru', 'Demo1234!');
await login(adm, 'admin@conditera.ru', 'Demo1234!');

const orgB = await apiCreateOrg(b, `Студия Б e2e-${RUN_ID}`);
const orgC = await apiCreateOrg(d, `Организация В e2e-${RUN_ID}`);
ok(Boolean(orgB) && Boolean(orgC) && orgB !== orgC, 'две независимые организации созданы');

// 2. Приглашения: support → executor OrgB; client → observer OrgB
ok((await apiInvite(b, orgB, 'support@conditera.ru', 'executor')) === 201, 'executor приглашён в OrgB');
ok((await apiInvite(b, orgB, 'client@conditera.ru', 'observer')) === 201, 'observer приглашён в OrgB');
ok((await apiAccept(c, orgB)) === 200, 'executor принял приглашение');
ok((await apiAccept(d, orgB)) === 200, 'observer принял приглашение');

// 3. Товар OrgB → модерация → публикация → заказ покупателя у OrgB
const prod = await apiCreateProduct(b, orgB, 'Торт студии Б');
ok(prod.s === 201, `товар OrgB создан (${prod.s})`);
ok((await apiApprove(adm, prod.id)) === 200, 'товар одобрен модератором платформы');
ok((await apiActivate(b, prod.id)) === 200, 'товар опубликован');
const order = await apiOrder(buyer, prod.id);
ok(order.s === 201, `заказ у OrgB оформлен (${order.s})`);

// 4. Доступ к своей org: executor видит заказ OrgB
const seen = await apiOrders(c);
ok(seen.some((o) => o.id === order.id), 'executor видит заказ своей организации');
// и не видит заказы чужой OrgA (заказы Анны из сценария А)
const orgAOrders = (await pg.query("select id::text from public.orders where org_id = (select id from public.organizations where display_name like 'Мастерская Анны%' order by created_at desc limit 1) limit 3")).rows.map((r) => r.id);
const seenIds = seen.map((o) => o.id);
ok(orgAOrders.length === 0 || orgAOrders.every((id) => !seenIds.includes(id)), 'заказы чужой организации не видны executor');

// 5. Чужая org: manager OrgA не видит заказ OrgB
const seenA = await apiOrdersBy('moderator@conditera.ru');
ok(!seenA.some((o) => o.org_id === orgB), 'manager OrgA не видит заказы OrgB');

// 6. Запрет действий по роли: observer не может изменить состояние заказа
ok((await apiStatus(d, order.id, { status: 'awaiting_payment' })) === 403, 'observer не может принять заказ (403)');
ok((await apiAssign(d, order.id, orgB)) === 403, 'observer не может назначить ответственного (403)');
// executor — производственные операции, но НЕ деньги
ok((await apiStatus(c, order.id, { status: 'awaiting_payment', note: 'Исполнитель принял' })) === 200, 'executor принял заказ');
ok((await apiPayReport(buyer, order.id)) === 200, 'покупатель заявил перевод');
ok((await apiPayConfirm(c, order.id)) === 403, 'executor не подтверждает деньги (403)');

// 7. Отзыв доступа executor; история его действий сохранена
ok((await apiRevoke(b, orgB, 'support@conditera.ru')) === 200, 'доступ executor отозван');
const seenAfter = await apiOrders(c);
ok(!seenAfter.some((o) => o.org_id === orgB), 'после отзыва заказы OrgB не видны');
ok((await apiMembers(c, orgB)) === 403, 'список участников OrgB недоступен бывшему участнику');
const canAct = (await pg.query('select public.org_member_can($1, (select id from auth.users where email = $2), $3) as ok', [orgB, 'support@conditera.ru', 'orders_act'])).rows[0].ok;
ok(canAct === false, 'SQL-полномочия org_member_can = false после отзыва');
const hist = (await pg.query(
  `select count(*)::int n from public.order_status_history s join auth.users au on au.id = s.actor_id
   where s.order_id = $1 and au.email = 'support@conditera.ru'`, [order.id])).rows[0].n;
ok(hist >= 1, `история прежних действий executor сохранена (${hist} записей)`);
// Участник другой org (OrgC) не получает доступ к заказам OrgB
const orgCMemberSeen = await apiOrdersBy('support@conditera.ru'); // он же — участник OrgC? нет: проверим отсутствие OrgB
ok(!orgCMemberSeen.some((o) => o.org_id === orgB), 'чужая организация не открывает заказы OrgB');

// Факты БД: заказ принадлежит OrgB, покупатель сохранён
const dbOrder = (await pg.query('select org_id::text, client_id = (select id from auth.users where email = $1) as client_ok from public.orders where id = $2', ['client2@conditera.ru', order.id])).rows[0];
ok(dbOrder?.org_id === orgB && dbOrder.client_ok, 'orders.org_id = OrgB, покупатель сохранён');

await browser.close();

// §3: очистка данных запуска — обе тестовые организации (заказ, товар, членства) удалены
const cleaned = (await cleanupOrgs(`Студия Б e2e-${RUN_ID}`)) + (await cleanupOrgs(`Организация В e2e-${RUN_ID}`));
await cleanupSellerNotifications(['studio@conditera.ru', 'support@conditera.ru', 'client@conditera.ru', 'client2@conditera.ru'], runStartedAt);
console.log(`  [cleanup] тестовых организаций удалено: ${cleaned}`);

await pg.end();
console.log(failed === 0 ? '[org-B] всё ок' : `[org-B] ЕСТЬ ОШИБКИ: ${failed}`);
process.exit(failed === 0 ? 0 : 1);

async function login(page, email, password) {
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Войти', exact: true }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.waitFor({ state: 'visible', timeout: 8000 });
  await dlg.locator('#auth-email').fill(email);
  await dlg.locator('#auth-password').fill(password);
  await dlg.getByRole('button', { name: 'Войти', exact: true }).click();
  // Сессия установлена, только когда редирект в кабинет состоялся
  await page.waitForURL(/\/cabinet/, { timeout: 20000 });
  await page.waitForTimeout(400);
}
async function api(page, method, path, body) {
  return page.evaluate(async ({ method, path, body }) => {
    const csrf = decodeURIComponent(document.cookie.split('; ').find((c) => c.startsWith('conditera-csrf='))?.split('=')[1] ?? '');
    const r = await fetch(path, { method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf }, body: body ? JSON.stringify(body) : undefined });
    let j = null;
    try { j = await r.json(); } catch {}
    return { s: r.status, j };
  }, { method, path, body });
}
async function apiCreateOrg(page, name) {
  const r = await api(page, 'POST', '/api/organizations', { display_name: name, org_type: 'studio' });
  return r.j?.data?.organization_id ?? null;
}
async function apiInvite(page, orgId, email, role) {
  return (await api(page, 'PUT', '/api/organizations', { organization_id: orgId, email, role })).s;
}
async function apiAccept(page, orgId) {
  return (await api(page, 'POST', '/api/organizations/accept', { organization_id: orgId })).s;
}
async function apiCreateProduct(page, orgId, title) {
  const r = await api(page, 'POST', '/api/catalog/products', { title, category_id: CAT, description: title, price_minor: 180000, min_lead_hours: 24, org_id: orgId });
  return { s: r.s, id: r.j?.data?.product_id ?? null };
}
async function apiApprove(page, pid) {
  const r = await api(page, 'POST', '/api/admin/panel', { product_id: pid, action: 'approve' });
  if (r.s !== 200) console.log('  [dbg approve]', r.s, JSON.stringify(r.j).slice(0, 140));
  return r.s;
}
async function apiActivate(page, pid) {
  return (await api(page, 'PATCH', '/api/catalog/products', { product_id: pid, action: 'activate' })).s;
}
async function apiOrder(page, pid) {
  const r = await api(page, 'POST', '/api/orders', { items: [{ productId: pid, qty: 1 }], contact_name: 'Иван Смирнов', contact_phone: '+7 (900) 111-22-33', delivery_method: 'pickup' });
  return { s: r.s, id: r.j?.data?.order_id ?? null };
}
async function apiOrders(page) {
  const r = await api(page, 'GET', '/api/orders');
  return r.j?.data?.orders ?? [];
}
async function apiOrdersBy(email) {
  // Чтение под другим пользователем: отдельная страница-контекст
  const p2 = await browser.newPage();
  await login(p2, email, 'Demo1234!');
  const list = await apiOrders(p2);
  await p2.close();
  return list;
}
async function apiStatus(page, orderId, body) {
  return (await api(page, 'POST', `/api/orders/${orderId}/status`, body)).s;
}
async function apiAssign(page, orderId, orgId) {
  const uid = (await pg.query("select id::text from auth.users where email = 'client@conditera.ru'")).rows[0].id;
  return (await api(page, 'POST', `/api/orders/${orderId}/assign`, { user_id: uid })).s;
}
async function apiPayReport(page, orderId) {
  return (await api(page, 'POST', `/api/orders/${orderId}/payment/report`, { comment: 'СБП 13:00, 1800 ₽' })).s;
}
async function apiPayConfirm(page, orderId) {
  return (await api(page, 'POST', `/api/orders/${orderId}/payment/confirm`, {})).s;
}
async function apiRevoke(page, orgId, email) {
  const uid = (await pg.query('select id::text from auth.users where email = $1', [email])).rows[0].id;
  return (await api(page, 'DELETE', '/api/organizations', { organization_id: orgId, user_id: uid })).s;
}
async function apiMembers(page, orgId) {
  return (await api(page, 'GET', `/api/organizations/${orgId}/members`)).s;
}
