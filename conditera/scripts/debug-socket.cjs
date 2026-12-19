// Диагностика подключения socket.io на /support: console + network.
const { chromium } = require('/home/z/.npm-global/lib/node_modules/playwright');

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.on('console', (m) => console.log('[console]', m.type(), m.text().slice(0, 300)));
  page.on('request', (r) => { if (r.url().includes('socket.io')) console.log('[req]', r.method(), r.url().slice(0, 110)); });
  page.on('response', (r) => { if (r.url().includes('socket.io')) console.log('[resp]', r.status(), r.url().slice(0, 110)); });
  page.on('requestfailed', (r) => { if (r.url().includes('socket.io')) console.log('[failed]', r.failure()?.errorText, r.url().slice(0, 110)); });

  await page.goto('http://127.0.0.1:3000/login', { waitUntil: 'networkidle' });
  await page.getByLabel('Электронная почта').fill('client@conditera.ru');
  await page.getByLabel('Пароль', { exact: true }).fill('Demo1234!');
  await page.locator('form:has(#auth-email)').getByRole('button', { name: 'Войти' }).click();
  await page.waitForURL(/cabinet|support/, { timeout: 15000 });
  await page.goto('http://127.0.0.1:3000/support', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(12000);
  const st = await page.locator('section[aria-label="Чат"] header span').innerText().catch(() => 'нет');
  console.log('[итог] статус в шапке чата:', st);
  await browser.close();
})();
