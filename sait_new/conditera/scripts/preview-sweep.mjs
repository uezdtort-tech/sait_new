// Проверка ПУБЛИЧНОГО Preview (https://preview-chat-f2a51740...space-z.ai):
// загрузка страницы, консоль/сеть, прямые маршруты, шапка db041ec (подменю, «Внешний вид»,
// тема/схема), мобильная версия. Скриншоты — runtime/logs/preview-sweep/.
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const BASE = 'https://preview-chat-f2a51740-19a6-43ad-b95a-2d5251d17918.space-z.ai';
const SHOTS = resolve('runtime/logs/preview-sweep');
mkdirSync(SHOTS, { recursive: true });
const results = [];
const note = (ok, name, detail = '') => { results.push(`${ok ? '✓' : '✗'} ${name}${detail && !ok ? ' — ' + detail : ''}`); if (!ok) console.log(`✗ ${name} ${detail}`); };

const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const consoleErrs = [], failed = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrs.push(m.text().slice(0, 120)); });
  page.on('requestfailed', (r) => failed.push(`${r.url().slice(-60)} ${r.failure()?.errorText?.slice(0, 30)}`));
  page.on('response', (r) => { if (r.status() >= 400 && !r.url().includes('/api/')) failed.push(`${r.status()} ${r.url().slice(-60)}`); });

  // 1. Главная публично
  const resp = await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  note(resp?.status() === 200, 'Главная: HTTP 200', String(resp?.status()));
  const title = await page.title();
  note(title.toLowerCase().includes('conditera'), 'Главная: title Conditera', title);
  await page.waitForTimeout(2500); // hydration
  const heroVisible = await page.locator('h1').first().isVisible().catch(() => false);
  note(heroVisible, 'Главная: h1 видим (не пустая страница)');
  await page.screenshot({ path: resolve(SHOTS, 'public-desktop-home.png') });
  // ресурсы
  note(failed.length === 0, 'Сеть: нет 4xx/5xx и брошенных запросов', failed.slice(0, 3).join('; '));
  const crit = consoleErrs.filter((e) => !/net::|favicon/.test(e));
  note(crit.length === 0, 'Консоль: нет критических ошибок', crit.slice(0, 3).join(' | '));

  // 2. Шапка db041ec на публичном
  note(await page.locator('header button[aria-label*="Внешний вид"]').isVisible(), 'Шапка: «Внешний вид» (единый пункт)');
  const more = page.locator('nav[aria-label="Основная навигация"] button[aria-haspopup="menu"]');
  await more.click({ timeout: 20000 });
  note(await page.locator('[role="menu"][aria-label="Дополнительные разделы"]').isVisible(), 'Шапка: подменю «Ещё» открылось');
  await page.keyboard.press('Escape');
  note((await page.locator('[role="menu"][aria-label="Дополнительные разделы"]').count()) === 0, 'Шапка: «Ещё» закрывается по Escape');
  await page.locator('header button[aria-label*="Внешний вид"]').click({ timeout: 20000 });
  await page.locator('[role="menu"][aria-label="Настройки оформления"] button', { hasText: 'Тёмная' }).click({ timeout: 20000 });
  note(await page.evaluate(() => document.documentElement.classList.contains('dark')), 'Тема: тёмная применилась публично');
  await page.screenshot({ path: resolve(SHOTS, 'public-desktop-dark.png') });
  await page.locator('[role="menu"][aria-label="Настройки оформления"] button', { hasText: 'Карамель' }).click({ timeout: 20000 });
  note(await page.locator('html').getAttribute('data-scheme') === 'caramel', 'Схема: карамель применилась публично');
  await page.locator('header button[aria-label*="Внешний вид"]').click({ timeout: 20000 });
  await page.locator('[role="menu"][aria-label="Настройки оформления"] button', { hasText: 'Светлая' }).click({ timeout: 20000 });
  await page.evaluate(() => { localStorage.setItem('conditera-scheme', 'berry'); document.documentElement.dataset.scheme = 'berry'; });

  // 3. Прямые маршруты (публично, без кэша — каждый через goto = «обновление страницы»)
  for (const path of ['/catalog', '/constructor', '/wish', '/conditers', '/checkout', '/assistant', '/support', '/cabinet']) {
    const r = await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => null);
    const st = r?.status() ?? 0;
    const h1 = await page.locator('h1, h2').first().isVisible().catch(() => false);
    note(st === 200 && h1, `Маршрут ${path}: 200 и заголовок виден`, `status=${st}`);
  }

  // 4. Каталог: реальные данные + карточка товара
  await page.goto(`${BASE}/catalog`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  const cards = await page.locator('a[href^="/product/"]').count();
  note(cards > 0, `Каталог: карточки товаров из БД (${cards} шт.)`);
  if (cards > 0) {
    const href = await page.locator('a[href^="/product/"]').first().getAttribute('href');
    const r = await page.goto(`${BASE}${href}`, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => null);
    note(r?.status() === 200, `Карточка ${href}: 200`);
    await page.screenshot({ path: resolve(SHOTS, 'public-desktop-product.png') });
  }

  // 5. Мобильный (390)
  const mc = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const mp = await mc.newPage();
  await mp.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await mp.screenshot({ path: resolve(SHOTS, 'public-mobile-home.png') });
  await mp.locator('[aria-label="Открыть меню"]').click({ timeout: 20000 });
  note(await mp.locator('nav[aria-label="Мобильное меню"]').isVisible(), 'Мобильное: меню открылось публично');
  await mp.screenshot({ path: resolve(SHOTS, 'public-mobile-menu.png') });
  await mc.close();
  await ctx.close();
} finally {
  await browser.close();
}
writeFileSync(resolve(SHOTS, 'preview-sweep.txt'), results.join('\n'));
const bad = results.filter((r) => r.startsWith('✗'));
console.log(`\nитог: ${results.length - bad.length}/${results.length} проверок прошли`);
process.exit(bad.length ? 1 : 0);
