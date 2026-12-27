// Скриншоты рабочих пространств + замеры ПОСЛЕ (ТЗ §13.7-13.9)
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
const BASE = process.env.BASE ?? 'http://127.0.0.1:3000';
const OUT = resolve('runtime/logs/ui-rework');
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();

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

// 1. Кондитер → Мастерская
const c1 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const p1 = await c1.newPage();
await login(p1, 'anna@conditera.ru', 'Demo1234!');
await p1.goto(`${BASE}/workshop`, { waitUntil: 'networkidle' });
await p1.waitForTimeout(700);
await p1.screenshot({ path: resolve(OUT, 'ws-workshop.png') });
// сворачивание панели
const foldBtn = p1.locator('button[aria-label="Свернуть панель"]');
if (await foldBtn.count()) { await foldBtn.click(); await p1.waitForTimeout(400); await p1.screenshot({ path: resolve(OUT, 'ws-workshop-folded.png') }); }
await c1.close();

// 2. Админ
const c2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const p2 = await c2.newPage();
await login(p2, 'admin@conditera.ru', 'Demo1234!');
await p2.goto(`${BASE}/admin`, { waitUntil: 'networkidle' });
await p2.waitForTimeout(700);
await p2.screenshot({ path: resolve(OUT, 'ws-admin.png') });
await c2.close();

// 3. Покупатель: регистрация → кабинет
const c3 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const p3 = await c3.newPage();
await p3.goto(`${BASE}/`, { waitUntil: 'networkidle' });
await p3.getByRole('button', { name: 'Войти', exact: true }).first().click();
const dlg3 = p3.getByRole('dialog');
await dlg3.waitFor({ state: 'visible', timeout: 8000 });
await dlg3.getByRole('tab', { name: 'Регистрация' }).click();
const em = `ws-capt-${Date.now().toString(36)}@conditera.ru`;
await dlg3.locator('#auth-name').fill('Вера Примерова');
await dlg3.locator('#auth-reg-phone').fill('+7 900 000-00-00');
await dlg3.locator('#auth-reg-email').fill(em);
await dlg3.locator('#auth-reg-password').fill('Demo1234!');
await dlg3.getByRole('button', { name: 'Зарегистрироваться' }).click();
await p3.waitForURL('**/cabinet', { timeout: 15000 });
await p3.goto(`${BASE}/cabinet`, { waitUntil: 'networkidle' });
await p3.waitForTimeout(700);
await p3.screenshot({ path: resolve(OUT, 'ws-buyer.png') });
await c3.close();

// 4. Studio
const c4 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const p4 = await c4.newPage();
await login(p4, 'studio@conditera.ru', 'Demo1234!');
await p4.goto(`${BASE}/workshop`, { waitUntil: 'networkidle' });
await p4.waitForTimeout(700);
await p4.screenshot({ path: resolve(OUT, 'ws-studio.png') });
await c4.close();

await browser.close();
console.log('done');
