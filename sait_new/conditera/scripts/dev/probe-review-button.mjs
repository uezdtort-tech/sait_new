// Проба: логин studio@conditera.ru → /cabinet → какие кнопки на карточке payment_reported-заказа.
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://127.0.0.1:3000';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });

await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
await page.getByRole('button', { name: 'Войти', exact: true }).first().click();
const dlg = page.getByRole('dialog');
await dlg.waitFor({ state: 'visible', timeout: 8000 });
await dlg.locator('#auth-email').fill('studio@conditera.ru');
await dlg.locator('#auth-password').fill('Demo1234!');
await dlg.getByRole('button', { name: 'Войти', exact: true }).click();
await page.waitForURL(/\/cabinet/, { timeout: 15000 });
await page.goto(`${BASE}/cabinet`, { waitUntil: 'networkidle' });
await page.waitForTimeout(1500);

const articles = page.locator('article');
const n = await articles.count();
console.log('всего карточек-статей:', n);
for (let i = 0; i < Math.min(n, 6); i++) {
  const a = articles.nth(i);
  const text = (await a.innerText()).slice(0, 220).replace(/\s+/g, ' ');
  const buttons = await a.getByRole('button').allInnerTexts();
  console.log(`--- card ${i}: ${text.slice(0, 140)}`);
  console.log(`    кнопки: ${buttons.join(' | ').slice(0, 240)}`);
}
// Ищем именно последний заказ UK-2026-0308 (payment_reported)
const card = page.locator('article', { hasText: 'UK-2026-0308' }).first();
console.log('карточка UK-2026-0308 найдена:', await card.count());
if (await card.count()) {
  const text = (await card.innerText()).replace(/\s+/g, ' ');
  console.log('текст карточки:', text.slice(0, 300));
  const buttons = await card.getByRole('button').allInnerTexts();
  console.log('кнопки карточки:', JSON.stringify(buttons));
}
await browser.close();
