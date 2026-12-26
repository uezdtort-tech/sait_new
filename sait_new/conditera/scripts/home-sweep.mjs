// Локальная проверка новой главной: секции, боковая/нижняя навигация, карточка мастера
// с реальными коллекциями, консоль, 6 разрешений. Скриншоты — runtime/logs/home-sweep/.
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const BASE = process.env.BASE ?? 'http://127.0.0.1:3000';
const SHOTS = resolve('runtime/logs/home-sweep');
mkdirSync(SHOTS, { recursive: true });
const results = [];
const note = (ok, name, detail = '') => { results.push(`${ok ? '✓' : '✗'} ${name}${detail && !ok ? ' — ' + detail : ''}`); if (!ok) console.log(`✗ ${name} ${detail}`); };

const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 100)); });

  await page.goto(`${BASE}/`, { waitUntil: 'networkidle', timeout: 45000 });
  note(await page.getByRole('heading', { name: 'Найдите своего кондитера' }).isVisible(), 'Hero: «Найдите своего кондитера»');
  note(await page.getByRole('navigation', { name: 'Разделы платформы' }).isVisible(), 'Боковая навигация видна на 1440');
  const sideGroups = await page.locator('nav[aria-label="Разделы платформы"] nav > div').count();
  note(sideGroups >= 4, `Боковая: группы разделов (${sideGroups})`);
  const showCases = await page.locator('article[aria-label^="Кондитер"]').count();
  note(showCases >= 2, `Карточки мастеров (${showCases})`);
  const tiles = await page.locator('a[href*="&conditer="]:visible').count();
  note(tiles >= 4, `Плитки коллекций с фильтром каталога (${tiles})`);
  const fresh = await page.locator('section[aria-labelledby="fresh-heading"] article').count();
  note(fresh >= 4, `Свежие работы (${fresh})`);
  const cats = await page.locator('a[href^="/catalog?cat="]:not([href*="conditer"])').count();
  note(cats >= 6, `Категории (${cats})`);
  note(await page.getByRole('heading', { name: /Опишите желание|Не знаете, что выбрать/ }).first().isVisible(), 'Секция «Описать желание»');
  note(await page.locator('section[aria-labelledby="services-heading"] a').count() >= 4, 'Услуги кондитеров');
  note(await page.locator('section[aria-labelledby="reviews-heading"] figure').count() >= 1, 'Отзывы');
  await page.screenshot({ path: resolve(SHOTS, 'local-home-1440.png') });
  note(errs.filter((e) => !/net::|favicon/.test(e)).length === 0, 'Консоль: без ошибок', errs.slice(0, 2).join('|'));

  // Переход из коллекции в каталог мастера
  const card = page.locator('article[aria-label^="Кондитер"]').first();
  await card.locator('a[href^="/catalog?cat="]').first().click();
  await page.waitForURL('**/catalog**', { timeout: 30000 });
  await page.waitForLoadState('networkidle');
  const url = new URL(page.url());
  note(url.pathname === '/catalog' && url.searchParams.has('cat') && url.searchParams.has('conditer'), `Коллекция → каталог с фильтрами (${url.pathname}?${url.searchParams})`);
  await page.goBack({ waitUntil: 'networkidle' });

  // Мобильный 390: нижняя навигация, без overflow, карточка мастера
  const mc = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const mp = await mc.newPage();
  await mp.goto(`${BASE}/`, { waitUntil: 'networkidle', timeout: 45000 });
  note(await mp.getByRole('navigation', { name: 'Быстрые действия' }).isVisible(), 'Нижняя навигация на мобильном');
  note((await mp.getByRole('navigation', { name: 'Разделы платформы' }).count()) === 0, 'Боковая скрыта на мобильном');
  const mOverflow = await mp.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2);
  note(!mOverflow, 'Мобильный 390: без горизонтальной прокрутки');
  const cartBadge = await mp.locator('nav[aria-label="Быстрые действия"] a[href="/checkout"]').isVisible();
  note(cartBadge, 'Нижняя: Корзина доступна большим пальцем');
  await mp.screenshot({ path: resolve(SHOTS, 'local-home-390.png') });
  await mc.close();
  await ctx.close();

  // 360 / 768 / 1024 / 1280: overflow
  for (const width of [360, 768, 1024, 1280]) {
    const c = await browser.newContext({ viewport: { width, height: 900 } });
    const p = await c.newPage();
    await p.goto(`${BASE}/`, { waitUntil: 'networkidle', timeout: 45000 });
    const ov = await p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2);
    note(!ov, `${width}px: без overflow`);
    await p.screenshot({ path: resolve(SHOTS, `local-home-${width}.png`) });
    await c.close();
  }
} finally {
  await browser.close();
}
writeFileSync(resolve(SHOTS, 'home-sweep.txt'), results.join('\n'));
const bad = results.filter((r) => r.startsWith('✗'));
console.log(`\nитог: ${results.length - bad.length}/${results.length}`);
process.exit(bad.length ? 1 : 0);
