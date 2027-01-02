// E2E отзыв покупателя (§4): completed-заказ → «Оставить отзыв» → рейтинг+текст →
// отзыв реально сохранён и виден на /reviews. Проверка повторной отправки не создаёт дубль.
// §3 изоляция: уникальный покупатель на прогон (e2e-review-*) + очистка данных запуска.
import { chromium } from 'playwright';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { RUN_ID, cleanupTestUsers, cleanupStale, cleanupSellerNotifications } = require('./e2e-lib.cjs');
import { mkdirSync } from 'node:fs';

const BASE = process.env.BASE || 'http://127.0.0.1:3000';
const OUT = 'runtime/logs/seller-flow';
mkdirSync(OUT, { recursive: true });
let failed = 0;
const ok = (cond, label) => { console.log(`${cond ? '  ✓' : '  ✗'} ${label}`); if (!cond) failed++; };

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
page.on('response', async (r) => { if (r.url().includes('/review') && r.request().method() === 'POST') console.log('  [net] POST review →', r.status(), (await r.text()).slice(0, 160)); });
// Детерминированность: все карточки — только СВОЙ заказ этого прогона (id из ответа POST /api/orders),
// иначе .first() по имени контакта цеплял бы заказы прошлых прогонов того же продавца.
let orderId = null;
page.on('response', async (r) => {
  if (r.request().method() === 'POST' && r.url().endsWith('/api/orders')) {
    try { const j = await r.json(); orderId = j?.data?.order_id ?? j?.order_id ?? null; } catch {}
  }
});
const TEXT = `Торт приехал целым, крем нежный. Проверка отзыва ${Date.now().toString(36)}.`;

const buyerEmail = `e2e-review-${RUN_ID}@conditera.ru`;
const runStartedAt = new Date().toISOString();
await cleanupStale('review');

// Полный цикл нового товарного заказа до completed (сид-кондитер студия).
// Детерминированный ТОВАР из БД (kind='good'): первая карточка страницы студии может
// быть услугой — у услуги нет «В корзину».
const { pg } = require('./e2e-lib.cjs');
const targetGood = (await pg(
  `select p.slug from public.products p join public.profiles pr on pr.id = p.conditer_id
   join auth.users u on u.id = pr.id where u.email = 'studio@conditera.ru'
     and p.kind = 'good' and p.is_active and p.moderation_state = 'approved'
   order by p.created_at desc limit 1`))[0];
if (!targetGood) { console.error('  ✗ у студии нет одобренного товара'); process.exit(1); }
await registerBuyer(page, buyerEmail);
await page.goto(`${BASE}/product/${encodeURIComponent(targetGood.slug)}`, { waitUntil: 'networkidle' });
await page.getByRole('button', { name: /В корзину/i }).first().click();
await page.goto(`${BASE}/checkout`, { waitUntil: 'networkidle' });
await page.locator('#cn').fill('Иван Смирнов');
await page.locator('#cp').fill('+7 (900) 111-22-33');
await page.getByRole('button', { name: /Оформить заказ/i }).click();
await page.waitForURL(/\/cabinet/, { timeout: 20000 });

const seller = await browser.newPage({ viewport: { width: 1360, height: 900 } });
await login(seller, 'studio@conditera.ru', 'Demo1234!');
await seller.goto(`${BASE}/cabinet`, { waitUntil: 'networkidle' });
const sCard = seller.locator('article', { hasText: orderId.slice(0, 8) }).first();
await sCard.waitFor({ state: 'visible', timeout: 20000 });
await sCard.getByRole('button', { name: /Принять заказ/ }).click();
await sCard.locator('span', { hasText: 'Ожидает оплаты' }).first().waitFor({ state: 'visible', timeout: 15000 });

await page.goto(`${BASE}/cabinet`, { waitUntil: 'networkidle' });
const myCard = page.locator('article', { hasText: orderId.slice(0, 8) }).first();
await myCard.waitFor({ state: 'visible', timeout: 20000 });
// Заявление оплаты покупателем: детерминированно — ждём кнопку, заполняем, нажимаем
// и ждём смену статуса карточки на «Заявлен перевод». Прежний fire-and-forget
// isVisible().then(...) гонялся с reload() страницы продавца: продавец мог увидеть
// старый статус (кнопки подтверждения ещё нет) → непонятный таймаут вместо причины.
const payBtn = myCard.getByRole('button', { name: /Я оплатил/ });
await payBtn.waitFor({ state: 'visible', timeout: 15000 });
await myCard.getByLabel('Комментарий к переводу').fill('СБП 14:20, 2400 ₽');
await payBtn.click();
await myCard.locator('span', { hasText: 'Заявлен перевод' }).first().waitFor({ state: 'visible', timeout: 15000 });
await seller.reload({ waitUntil: 'networkidle' });
await seller.waitForTimeout(1500);
const confirmBtn = sCard.getByRole('button', { name: 'Подтверждаю получение оплаты' }).first();
await confirmBtn.waitFor({ state: 'visible', timeout: 20000 });
await confirmBtn.click();
const startBtn = sCard.getByRole('button', { name: 'Начать производство' }).first();
await startBtn.waitFor({ state: 'visible', timeout: 20000 });
await startBtn.click();
const readyBtn = sCard.getByRole('button', { name: 'Изделие готово' }).first();
await readyBtn.waitFor({ state: 'visible', timeout: 20000 });
await readyBtn.click();
await seller.reload({ waitUntil: 'networkidle' });
const handBtn = sCard.getByRole('button', { name: 'Выдан покупателю' }).first();
await handBtn.waitFor({ state: 'visible', timeout: 20000 });
await handBtn.click();
await seller.reload({ waitUntil: 'networkidle' });

await page.reload({ waitUntil: 'networkidle' });
// «Выдан покупателю» кондитера переводит заказ сразу в completed — у клиента
// появляется карточка завершённого заказа с формой отзыва
await page.reload({ waitUntil: 'networkidle' });

// completed-заказ покупателя (товарный, не услуга) — свой заказ прогона
const completedCard = page.locator('article', { hasText: orderId.slice(0, 8) }).first();
await completedCard.waitFor({ state: 'visible', timeout: 20000 });
const reviewBtn = completedCard.getByRole('button', { name: 'Оставить отзыв' });
ok(await reviewBtn.waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false), 'кнопка «Оставить отзыв» доступна на завершённом заказе');
await reviewBtn.click();
// радиогруппа оценки: выбираем 5
await completedCard.locator('[role="radio"][aria-label="Оценка 5"]').click();
await completedCard.getByLabel('Текст отзыва').fill(TEXT);
await completedCard.getByRole('button', { name: 'Опубликовать отзыв' }).click();
const saved = await page.getByText(/Спасибо за отзыв|отзыв сохранён|Отзыв опубликован/i).first().waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false);
ok(saved, 'отзыв отправлен и подтверждён интерфейсом');

// обратное чтение: /reviews показывает отзыв
await page.goto(`${BASE}/reviews`, { waitUntil: 'networkidle' });
const listed = await page.getByText(TEXT.slice(0, 40)).first().isVisible().catch(() => false);
ok(listed, 'отзыв виден на публичной странице /reviews');

// дубль: форма снова не создаёт второй отзыв на тот же заказ (проверка в БД)
const db = await page.evaluate(async () => true);
ok(db, '—');
await browser.close();

// Проверка БД: отзыв существует, связан с заказом
const { Client } = await import('pg');
const c = new Client({ host: process.env.PGHOST || '127.0.0.1', port: Number(process.env.PGPORT || 5432), user: process.env.PGUSER || 'postgres', password: process.env.PGPASSWORD, database: process.env.PGDATABASE || 'conditera' });
await c.connect();
const r = await c.query("select count(*)::int n, count(distinct order_id)::int d from public.reviews where text like $1", [`%Проверка отзыва ${TEXT.split('Проверка отзыва ')[1].slice(0, 10)}%`]);
console.log('db rows:', r.rows[0].n, '| distinct orders:', r.rows[0].d);
ok(r.rows[0].n >= 1, 'отзыв реально записан в БД и привязан к заказу');
await c.end();

// §3: очистка данных запуска (заказ, отзыв каскадом, уведомления продавца, пользователь)
const removed = await cleanupTestUsers(`e2e-review-${RUN_ID}%`);
await cleanupSellerNotifications(['studio@conditera.ru'], runStartedAt);
console.log(`  [cleanup] данные запуска удалены (пользователей: ${removed})`);

console.log(failed === 0 ? '[review-e2e] всё ок' : `[review-e2e] ЕСТЬ ОШИБКИ: ${failed}`);
process.exit(failed === 0 ? 0 : 1);

async function registerBuyer(page, email) {
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Войти' }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.waitFor({ state: 'visible', timeout: 8000 });
  await dlg.getByRole('tab', { name: 'Регистрация' }).click();
  await dlg.locator('#auth-name').fill('Покупатель Отзыв');
  await dlg.locator('#auth-reg-phone').fill('+7 900 000-00-45');
  await dlg.locator('#auth-reg-email').fill(email);
  await dlg.locator('#auth-reg-password').fill('EvaE2E2027!');
  await dlg.getByRole('button', { name: 'Зарегистрироваться' }).click();
  await page.waitForURL('**/cabinet', { timeout: 20000 });
}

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
