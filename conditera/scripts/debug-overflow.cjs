// Диагностика горизонтального переполнения: какие элементы шире viewport
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:3000';

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 375, height: 720 } });
  await page.goto(`${BASE}/product/tor-medovik-uezdnyy`);
  await page.waitForLoadState('networkidle');
  const wide = await page.evaluate(() => {
    const out = [];
    const vw = document.documentElement.clientWidth;
    document.querySelectorAll('header *').forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.height > 0 && r.width > 40) {
        out.push(`${el.tagName}.${String(el.className).slice(0, 70)} w=${Math.round(r.width)} :: ${String(el.className).slice(0,50)}`);
      }
    });
    return out.slice(0, 12);
  });
  console.log(wide.join('\n') || 'широких элементов не найдено');
  await browser.close();
})();
