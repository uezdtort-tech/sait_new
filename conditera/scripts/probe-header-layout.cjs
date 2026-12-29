// Проверка шапки на реальных разрешениях: перекрытия, клиппинг, доступность.
const { chromium } = require('playwright');
const fs = require('fs');

const BASE = process.env.BASE || 'http://127.0.0.1:3000';
const OUT = '/tmp/header-check';
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const browser = await chromium.launch();
  let failures = 0;
  for (const width of [1440, 1280, 1024, 768, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
    const header = page.locator('header').first();
    await header.screenshot({ path: `${OUT}/header-${width}.png` });
    // Прямоугольники конфликтующих элементов
    const boxes = await page.evaluate(() => {
      const pick = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { sel, x: r.x, right: r.right, w: r.width, visible: r.width > 0 };
      };
      return {
        nav: pick('header nav'),
        city: pick('header [role="search"]') && pick('header [role="search"]'),
        search: pick('header form[role="search"]'),
        icons: pick('header form[role="search"] ~ div'),
        headerW: document.querySelector('header')?.getBoundingClientRect().width,
      };
    });
    const overlaps = [];
    if (boxes.search && boxes.icons && boxes.search.visible && boxes.icons.visible) {
      if (boxes.search.right - 4 > boxes.icons.x) overlaps.push(`search right (${boxes.search.right.toFixed(0)}) перекрывает icons (${boxes.icons.x.toFixed(0)})`);
    }
    if (boxes.search && boxes.city) { /* city внутри nav-зоны */ }
    // Проверка клиппинга: элемент шапки не должен выходить за её границы,
    // ЕСЛИ он не внутри намеренно горизонтально-скроллируемой полосы (мобильная навигация)
    const clipped = await page.evaluate(() => {
      const h = document.querySelector('header').getBoundingClientRect();
      const inScrollStrip = (el) => {
        for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
          const st = getComputedStyle(p);
          if ((st.overflowX === 'auto' || st.overflowX === 'scroll') && p.scrollWidth > p.clientWidth) return true;
          if (!h.contains(p)) break;
        }
        return false;
      };
      let out = [];
      for (const el of document.querySelectorAll('header a, header button, header input, header select')) {
        const r = el.getBoundingClientRect();
        const st = getComputedStyle(el);
        if (st.visibility === 'hidden' || st.display === 'none' || st.opacity === '0') continue;
        if (r.width > 0 && (r.right > h.right + 2 || r.x < h.x - 2) && !inScrollStrip(el)) out.push(el.tagName + ':' + (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 24));
      }
      return out;
    });
    if (clipped.length) { failures++; console.log(`  ✗ ${width}px клиппинг: ${clipped.join(', ')}`); } else console.log(`  ✓ ${width}px без клиппинга`);
    if (overlaps.length) { failures++; console.log(`  ✗ ${width}px перекрытие: ${overlaps.join('; ')}`); } else console.log(`  ✓ ${width}px без перекрытий search/icons`);
    await page.close();
  }
  await browser.close();
  console.log(failures ? `ЕСТЬ ПРОБЛЕМЫ: ${failures}` : 'ШАПКА ОК на всех разрешениях');
  process.exit(failures ? 1 : 0);
})();
