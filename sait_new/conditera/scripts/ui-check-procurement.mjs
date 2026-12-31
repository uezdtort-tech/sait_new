// Визуальная проверка рабочего места кондитера: вкладки закупочного контура
// на настольном и мобильном экране (ТЗ §14). Скриншоты в /tmp/render/proc-*.png.
import { chromium } from 'playwright';

const BASE = process.env.CONDITERA_BASE_URL || 'http://127.0.0.1:3000';
const OUT = '/tmp/render';
import { mkdirSync } from 'node:fs';
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
async function shoot(width, height, tag) {
  const ctx = await browser.newContext({ viewport: { width, height } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await page.fill('input[type="email"]', 'studio@conditera.ru');
  await page.fill('input[type="password"]', 'Demo1234!');
  await page.click('button[type="submit"]');
  await page.waitForURL(/cabinet|workshop/, { timeout: 20000 }).catch(() => {});
  await page.goto(`${BASE}/workshop/warehouse`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${OUT}/proc-${tag}-stock.png`, fullPage: false });
  // вкладка «Снабжение»
  const tabs = page.locator('button', { hasText: 'Снабжение' });
  if (await tabs.count()) {
    await tabs.first().click();
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `${OUT}/proc-${tag}-hub.png`, fullPage: false });
    for (const [label, name] of [['Партии', 'batches'], ['Приёмка', 'receipts'], ['Поставщики', 'suppliers'], ['Инвентаризация', 'inventory']]) {
      const b = page.locator('button', { hasText: label }).last();
      if (await b.count()) {
        await b.click();
        await page.waitForTimeout(900);
        await page.screenshot({ path: `${OUT}/proc-${tag}-${name}.png`, fullPage: false });
      }
    }
    // потребность
    const needs = page.locator('button', { hasText: 'Потребность в закупке' }).first();
    if (await needs.count()) {
      await needs.click();
      await page.waitForTimeout(900);
      await page.screenshot({ path: `${OUT}/proc-${tag}-needs.png`, fullPage: false });
    }
  }
  await ctx.close();
}
await shoot(1440, 900, 'desktop');
await shoot(390, 844, 'mobile');
await browser.close();
console.log('screenshots done');
