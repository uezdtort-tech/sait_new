// E2E: полный жизненный цикл заказа двумя ролями (ТЗ §1.9-16)
// Кондитер принимает → покупатель заявляет оплату → кондитер подтверждает → производство →
// фото → готов → передача → ПОКУПАТЕЛЬ подтверждает получение → отзыв. Один заказ, два контекста.
// §3 изоляция: уникальный покупатель на прогон (e2e-fullcycle-*) + очистка данных запуска.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { RUN_ID, cleanupTestUsers, cleanupStale, cleanupSellerNotifications, pg } = require('./e2e-lib.cjs');

const BASE = process.env.BASE || 'http://127.0.0.1:3000';
const OUT = 'runtime/logs/order-flow';
mkdirSync(OUT, { recursive: true });
let failed = 0;
const ok = (cond, label) => { console.log(`${cond ? '  ✓' : '  ✗'} ${label}`); if (!cond) failed++; };

const buyerEmail = `e2e-fullcycle-${RUN_ID}@conditera.ru`;
const runStartedAt = new Date().toISOString();

await cleanupStale('fullcycle');

// 1×1 белый PNG для загрузки фото готового изделия
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

const browser = await chromium.launch();
const client = await browser.newContext({ viewport: { width: 1360, height: 900 } });
const conditer = await browser.newContext({ viewport: { width: 1360, height: 900 } });
const cp = await client.newPage();
const kp = await conditer.newPage();

let orderId = null;
cp.on('response', async (r) => {
  if (r.request().method() === 'POST' && r.url().endsWith('/api/orders')) {
    try { const j = await r.json(); orderId = j?.data?.order_id ?? j?.order_id ?? null; } catch {}
  }
});

// --- 1. Покупатель запуска создаёт заказ ---
await registerBuyer(cp, buyerEmail);
// Фиксированный продавец + детерминированный ТОВАР (kind='good'): первая карточка страницы
// студии может быть услугой (у услуги нет «В корзину») — сортировка страницы не гарантирует тип.
const targetGood = (await pg(
  `select p.slug, p.title from public.products p join public.profiles pr on pr.id = p.conditer_id
   join auth.users u on u.id = pr.id where u.email = 'studio@conditera.ru'
     and p.kind = 'good' and p.is_active and p.moderation_state = 'approved'
   order by p.created_at desc limit 1`))[0];
if (!targetGood) { console.error('  ✗ у Студии «Сладкий уезд» нет одобренного товара'); process.exit(1); }
await cp.goto(`${BASE}/product/${encodeURIComponent(targetGood.slug)}`, { waitUntil: 'networkidle' });
await cp.getByRole('button', { name: /В корзину/i }).first().click();
await cp.waitForTimeout(500);
await cp.goto(`${BASE}/checkout`, { waitUntil: 'networkidle' });
if (!(await cp.locator('#cn').inputValue())) await cp.locator('#cn').fill('Мария Петрова');
if (!(await cp.locator('#cp').inputValue())) await cp.locator('#cp').fill('+7 (900) 123-45-67');
await cp.getByRole('button', { name: /Оформить заказ/i }).click();
await cp.waitForURL(/\/cabinet/, { timeout: 20000 });
await cp.waitForTimeout(1000);
ok(!!orderId, `заказ создан: ${orderId ? orderId.slice(0, 8) : 'нет id'}`);

// --- 2. Кондитер видит и принимает заказ ---
// Первый товар каталога принадлежит Студии «Сладкий уезд» — её аккаунт и принимает заказ
await login(kp, 'studio@conditera.ru', 'Demo1234!');
await kp.goto(`${BASE}/cabinet`, { waitUntil: 'networkidle' });
const kArt = () => kp.locator('article', { hasText: orderId.slice(0, 8) });
await kArt().first().waitFor({ state: 'visible', timeout: 15000 });
ok(await kArt().first().locator('text=вы исполнитель').isVisible(), 'кондитер видит заказ покупателя');
await kArt().first().getByRole('button', { name: /Принять заказ/ }).click();
await waitForStatus(kArt, 'Ожидает оплаты', 'кондитер принял → ожидание оплаты');

// --- 3. Покупатель заявляет перевод (статус менялся на сервере — перезагружаем кабинет) ---
const cArt = () => cp.locator('article', { hasText: orderId.slice(0, 8) });
await cp.reload({ waitUntil: 'networkidle' });
await cArt().first().getByRole('textbox', { name: 'Комментарий к переводу' }).fill('СБП 14:32, 3 500 ₽, Т-Банк');
await cArt().first().getByRole('button', { name: /Я оплатил/ }).click();
await waitForStatus(cArt, 'Заявлен перевод', 'покупатель заявил о переводе');

// --- 4. Кондитер подтверждает оплату (прямые расчёты, M4) ---
await kp.reload({ waitUntil: 'networkidle' });
await kArt().first().getByRole('button', { name: /Подтверждаю получение оплаты/ }).click();
await waitForStatus(kArt, 'Оплата подтверждена', 'кондитер подтвердил оплату');

// --- 5-6. Производство, фото готового изделия (свой экшен → router.refresh обновит вид) ---
await kArt().first().getByRole('button', { name: /Начать производство/ }).click();
await waitForStatus(kArt, 'В производстве', 'производство начато');
const fileInput = kArt().first().locator('input[type="file"]');
await fileInput.setInputFiles([{ name: 'ready.png', mimeType: 'image/png', buffer: PNG }]);
await kArt().first().getByRole('button', { name: /Изделие готово/ }).click();
await waitForStatus(kArt, 'Готов', 'изделие готово, фото приложено');

// --- 7. Покупатель видит фото и ПОДТВЕРЖДАЕТ ПОЛУЧЕНИЕ ---
await cp.reload({ waitUntil: 'networkidle' });
ok(await cArt().first().getByText('Фото готового изделия от кондитера').isVisible(), 'покупатель видит фото готового изделия');
await cArt().first().getByRole('button', { name: /Подтверждаю получение/ }).click();
await waitForStatus(cArt, 'Завершён', 'покупатель подтвердил получение → завершён');

// --- 8. Отзыв покупателя ---
await cArt().first().getByRole('button', { name: /Оставить отзыв/ }).click();
await cArt().first().getByRole('radio', { name: 'Оценка 5' }).click();
await cArt().first().getByRole('textbox', { name: 'Текст отзыва' }).fill('Торт великолепный, доставили вовремя, спасибо!');
await cArt().first().getByRole('button', { name: /Опубликовать отзыв/ }).click();
await cp.waitForTimeout(800);
ok(!(await cArt().first().getByRole('button', { name: /Опубликовать отзыв/ }).isVisible().catch(() => false)), 'отзыв опубликован (форма закрылась)');

// --- 9. Кондитер видит завершение ---
await kp.reload({ waitUntil: 'networkidle' });
ok(await kArt().first().getByText(/Заказ завершён\. Средства получены прямым расчётом/).isVisible(), 'кондитер видит завершение (прямой расчёт)');
await cp.screenshot({ path: `${OUT}/06-client-completed.png`, fullPage: true });
await kp.screenshot({ path: `${OUT}/07-conditer-completed.png`, fullPage: true });

await browser.close();

// §3: очистка данных запуска (заказ с отзывом, расчёты, уведомления продавца, пользователь)
const removed = await cleanupTestUsers(`e2e-fullcycle-${RUN_ID}%`);
await cleanupSellerNotifications(['studio@conditera.ru'], runStartedAt);
console.log(`  [cleanup] данные запуска удалены (пользователей: ${removed})`);

console.log(failed === 0 ? '[order-fullcycle] всё ок' : `[order-fullcycle] ЕСТЬ ОШИБКИ: ${failed}`);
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
  await dlg.locator('#auth-name').fill('Покупатель Цикл');
  await dlg.locator('#auth-reg-phone').fill('+7 900 000-00-44');
  await dlg.locator('#auth-reg-email').fill(email);
  await dlg.locator('#auth-reg-password').fill('EvaE2E2027!');
  await dlg.getByRole('button', { name: 'Зарегистрироваться' }).click();
  await page.waitForURL('**/cabinet', { timeout: 20000 });
}
async function waitForStatus(artFn, label, title, timeout = 15000) {
  const found = await artFn().first().locator('span.rounded-full', { hasText: label }).first().waitFor({ state: 'visible', timeout }).then(() => true).catch(() => false);
  ok(found, title);
  return found;
}
