// 6 разрешений на ПУБЛИЧНОМ preview: overflow, ключевые элементы, скриншоты.
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const BASE = 'https://preview-chat-f2a51740-19a6-43ad-b95a-2d5251d17918.space-z.ai';
const SHOTS = resolve('runtime/logs/preview-sweep');
mkdirSync(SHOTS, { recursive: true });
const results = [];
const browser = await chromium.launch();
try {
  for (const width of [360, 390, 768, 1024, 1280, 1440]) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/`, { waitUntil: 'networkidle', timeout: 45000 });
    const info = await page.evaluate(() => {
      const d = document.documentElement;
      const header = document.querySelector('header');
      const visible = (sel) => { const el = header?.querySelector(sel); return Boolean(el && el.getClientRects().length > 0); };
      return {
        overflow: d.scrollWidth > d.clientWidth + 2,
        delta: d.scrollWidth - d.clientWidth,
        logo: visible('a[href="/"]'), city: visible('[title="Выбор города"]'),
        cart: visible('[aria-label="Корзина"]'), appearance: visible('[aria-label*="Внешний вид"]'),
        burger: visible('[aria-label="Открыть меню"]'), search: visible('[aria-label="Поиск изделий"]'),
      };
    });
    const expectBurger = width < 1280;
    const ok = !info.overflow && info.logo && info.city && info.cart && info.appearance && info.burger === expectBurger;
    results.push(`${ok ? '✓' : '✗'} ${width}px: overflow=${info.overflow} delta=${info.delta} бургер=${info.burger} поиск=${info.search}`);
    if (!ok) console.log(`✗ ${width}px`, JSON.stringify(info));
    await page.screenshot({ path: resolve(SHOTS, `public-${width}.png`), clip: { x: 0, y: 0, width, height: 160 } });
    await ctx.close();
  }
} finally { await browser.close(); }
writeFileSync(resolve(SHOTS, 'preview-sizes.txt'), results.join('\n'));
console.log(results.join('\n'));
const bad = results.filter((r) => r.startsWith('✗'));
console.log(`\n${results.length - bad.length}/${results.length} прошли`);
process.exit(bad.length ? 1 : 0);
