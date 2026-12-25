// Кабинетные скриншоты (desktop): покупатель, кондитер, мастерская. Retry с паузой (rate limit логинов).
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const OUT = '/tmp/ui-review';
mkdirSync(OUT, { recursive: true });

async function login(page, email, password = 'Demo1234!') {
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Войти', exact: true }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.waitFor({ state: 'visible', timeout: 8000 });
  await dlg.locator('#auth-email').fill(email);
  await dlg.locator('#auth-password').fill(password);
  await dlg.getByRole('button', { name: 'Войти', exact: true }).click();
  await page.waitForURL(/\/cabinet/, { timeout: 20000 });
}

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const p = await ctx.newPage();

  await new Promise((r) => setTimeout(r, 70000)); // пауза: rate limit 10/60с скользящее окно
  try {
    await login(p, 'client@conditera.ru');
    await p.waitForTimeout(1200);
    await p.screenshot({ path: `${OUT}/d-cabinet-client.png`, fullPage: false });
    console.log('d-cabinet-client OK');
    await p.getByRole('button', { name: 'Выйти' }).click().catch(() => {});
    await p.waitForTimeout(1000);
  } catch (e) { console.error('client login fail:', e.message.split('\n')[0]); }

  await new Promise((r) => setTimeout(r, 70000));
  try {
    await login(p, 'anna@conditera.ru');
    await p.waitForTimeout(1200);
    await p.screenshot({ path: `${OUT}/d-cabinet-conditer.png`, fullPage: false });
    console.log('d-cabinet-conditer OK');
    await p.goto(`${BASE}/workshop`, { waitUntil: 'networkidle' });
    await p.waitForTimeout(800);
    await p.screenshot({ path: `${OUT}/d-workshop.png`, fullPage: false });
    console.log('d-workshop OK');
    await p.goto(`${BASE}/cabinet/catalog`, { waitUntil: 'networkidle' });
    await p.waitForTimeout(800);
    await p.screenshot({ path: `${OUT}/d-conditer-catalog.png`, fullPage: false });
    console.log('d-conditer-catalog OK');
  } catch (e) { console.error('conditer login fail:', e.message.split('\n')[0]); }

  await browser.close();
  console.log('DONE');
})();
