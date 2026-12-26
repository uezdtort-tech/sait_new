// Проверка шапки и навигации: 6 ширин + фактические действия
// (dropdown «Ещё»: Escape/клик-вне/клавиатура; «Внешний вид»: тема+схема и persist;
// мобильное меню: поиск/избранное; город: список из API; консольные ошибки).
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const BASE = 'http://127.0.0.1:3000';
const SHOTS = resolve('runtime/logs/header-sweep');
mkdirSync(SHOTS, { recursive: true });

const results = [];
const note = (ok, name, detail = '') => { results.push({ ok, name, detail }); if (!ok) console.log(`✗ ${name}${detail ? ' — ' + detail : ''}`); };

const browser = await chromium.launch();
try {
  // --- адаптив: 6 ширин ---
  for (const width of [360, 390, 768, 1024, 1280, 1440]) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 } });
    const errs = [];
    ctx.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 100)); });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
    const info = await page.evaluate(() => {
      const d = document.documentElement;
      const header = document.querySelector('header');
      const inside = (sel) => Boolean(header?.querySelector(sel));
      const visible = (sel) => {
        const el = header?.querySelector(sel);
        return Boolean(el && el.getClientRects().length > 0);
      };
      return {
        overflow: d.scrollWidth > d.clientWidth + 2,
        scrollDelta: d.scrollWidth - d.clientWidth,
        logo: inside('a[href="/"]'),
        city: inside('[title="Выбор города"]'),
        cart: inside('[aria-label="Корзина"]'),
        appearance: inside('[aria-label*="Внешний вид"]'),
        burger: visible('[aria-label="Открыть меню"]'),
        navPills: header?.querySelectorAll('nav[aria-label="Основная навигация"] a').length ?? 0,
        headerH: header?.getBoundingClientRect().height ?? 0,
      };
    });
    const shot = resolve(SHOTS, `header-${width}.png`);
    await page.screenshot({ path: shot, clip: { x: 0, y: 0, width, height: 140 } });
    const expectBurger = width < 1280; // xl-порог: <1280 — мобильная навигация
    note(!info.overflow, `${width}px: без переполнения`, `delta=${info.scrollDelta}`);
    note(info.logo && info.city && info.cart && info.appearance, `${width}px: лого/город/корзина/вид присутствуют`);
    note(info.burger === expectBurger, `${width}px: бургер ${expectBurger ? 'есть' : 'нет'}, пилюли=${info.navPills}`);
    note(errs.length === 0, `${width}px: консоль без ошибок`, errs.slice(0, 2).join('; '));
    await ctx.close();
  }

  // --- desktop-функционал (1280) ---
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });

  // dropdown «Ещё»: открытие, Escape, клик вне, выбор пункта
  const moreBtn = page.locator('nav[aria-label="Основная навигация"] button[aria-haspopup="menu"]');
  await moreBtn.click();
  note(await page.locator('[role="menu"][aria-label="Дополнительные разделы"]').isVisible(), '«Ещё»: меню открылось');
  const focused = await page.evaluate(() => document.activeElement?.getAttribute('role'));
  note(focused === 'menuitem', '«Ещё»: фокус на первом пункте при открытии');
  await page.keyboard.press('Escape');
  note(!(await page.locator('[role="menu"][aria-label="Дополнительные разделы"]').count()), '«Ещё»: Escape закрывает');
  note(await page.evaluate(() => document.activeElement?.getAttribute('aria-haspopup') === 'menu'), '«Ещё»: фокус вернулся на кнопку');
  await moreBtn.click();
  await page.mouse.click(400, 500);
  note(!(await page.locator('[role="menu"][aria-label="Дополнительные разделы"]').count()), '«Ещё»: клик вне закрывает');
  await moreBtn.click();
  await page.locator('[role="menu"][aria-label="Дополнительные разделы"] a').first().click();
  await page.waitForLoadState('networkidle');
  note(!(await page.locator('[role="menu"]').count()), '«Ещё»: выбор пункта закрывает меню');
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });

  // «Внешний вид»: тема + схема + persist
  const appearance = page.locator('header button[aria-label*="Внешний вид"]');
  await appearance.click();
  note(await page.locator('[role="menu"][aria-label="Настройки оформления"]').isVisible(), '«Внешний вид»: меню открылось');
  note((await page.locator('[role="menu"][aria-label="Настройки оформления"] [role="menuitemradio"]').count()) === 7, '«Внешний вид»: 2 темы + 5 схем');
  const oldScheme = await page.locator('html').getAttribute('data-scheme');
  await page.locator('[role="menu"][aria-label="Настройки оформления"] button', { hasText: 'Тёмная' }).click();
  note(await page.evaluate(() => document.documentElement.classList.contains('dark')), 'Тема: тёмная применилась');
  // меню остаётся открытым после выбора темы — схема выбирается без повторного открытия
  await page.locator('[role="menu"][aria-label="Настройки оформления"] button', { hasText: 'Карамель' }).click();
  note(await page.locator('html').getAttribute('data-scheme') === 'caramel', 'Схема: карамель применилась');
  await page.reload({ waitUntil: 'networkidle' });
  note(await page.evaluate(() => document.documentElement.classList.contains('dark')), 'Тема сохранилась после перезагрузки');
  note(await page.locator('html').getAttribute('data-scheme') === 'caramel', 'Схема сохранилась после перезагрузки');
  await appearance.click();
  await page.locator('[role="menu"][aria-label="Настройки оформления"] button', { hasText: 'Светлая' }).click();
  await page.evaluate(() => { localStorage.setItem('conditera-scheme', 'berry'); document.documentElement.dataset.scheme = 'berry'; });
  note(!(await page.evaluate(() => document.documentElement.classList.contains('dark'))), 'Тема: светлая вернулась');

  // город: реальный список из API
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await page.locator('[title="Выбор города"]').click({ timeout: 10000 });
  const cityOptions = await page.locator('[role="listbox"] [role="option"]').count();
  note(cityOptions >= 2, `Город: список открылся (${cityOptions} опций)`);
  await page.locator('[role="listbox"] [role="option"]').first().click();

  // поиск desktop: запрос → /catalog?q=
  await page.locator('[aria-label="Поиск изделий"]').fill('медовик');
  await page.keyboard.press('Enter');
  await page.waitForLoadState('networkidle');
  note(page.url().includes('/catalog?q='), 'Поиск desktop: переход на /catalog?q=');

  // --- мобильный функционал (390) ---
  const mc = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const mp = await mc.newPage();
  await mp.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await mp.locator('[aria-label="Открыть меню"]').click();
  note(await mp.locator('nav[aria-label="Мобильное меню"]').isVisible(), 'Мобильное: меню открылось');
  note(await mp.locator('nav[aria-label="Мобильное меню"] [aria-label="Поиск изделий"]').count() > 0, 'Мобильное: поиск в меню');
  note((await mp.locator('nav[aria-label="Мобильное меню"] a', { hasText: 'Избранное' }).count()) > 0, 'Мобильное: избранное в меню');
  await mp.locator('nav[aria-label="Мобильное меню"] [aria-label="Поиск изделий"]').fill('торт');
  await mp.press('nav[aria-label="Мобильное меню"] [aria-label="Поиск изделий"]', 'Enter');
  await mp.waitForURL('**/catalog**', { timeout: 15000 }).catch(() => {});
  await mp.waitForTimeout(500);
  note(mp.url().includes('/catalog?q='), 'Мобильное: поиск ведёт в каталог', mp.url().slice(0, 60));
  await mp.locator('[aria-label="Закрыть меню"]').click().catch(() => { /* уже закрыто навигацией */ });
  // Escape и клавиатурная доступность уже проверены на desktop; touch: тапы использованы выше
  await mc.close();
  await ctx.close();
} finally {
  await browser.close();
}

const bad = results.filter((r) => !r.ok);
writeFileSync(resolve(SHOTS, 'header-sweep.txt'), results.map((r) => `${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? ' — ' + r.detail : ''}`).join('\n'));
console.log(`\nитог: ${results.length - bad.length}/${results.length} проверок прошли`);
process.exit(bad.length ? 1 : 0);
