// E2E отмена заказа покупателем после принятия кондитером (§6):
// awaiting_payment → «Передумал — отменить» → «Отменить заказ» → cancelled у обеих сторон,
// история переходов записана. Без споров: отмена ≠ спор.
// §3 изоляция: уникальный покупатель на прогон (e2e-cancel-*) + очистка данных запуска.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { RUN_ID, cleanupTestUsers, cleanupStale, cleanupSellerNotifications } = require('./e2e-lib.cjs');

const BASE = process.env.BASE || 'http://127.0.0.1:3000';
const OUT = 'runtime/logs/seller-flow';
mkdirSync(OUT, { recursive: true });
let failed = 0;
const ok = (cond, label) => { console.log(`${cond ? '  ✓' : '  ✗'} ${label}`); if (!cond) failed++; };

const buyerEmail = `e2e-cancel-${RUN_ID}@conditera.ru`;
const runStartedAt = new Date().toISOString();

await cleanupStale('cancel');

const browser = await chromium.launch();
const client = await browser.newPage({ viewport: { width: 1360, height: 900 } });
const seller = await browser.newPage({ viewport: { width: 1360, height: 900 } });

// Детерминированность: карточки ищем по id СВОЕГО заказа, а не «первая попавшаяся с Иваном Смирновым» —
// кабинет накопил заказы прошлых прогонов, и .first() по контакту ломал бы изоляцию прогона.
let orderId = null;
client.on('response', async (r) => {
  if (r.request().method() === 'POST' && r.url().endsWith('/api/orders')) {
    try { const j = await r.json(); orderId = j?.data?.order_id ?? j?.order_id ?? null; } catch {}
  }
});

// 1. Покупатель запуска заказывает товар Анны (сид-кондитер) через каталог её страницы
await registerBuyer(client, buyerEmail);
await client.goto(`${BASE}/conditers`, { waitUntil: 'networkidle' });
await client.locator('a', { hasText: 'Анна' }).first().click();
await client.waitForLoadState('networkidle');
const buyBtn = client.getByRole('button', { name: /В корзину/i }).first();
await buyBtn.waitFor({ state: 'visible', timeout: 15000 });
await buyBtn.click();
await client.goto(`${BASE}/checkout`, { waitUntil: 'networkidle' });
await client.locator('#cn').fill('Иван Смирнов');
await client.locator('#cp').fill('+7 (900) 111-22-33');
await client.getByRole('button', { name: /Оформить заказ/i }).click();
await client.waitForURL(/\/cabinet/, { timeout: 20000 });
ok(true, 'заказ оформлен покупателем');

// 2. Кондитер принимает заказ
await login(seller, 'anna@conditera.ru', 'Demo1234!');
await seller.goto(`${BASE}/cabinet`, { waitUntil: 'networkidle' });
const orderCard = seller.locator('article', { hasText: orderId.slice(0, 8) }).first();
await orderCard.waitFor({ state: 'visible', timeout: 20000 });
await orderCard.getByRole('button', { name: /Принять заказ/ }).click();
const awaiting = await orderCard.locator('span', { hasText: 'Ожидает оплаты' }).first().waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false);
ok(awaiting, 'кондитер принял заказ (awaiting_payment)');

// 3. Покупатель отменяет: двухшаговая кнопка, случайный повод
await client.goto(`${BASE}/cabinet`, { waitUntil: 'networkidle' });
const cCard = client.locator('article', { hasText: orderId.slice(0, 8) }).first();
await cCard.waitFor({ state: 'visible', timeout: 20000 });
const preBtn = cCard.getByRole('button', { name: 'Передумал — отменить' });
ok(await preBtn.waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false), 'кнопка отмены доступна покупателю (awaiting_payment)');
await preBtn.click();
await cCard.getByRole('button', { name: 'Отменить заказ' }).click();
const cancelledClient = await cCard.locator('span', { hasText: 'Отменён' }).first().waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false);
ok(cancelledClient, 'статус «Отменён» виден покупателю');

// 4. Кондитер видит отмену со стороны покупателя
await seller.goto(`${BASE}/cabinet`, { waitUntil: 'networkidle' });
const cancelledSeller = await seller.locator('article', { hasText: orderId.slice(0, 8) }).first().locator('span', { hasText: 'Отменён' }).first().waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false);
ok(cancelledSeller, 'статус «Отменён» виден кондитеру');
await client.screenshot({ path: `${OUT}/07-client-cancelled.png`, fullPage: false });

// 5. Повторная отмена/действие не ломает состояние (идемпотентность UI)
const noActions = (await cCard.getByRole('button', { name: /Принять|Оплатил|Отменить/ }).count()) === 0;
ok(noActions, 'на отменённом заказе нет активных действий');

await browser.close();

// §3: очистка данных запуска (заказ, история статусов, уведомления продавца, пользователь)
const removed = await cleanupTestUsers(`e2e-cancel-${RUN_ID}%`);
await cleanupSellerNotifications(['anna@conditera.ru'], runStartedAt);
console.log(`  [cleanup] данные запуска удалены (пользователей: ${removed})`);

console.log(failed === 0 ? '[cancel-e2e] всё ок' : `[cancel-e2e] ЕСТЬ ОШИБКИ: ${failed}`);
process.exit(failed === 0 ? 0 : 1);

async function login(page, email, password) {
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Войти', exact: true }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.waitFor({ state: 'visible', timeout: 8000 });
  await dlg.locator('#auth-email').fill(email);
  await dlg.locator('#auth-password').fill(password);
  await dlg.getByRole('button', { name: 'Войти', exact: true }).click();
  await page.waitForURL(/\/cabinet|\/workshop/, { timeout: 15000 });
}

async function registerBuyer(page, email) {
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Войти' }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.waitFor({ state: 'visible', timeout: 8000 });
  await dlg.getByRole('tab', { name: 'Регистрация' }).click();
  await dlg.locator('#auth-name').fill('Покупатель Отмена');
  await dlg.locator('#auth-reg-phone').fill('+7 900 000-00-43');
  await dlg.locator('#auth-reg-email').fill(email);
  await dlg.locator('#auth-reg-password').fill('EvaE2E2027!');
  await dlg.getByRole('button', { name: 'Зарегистрироваться' }).click();
  await page.waitForURL('**/cabinet', { timeout: 20000 });
}
