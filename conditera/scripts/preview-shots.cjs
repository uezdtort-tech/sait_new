// Предварительный просмотр редизайна: свежие скриншоты ключевых страниц → download/preview/.
const { chromium } = require('/home/z/.npm-global/lib/node_modules/playwright');
const { mkdirSync } = require('node:fs');

const OUT = '/home/z/my-project/download/preview';
mkdirSync(OUT, { recursive: true });

const BASE = 'http://127.0.0.1:3000';

(async () => {
  const browser = await chromium.launch();

  // --- Desktop 1440px ---
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await ctx.newPage();

  async function shot(name, url, { full = true, before } = {}) {
    try {
      if (before) await before(page);
      await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
      await page.waitForTimeout(800);
      await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: full });
      console.log(`[shot] ${name}: ok`);
    } catch (e) {
      console.error(`[shot] ${name}: FAIL ${e.message.slice(0, 80)}`);
    }
  }

  await shot('01-home', `${BASE}/`);
  await shot('02-catalog', `${BASE}/catalog`);
  await shot('03-product', `${BASE}/product/tor-medovik-uezdnyy`);
  await shot('04-conditers', `${BASE}/conditers`);
  await shot('05-conditer-profile', `${BASE}/conditer/11111111-1111-4111-8111-111111111111`);
  await shot('06-checkout', `${BASE}/checkout`, {
    before: async (p) => {
      // наполняем корзину (zustand-persist в localStorage) до перехода
      await p.goto(`${BASE}/product/tor-medovik-uezdnyy`, { waitUntil: 'domcontentloaded' });
      await p.evaluate(() => {
        localStorage.setItem('conditera-cart', JSON.stringify({
          state: { items: [
            { productId: 'b0000000-0000-4000-8000-000000000001', slug: 'tor-medovik-uezdnyy', title: 'Торт «Медовик уездный»', priceMinor: 249000, qty: 1, conditerId: '11111111-1111-4111-8111-111111111111', conditerName: 'Анна «Уездный кондитер»' },
            { productId: 'b0000000-0000-4000-8000-000000000005', slug: 'makaroni-12', title: 'Макарони ассорти (12 шт.)', priceMinor: 159000, qty: 2, conditerId: '11111111-1111-4111-8111-111111111111', conditerName: 'Анна «Уездный кондитер»' },
          ] },
          version: 0,
        }));
      });
    },
  });

  // Кабинет: вход демо-клиентом через API (CSRF double-submit: сначала GET /api/csrf, потом POST с заголовком)
  await page.request.get(`${BASE}/api/csrf`);
  const csrfCookie = (await ctx.cookies()).find((c) => c.name === 'conditera-csrf');
  const login = await page.request.post(`${BASE}/api/auth/login`, {
    data: { email: 'client@conditera.ru', password: 'Demo1234!' },
    headers: csrfCookie ? { 'x-csrf-token': csrfCookie.value } : {},
  });
  console.log(`[login] status: ${login.status()}`);
  await shot('07-cabinet', `${BASE}/cabinet`);
  await shot('08-assistant', `${BASE}/assistant`);

  // --- Mobile 375px ---
  const mctx = await browser.newContext({ viewport: { width: 375, height: 812 } });
  const mpage = await mctx.newPage();
  async function mshot(name, url) {
    try {
      await mpage.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
      await mpage.waitForTimeout(800);
      await mpage.screenshot({ path: `${OUT}/${name}.png` });
      console.log(`[shot] ${name}: ok`);
    } catch (e) {
      console.error(`[shot] ${name}: FAIL ${e.message.slice(0, 80)}`);
    }
  }
  await mshot('09-mobile-home', `${BASE}/`);
  await mshot('10-mobile-catalog', `${BASE}/catalog`);

  await browser.close();
})();
