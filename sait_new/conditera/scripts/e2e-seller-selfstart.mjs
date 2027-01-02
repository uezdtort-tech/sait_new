// E2E «новый кондитер с нуля» (§18 критерии 2-4): самостоятельная регистрация кондитером,
// создание карточки товара → модерация админом → публикация → товар в публичном каталоге
// → покупатель заказывает новый товар → кондитер видит и принимает заказ. Без сид-аккаунтов кондитера.
// §3 изоляция: и продавец, и покупатель — уникальные пользователи прогона (e2e-selfstart-*);
// после прогона удаляются вместе с товаром и заказом.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { RUN_ID, testEmail, cleanupTestUsers, cleanupStale } = require('./e2e-lib.cjs');

const BASE = process.env.BASE || 'http://127.0.0.1:3000';
const OUT = 'runtime/logs/seller-flow';
mkdirSync(OUT, { recursive: true });
let failed = 0;
const ok = (cond, label) => { console.log(`${cond ? '  ✓' : '  ✗'} ${label}`); if (!cond) failed++; };

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const stamp = Date.now().toString(36);
const shopEmail = testEmail('selfstart-seller');
const buyerEmail = testEmail('selfstart-buyer');
const shopName = `Кондитер Ева ${stamp}`;
const productTitle = `Медовик «Слобода» ${stamp}`;

await cleanupStale('selfstart');

const browser = await chromium.launch();

// --- 1. Самостоятельная регистрация кондитера ---
const sp = await browser.newPage({ viewport: { width: 1360, height: 900 } });
await sp.goto(`${BASE}/`, { waitUntil: 'networkidle' });
await sp.getByRole('button', { name: 'Войти', exact: true }).first().click();
const dlg = sp.getByRole('dialog');
await dlg.waitFor({ state: 'visible', timeout: 8000 });
await dlg.getByRole('tab', { name: 'Регистрация' }).click();
// radio sr-only перехватывается label — кликаем по обёртке
await dlg.locator('label', { hasText: 'Кондитер' }).first().click();
await dlg.locator('#auth-name').fill(shopName);
await dlg.locator('#auth-reg-email').fill(shopEmail);
await dlg.locator('#auth-reg-password').fill('SellerPass2026!');
await dlg.getByRole('button', { name: /Зарегистриров|Создать/ }).click();
await sp.waitForURL(/\/cabinet/, { timeout: 15000 });
ok(true, `кондитер зарегистрирован: ${shopEmail}`);

// --- 2. Рабочее пространство кондитера доступно без админа ---
await sp.goto(`${BASE}/cabinet/catalog`, { waitUntil: 'networkidle' });
const emptyState = await sp.getByText(/Карточек пока нет/).isVisible().catch(() => false);
ok(emptyState, 'каталог кондитера открыт, пустое состояние показано');

// --- 3. Создание карточки товара (на модерацию) ---
await sp.getByRole('button', { name: '+ Новая карточка' }).click();
await sp.locator('#cc-title').fill(productTitle);
await sp.locator('#cc-kind').selectOption('good');
await sp.locator('#cc-price').fill('2400');
await sp.locator('#cc-weight').fill('1200');
await sp.locator('#cc-lead').fill('48');
await sp.locator('#cc-desc').fill('Классический медовик со сметанным кремом, 8 коржей, украшение ягодами.');
const photoInput = sp.locator('input[type="file"]').first();
await photoInput.setInputFiles([{ name: 'cake.png', mimeType: 'image/png', buffer: PNG }]);
await sp.waitForTimeout(600);
await sp.getByRole('button', { name: /Создать карточку/ }).click();
const pendingCard = sp.locator('article', { hasText: productTitle }).first();
const cardShown = await pendingCard.waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false);
ok(cardShown, 'карточка создана и видна в списке');
const cardMeta = await pendingCard.textContent().catch(() => '');
ok(/на модерации|pending/i.test(cardMeta ?? ''), 'статус карточки — на модерации (в публичный каталог не попала)');
await sp.screenshot({ path: `${OUT}/01-conditer-card-pending.png`, fullPage: true });

// --- 4. Публичный каталог НЕ показывает неопубликованный товар ---
const gp = await browser.newPage();
await gp.goto(`${BASE}/catalog`, { waitUntil: 'networkidle' });
await gp.getByPlaceholder(/поиск/i).fill(productTitle).catch(() => {});
await gp.waitForTimeout(800);
const publicVisible = await gp.locator(`a[href*="${encodeURIComponent(productTitle.toLowerCase().replace(/[^a-zа-яё0-9]+/gi, '-').replace(/^-|-$/g, ''))}"]`).first().isVisible().catch(() => false);
const hidden = await gp.getByText(productTitle).first().isVisible().catch(() => false);
ok(!hidden, 'в публичном каталоге черновика нет ✓');

// --- 5. Админ одобряет карточку (модерация; отдельный контекст, сессия кондитера не трогается) ---
const ap = await browser.newPage();
await ap.goto(`${BASE}/`, { waitUntil: 'networkidle' });
await ap.getByRole('button', { name: 'Войти', exact: true }).first().click();
const adlg = ap.getByRole('dialog');
await adlg.waitFor({ state: 'visible' });
await adlg.locator('#auth-email').fill('admin@conditera.ru');
await adlg.locator('#auth-password').fill('Demo1234!');
await adlg.getByRole('button', { name: 'Войти', exact: true }).click();
await ap.waitForTimeout(2500);
// админ-панель: карточка на модерации → «Одобрить»
await ap.goto(`${BASE}/admin`, { waitUntil: 'networkidle' });
await ap.getByRole('tab', { name: 'Модерация' }).click();
// карточки модерации рендерятся как div.card с aria-label «Карточка …»
const modRow = ap.locator(`[aria-label="Карточка ${productTitle}"]`).first();
await modRow.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
const approveBtn = modRow.getByRole('button', { name: /Одобрить|approve/i }).first();
ok(await approveBtn.isVisible().catch(() => false), 'админ видит карточку на модерации');
if (await approveBtn.isVisible().catch(() => false)) {
  await approveBtn.click();
  await ap.waitForTimeout(1000);
}
await ap.context().close();

// --- 6. Кондитер публикует одобренную карточку ---
await sp.reload({ waitUntil: 'networkidle' });
const pubArt = sp.locator('article', { hasText: productTitle }).first();
const pubBtn = pubArt.getByRole('button', { name: /Опубликовать/ });
ok(await pubBtn.waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false), 'после одобрения доступна публикация');
await pubBtn.click();
const published = await pubArt.locator('text=опубликовано').first().waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false);
ok(published, 'карточка опубликована кондитером сам');

// --- 7. Товар появился в публичном каталоге ---
await gp.goto(`${BASE}/catalog`, { waitUntil: 'networkidle' });
await gp.waitForTimeout(800);
const inCatalog = await gp.getByText(productTitle).first().isVisible().catch(() => false);
ok(inCatalog, 'новый товар реален в публичном каталоге');

// --- 8. Покупатель запуска заказывает новый товар → кондитер принимает ---
await gp.context().clearCookies();
await registerBuyer(gp, buyerEmail);
await gp.goto(`${BASE}/catalog`, { waitUntil: 'networkidle' });
await gp.getByText(productTitle).first().click();
await gp.waitForURL(/\/product\//, { timeout: 8000 }).catch(() => {});
await gp.getByRole('button', { name: /В корзину/i }).first().click();
await gp.waitForTimeout(500);
await gp.goto(`${BASE}/checkout`, { waitUntil: 'networkidle' });
if (!(await gp.locator('#cn').inputValue())) await gp.locator('#cn').fill('Мария Петрова');
if (!(await gp.locator('#cp').inputValue())) await gp.locator('#cp').fill('+7 (900) 123-45-67');
await gp.getByRole('button', { name: /Оформить заказ/i }).click();
await gp.waitForURL(/\/cabinet/, { timeout: 20000 });
ok(true, 'покупатель оформил заказ на новый товар');
await sp.goto(`${BASE}/cabinet`, { waitUntil: 'networkidle' });
const newOrder = sp.locator('article', { hasText: 'вы исполнитель' }).filter({ hasText: productTitle }).first();
ok(await newOrder.waitFor({ state: 'visible', timeout: 20000 }).then(() => true).catch(() => false), 'новый кондитер ВИДИТ заказ на свой товар');
const acceptBtn = newOrder.getByRole('button', { name: /Принять заказ/ });
ok(await acceptBtn.waitFor({ state: 'visible', timeout: 10000 }).then(() => true).catch(() => false), 'и может его принять');
await acceptBtn.click();
const accepted = await newOrder.locator('span.rounded-full', { hasText: 'Ожидает оплаты' }).first().waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false);
ok(accepted, 'заказ принят (ожидание оплаты)');
await sp.screenshot({ path: `${OUT}/02-seller-new-order.png`, fullPage: true });
await gp.screenshot({ path: `${OUT}/03-client-ordered.png`, fullPage: true });

await browser.close();

// §3: очистка данных запуска — продавец, покупатель, товар, заказ, уведомления
const removed = await cleanupTestUsers(`e2e-selfstart-%${RUN_ID}%`);
console.log(`  [cleanup] данные запуска удалены (пользователей: ${removed})`);

console.log(failed === 0 ? '[seller-e2e] всё ок' : `[seller-e2e] ЕСТЬ ОШИБКИ: ${failed}`);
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
}

async function registerBuyer(page, email) {
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Войти' }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.waitFor({ state: 'visible', timeout: 8000 });
  await dlg.getByRole('tab', { name: 'Регистрация' }).click();
  await dlg.locator('#auth-name').fill('Покупатель Самозапуск');
  await dlg.locator('#auth-reg-phone').fill('+7 900 000-00-47');
  await dlg.locator('#auth-reg-email').fill(email);
  await dlg.locator('#auth-reg-password').fill('EvaE2E2027!');
  await dlg.getByRole('button', { name: 'Зарегистрироваться' }).click();
  await page.waitForURL('**/cabinet', { timeout: 20000 });
}
