// Проверка механики восстановленного Mega Menu (ТЗ §3.2) — клик/hover/Esc/вне/переходы
import { chromium } from 'playwright';
const BASE = process.env.BASE ?? 'http://127.0.0.1:3000';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
await page.waitForTimeout(600);
const btn = page.locator('header nav button[aria-haspopup="menu"]');
for (const label of ['Весь каталог', 'Рецепты', 'Партнёрам и бизнесу', 'Стать кондитером']) {
  await btn.click();
  await page.waitForTimeout(300);
  await page.locator('[role="menuitem"]', { hasText: label }).first().click();
  await page.waitForTimeout(1100);
  console.log(label, '→', page.url().replace(BASE, ''), '| closed:', (await page.locator('[role="menu"]').count()) === 0);
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
}
const ghost = await page.evaluate(() => document.body.textContent.includes('")'));
console.log('text artifact present:', ghost);
// фокус: Tab с кнопки → первый пункт
await btn.focus();
await page.keyboard.press('Enter');
await page.waitForTimeout(200);
await page.keyboard.press('ArrowDown');
const focused = await page.evaluate(() => document.activeElement?.getAttribute('role'));
console.log('keyboard: menuitem focused after ArrowDown:', focused);
await browser.close();
