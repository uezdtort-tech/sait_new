// E2E: сквозной заказ покупателя — каталог → карточка → корзина → оформление → заказ в кабинете (ТЗ §1.1-8)
// §3 изоляция: уникальный покупатель на прогон (e2e-order-client-*) + очистка после прогона.
// Демо-пользователи и их сид-заказы не затрагиваются.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { RUN_ID, cleanupTestUsers, cleanupStale, cleanupSellerNotifications } = require('./e2e-lib.cjs');

const BASE = process.env.BASE || 'http://127.0.0.1:3000';
const OUT = 'runtime/logs/order-flow';
mkdirSync(OUT, { recursive: true });
let failed = 0;
const ok = (cond, label) => { console.log(`${cond ? '  ✓' : '  ✗'} ${label}`); if (!cond) failed++; };

const buyerEmail = `e2e-order-client-${RUN_ID}@conditera.ru`;
const BUYER_PASS = 'EvaE2E2027!';
const runStartedAt = new Date().toISOString();

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });

// Данные прерванных прошлых прогонов этого сценария — наружу
await cleanupStale('order-client');

// 1. Регистрация и вход покупателя запуска
await registerBuyer(page, buyerEmail);
ok(page.url().includes('/cabinet'), 'покупатель вошёл → /cabinet');

// 2. Каталог: открываем первый товар изделия
await page.goto(`${BASE}/catalog`, { waitUntil: 'networkidle' });
const card = page.locator('a[href^="/product/"]').first();
const cardVisible = await card.isVisible({ timeout: 10000 }).catch(() => false);
ok(cardVisible, 'каталог показывает товары');
if (!cardVisible) { await page.screenshot({ path: `${OUT}/01-catalog-empty.png`, fullPage: true }); process.exit(1); }
await card.click();
// Гидрация каталога может съесть первый клик: ждём URL, при необходимости второй клик
await page.waitForURL(/\/product\//, { timeout: 8000 }).catch(async () => {
  await card.click();
  await page.waitForURL(/\/product\//, { timeout: 8000 });
});
await page.waitForLoadState('networkidle');
const productUrl = page.url();
ok(/\/product\//.test(productUrl), `карточка товара открыта: ${productUrl}`);
await page.screenshot({ path: `${OUT}/02-product.png`, fullPage: true });

// Условия изготовления видны на карточке (вкладка/блок условий)
const conditionsVisible = await page.getByText(/услови|самовывоз|доставк/i).first().isVisible().catch(() => false);
ok(conditionsVisible, 'условия изготовления/доставки представлены на карточке');

// 3. Цена и условия видны, товар в корзину
const priceText = await page.locator('text=/₽/').first().textContent().catch(() => null);
ok(!!priceText, `стоимость видна: ${priceText?.trim().slice(0, 20)}`);
const addBtn = page.getByRole('button', { name: /В корзину/i }).first();
const addVisible = await addBtn.isVisible({ timeout: 6000 }).catch(() => false);
ok(addVisible, 'кнопка «В корзину» доступна');
await addBtn.click();
await page.waitForTimeout(600);
await page.screenshot({ path: `${OUT}/03-added.png` });

// 4. Оформление заказа
await page.goto(`${BASE}/checkout`, { waitUntil: 'networkidle' });
const itemRow = await page.locator('text=/₽/').first().isVisible().catch(() => false);
ok(itemRow, 'позиция в оформлении с ценой');
const nameInput = page.locator('#cn');
const phoneInput = page.locator('#cp');
const needName = !(await nameInput.inputValue().catch(() => ''));
if (needName) await nameInput.fill('Мария Петрова');
if (!(await phoneInput.inputValue().catch(() => ''))) await phoneInput.fill('+7 (900) 123-45-67');
await page.screenshot({ path: `${OUT}/04-checkout.png`, fullPage: true });
await page.getByRole('button', { name: /Оформить|Подтвердить заказ/i }).first().click();
await page.waitForURL(/\/cabinet/, { timeout: 20000 }).catch(() => {});
ok(page.url().includes('/cabinet'), 'после отправки → /cabinet');
await page.waitForTimeout(1200);
await page.screenshot({ path: `${OUT}/05-cabinet-after-order.png`, fullPage: true });

// 5. Заказ виден покупателю со статусом
const orderCard = await page.locator('article', { hasText: 'вы покупатель' }).first().isVisible().catch(() => false);
ok(orderCard, 'заказ виден в кабинете покупателя');
const status = orderCard ? await page.locator('article').filter({ hasText: 'вы покупатель' }).first().locator('span.rounded-full').first().textContent() : null;
ok(!!status, `статус заказа: ${status?.trim()}`);

// маркировка заказа прогона (комментарий — маркер очистки) уже не нужна: очистка
// по уникальному покупателю, но комментарий оставляем для прослеживаемости
// заказа в журнале до конца прогона.

await browser.close();

// §3: очистка данных запуска (заказ, уведомления, аудит, пользователь). Товар и
// демо-пользователи остаются — удаляется только то, что создано этим прогоном.
const removed = await cleanupTestUsers(`e2e-order-client-${RUN_ID}%`);
await cleanupSellerNotifications(['anna@conditera.ru', 'studio@conditera.ru'], runStartedAt);
console.log(`  [cleanup] данные запуска удалены (пользователей: ${removed})`);

console.log(failed === 0 ? '[order-client] всё ок' : `[order-client] ЕСТЬ ОШИБКИ: ${failed}`);
process.exit(failed === 0 ? 0 : 1);

async function registerBuyer(page, email) {
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Войти' }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.waitFor({ state: 'visible', timeout: 8000 });
  await dlg.getByRole('tab', { name: 'Регистрация' }).click();
  await dlg.locator('#auth-name').fill('Покупатель Е2Е');
  await dlg.locator('#auth-reg-phone').fill('+7 900 000-00-42');
  await dlg.locator('#auth-reg-email').fill(email);
  await dlg.locator('#auth-reg-password').fill(BUYER_PASS);
  await dlg.getByRole('button', { name: 'Зарегистрироваться' }).click();
  await page.waitForURL('**/cabinet', { timeout: 20000 });
}
