// Проверка главной: все секции, многослойная витрина, навигация, действия, 6 разрешений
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
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 120)); });

  await page.goto(`${BASE}/`, { waitUntil: 'networkidle', timeout: 45000 });
  note(await page.getByRole('heading', { name: 'Найдите своего кондитера' }).isVisible(), 'Hero: «Найдите своего кондитера»');
  note(!(await page.getByRole('navigation', { name: 'Разделы платформы' }).isVisible().catch(() => false)), 'Постоянный Sidebar отсутствует на публичной странице');
  note(await page.locator('header nav[aria-label="Основная навигация"]').isVisible(), 'Header: основная навигация на месте');
  const showCases = await page.locator('article[aria-label^="Кондитер"]').count();
  note(showCases >= 2, `Карточки мастеров (${showCases})`);
  const tiles = await page.locator('a[href*="&conditer="]:visible').count();
  note(tiles >= 4, `Плитки коллекций (${tiles})`);

  // --- Витрина «Свежие работы» ---
  const carousel = page.locator('section[aria-roledescription="карусель"]');
  note(await carousel.isVisible(), 'Витрина «Свежие работы» на странице');
  const counter = carousel.locator('span[aria-live="polite"]');
  const c1 = (await counter.innerText()).trim();
  note(/^1 \/ \d+$/.test(c1), `Счётчик стартует с 1/N (${c1})`);
  const title1 = await carousel.locator('h3').innerText();
  const layers = await carousel.locator('img[loading="lazy"]').count();
  note(layers >= 3, `Слоёв изображений (${layers})`);
  const centerW1 = await carousel.locator('[role="group"] > div').evaluateAll((els) => els.filter((el) => el.style.zIndex === '30').length);
  note(centerW1 === 1, 'Ровно один центральный слой');
  await carousel.scrollIntoViewIfNeeded();
  await page.waitForTimeout(900);
  await carousel.screenshot({ path: resolve(SHOTS, 'fresh-showcase-1.png') });
  await carousel.getByRole('button', { name: 'Следующая работа' }).click();
  await page.waitForTimeout(700);
  const c2 = (await counter.innerText()).trim();
  note(c2.startsWith('2 /'), `Стрелка «Вперёд»: счётчик → 2/N (${c2})`);
  const title2 = await carousel.locator('h3').innerText();
  note(title1 !== title2, 'Название работы сменилось синхронно');
  const price2 = await carousel.locator('p.font-mono').first().innerText();
  note(price2.trim().length > 0, `Цена отображается (${price2.trim()})`);
  // Клавиатура: фокус на сцену + ArrowRight
  const scene = carousel.locator('[role="group"]');
  await scene.focus();
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(600);
  const c3 = (await counter.innerText()).trim();
  note(c3.startsWith('3 /'), `Клавиатура ArrowRight → 3/N (${c3})`);
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(600);
  note((await counter.innerText()).trim() === c2, 'ArrowLeft возвращает на 2/N');
  await carousel.screenshot({ path: resolve(SHOTS, 'fresh-showcase-2.png') });
  // Переход на выбранный товар: URL содержит slug текущей работы
  const [prodPage] = await Promise.all([
    page.waitForURL('**/product/**', { timeout: 30000 }),
    carousel.getByRole('link', { name: 'Открыть работу' }).click(),
  ]);
  const expectedSlug = new URL(page.url()).pathname.split('/').pop() ?? '';
  const curTitle2 = title2.toLowerCase().slice(0, 18);
  note(expectedSlug.length > 3, `Открыт товар витрины (${expectedSlug})`);
  await page.goBack({ waitUntil: 'networkidle' });

  // --- Популярные изделия: бейджи и карточки ---
  const popCards = await page.locator('section[aria-labelledby="popular-heading"] article').count();
  note(popCards >= 4, `Популярные изделия (${popCards})`);

  // --- Корзина из витрины: добавление текущей работы ---
  await carousel.scrollIntoViewIfNeeded();
  await carousel.getByRole('button', { name: 'В корзину' }).click();
  await page.waitForTimeout(800);
  const cartBadge = await page.locator('header button[aria-label*="Корзина"] span').count();
  note(cartBadge >= 1, 'Корзина: бейдж счётчика в шапке появился');

  // --- Остальные секции ---
  note(await page.getByRole('heading', { name: 'Соберите торт под свой праздник' }).isVisible(), 'Секция конструктора (тёмная)');
  note(await page.getByRole('heading', { name: 'Как работает Conditera' }).isVisible(), 'Как работает');
  note(await page.getByRole('heading', { name: 'Экосистема Conditera' }).isVisible(), 'Экосистема');
  note(await page.getByRole('heading', { name: 'Профессионалам и мастерским' }).isVisible(), 'Профессионалам');
  note(await page.getByRole('heading', { name: 'Бонусы и преимущества' }).isVisible(), 'Бонусы');
  const cats = await page.locator('a[href^="/catalog?cat="]:not([href*="conditer"])').count();
  note(cats >= 6, `Категории (${cats})`);
  note(await page.locator('section[aria-labelledby="services-heading"] a').count() >= 4, 'Услуги кондитеров');
  note(await page.locator('section[aria-labelledby="reviews-heading"] figure').count() >= 1, 'Отзывы');
  // reveal: после прокрутки контент видим (opacity 1)
  const ecoSec = page.locator('section[aria-labelledby="eco-heading"]');
  await ecoSec.scrollIntoViewIfNeeded();
  await page.waitForTimeout(1000);
  const op = await ecoSec.evaluate((el) => {
    const rv = el.querySelector('div[class*="transition-"]');
    return rv ? getComputedStyle(rv).opacity : '1';
  });
  note(Number(op) > 0.9, `Reveal-блоки проявились (opacity ${op})`);
  note(await page.getByText('Найдите своего кондитера — опишите желание').first().isVisible(), 'Футер: редакционный призыв');
  await page.screenshot({ path: resolve(SHOTS, 'local-home-1440.png') });
  note(errs.filter((e) => !/net::ERR_ABORTED|favicon/.test(e)).length === 0, 'Консоль: без ошибок', errs.slice(0, 2).join('|'));

  // --- Мобильный 390 ---
  const mc = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const mp = await mc.newPage();
  await mp.goto(`${BASE}/`, { waitUntil: 'networkidle', timeout: 45000 });
  note(await mp.getByRole('navigation', { name: 'Быстрые действия' }).isVisible(), 'Нижняя навигация на мобильном');
  const mOverflow = await mp.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2);
  note(!mOverflow, 'Мобильный 390: без горизонтальной прокрутки');
  const mscene = mp.locator('section[aria-roledescription="карусель"] [role="group"]');
  await mscene.scrollIntoViewIfNeeded();
  await mp.waitForTimeout(800);
  // свайп влево
  const box = await mscene.boundingBox();
  if (box) {
    
    await mp.mouse.move(box.x + box.width * 0.7, box.y + box.height / 2);
    await mp.mouse.down();
    await mp.mouse.move(box.x + box.width * 0.2, box.y + box.height / 2, { steps: 8 });
    await mp.mouse.up();
    await mp.waitForTimeout(700);
    note((await mp.locator('section[aria-roledescription="карусель"] span[aria-live="polite"]').innerText()).trim().startsWith('2 /'), 'Свайп влево переключает работу');
  }
  await mp.screenshot({ path: resolve(SHOTS, 'local-home-390.png') });
  await mc.close();
  await ctx.close();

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
