// Минимальная отладка сабмита формы карточки: слушаем консоль, pageerror, все запросы.
const { chromium } = require('/home/z/.npm-global/lib/node_modules/playwright');
const BASE = 'http://127.0.0.1:3000';

(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
  page.on('console', (m) => console.log(`[console:${m.type()}]`, m.text().slice(0, 200)));
  page.on('pageerror', (e) => console.log(`[pageerror]`, String(e).slice(0, 300)));
  page.on('requestfailed', (r) => console.log(`[reqfail]`, r.url().slice(-60), r.failure()?.errorText));
  page.on('request', (r) => { if (r.url().includes('/api/')) console.log(`[req]`, r.method(), r.url().slice(BASE.length)); });
  page.on('response', async (r) => { if (r.url().includes('/api/')) console.log(`[res]`, r.status(), r.url().slice(BASE.length)); });

  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await page.evaluate(async () => {
    await fetch('/api/csrf', { credentials: 'same-origin' });
    const m = document.cookie.match(/(?:^|;\s*)conditera-csrf=([^;]+)/);
    await fetch('/api/auth/login', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'x-csrf-token': m ? decodeURIComponent(m[1]) : '' },
      body: JSON.stringify({ email: 'anna@conditera.ru', password: 'Demo1234!' }),
    });
  });
  await page.goto(`${BASE}/cabinet/catalog`, { waitUntil: 'networkidle' });
  await page.click('text=+ Новая карточка');
  await page.locator('form input').nth(0).fill('Тест сабмита');
  await page.selectOption('form select', { index: 1 });
  await page.locator('input[type="number"]').nth(0).fill('1000');
  console.log('--- submit ---');
  await page.click('button:has-text("Создать карточку")');
  await page.waitForTimeout(3000);
  const state = await page.evaluate(() => {
    const form = document.querySelector('form');
    return {
      formExists: !!form,
      submitBtnDisabled: form?.querySelector('button[type=submit], button:not([type])')?.disabled ?? null,
      toasts: [...document.querySelectorAll('[data-sonner-toast]')].map((t) => t.textContent?.trim()),
    };
  });
  console.log('[state]', JSON.stringify(state));
  await browser.close();
})();
