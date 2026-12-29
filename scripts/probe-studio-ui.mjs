// Диагностика UI: кабинет студии на staging — что внутри карточки заказа 47de2bb5
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://127.0.0.1:3100';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
page.on('response', (r) => { if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${r.url().slice(0, 120)}`); });

// вход через UI
await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
await page.getByLabel('Электронная почта').fill('studio@conditera.ru');
await page.getByLabel('Пароль', { exact: true }).fill('Demo1234!');
await page.locator('form:has(#auth-email)').getByRole('button', { name: 'Войти' }).click();
await page.waitForURL(/cabinet/, { timeout: 15000 });
await page.goto(`${BASE}/cabinet`, { waitUntil: 'networkidle' });
await page.waitForLoadState('networkidle');
await page.waitForTimeout(1200);

const card = page.locator('article', { hasText: '47de2bb5' }).first();
const visible = await card.isVisible().catch(() => false);
console.log('карточка 47de2bb5 видима:', visible);
if (visible) {
  const text = (await card.innerText()).replace(/\n+/g, ' | ');
  console.log('ТЕКСТ КАРТОЧКИ:', text.slice(0, 600));
  const buttons = await card.getByRole('button').allInnerTexts();
  console.log('КНОПКИ:', JSON.stringify(buttons));
} else {
  const all = await page.locator('article').count();
  console.log('всего article на странице:', all);
  const body = (await page.locator('main').innerText().catch(() => page.locator('body').innerText())).replace(/\n+/g, ' | ');
  console.log('ТЕКСТ СТРАНИЦЫ:', body.slice(0, 500));
}
console.log('ОШИБКИ КОНСОЛИ/СЕТИ:', errors.length ? errors.slice(0, 8) : 'нет');
await browser.close();
