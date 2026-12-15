// Скриншоты редизайна для визуальной проверки (главная, каталог, товар, корзина).
const { chromium } = require('/home/z/.npm-global/lib/node_modules/playwright');

const PAGES = [
  ['home', 'http://127.0.0.1:3000/'],
  ['catalog', 'http://127.0.0.1:3000/catalog'],
  ['product', 'http://127.0.0.1:3000/product/tor-medovik-uezdnyy'],
  ['checkout', 'http://127.0.0.1:3000/checkout'],
  ['conditers', 'http://127.0.0.1:3000/conditers'],
];

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await ctx.newPage();
  for (const [name, url] of PAGES) {
    await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 }).catch((e) => console.error(name, 'goto:', e.message.slice(0, 60)));
    await page.waitForTimeout(600);
    await page.screenshot({ path: `/tmp/render/shot-${name}.png`, fullPage: name === 'home' || name === 'catalog' });
    console.log(`[shot] ${name}: ok`);
  }
  // Мобильная ширина главной (адаптивность референса)
  const mctx = await browser.newContext({ viewport: { width: 375, height: 812 } });
  const mpage = await mctx.newPage();
  await mpage.goto('http://127.0.0.1:3000/', { waitUntil: 'networkidle', timeout: 30000 }).catch(() => {});
  await mpage.waitForTimeout(600);
  await mpage.screenshot({ path: '/tmp/render/shot-mobile-home.png' });
  console.log('[shot] mobile-home: ok');

  // Корзина с товарами (zustand-persist в localStorage)
  await page.goto('http://127.0.0.1:3000/product/tor-medovik-uezdnyy', { waitUntil: 'networkidle' }).catch(() => {});
  await page.evaluate(() => {
    localStorage.setItem('conditera-cart', JSON.stringify({
      state: { items: [
        { productId: 'b0000000-0000-4000-8000-000000000001', slug: 'tor-medovik-uezdnyy', title: 'Торт «Медовик уездный»', priceMinor: 249000, qty: 1, conditerId: '11111111-1111-4111-8111-111111111111', conditerName: 'Анна «Уездный кондитер»' },
        { productId: 'b0000000-0000-4000-8000-000000000005', slug: 'makaroni-12', title: 'Макарони ассорти (12 шт.)', priceMinor: 159000, qty: 2, conditerId: '11111111-1111-4111-8111-111111111111', conditerName: 'Анна «Уездный кондитер»' },
      ] },
      version: 0,
    }));
  });
  await page.goto('http://127.0.0.1:3000/checkout', { waitUntil: 'networkidle' }).catch(() => {});
  await page.waitForTimeout(700);
  await page.screenshot({ path: '/tmp/render/shot-checkout.png', fullPage: true });
  console.log('[shot] checkout-full: ok');

  await browser.close();
})();
