// Визуально-функциональная проверка страниц Conditera в реальном браузере (Playwright).
// Проверяет: загрузку страницы, отсутствие консольных ошибок, ключевые элементы, скриншоты.
const { chromium } = require('playwright');
const BASE = 'http://127.0.0.1:3000';
const OUT = '/tmp/visual';
require('fs').mkdirSync(OUT, { recursive: true });
let failures = 0;
const ok = (m) => console.log(`  ✓ ${m}`);
const fail = (m) => { console.error(`  ✗ ${m}`); failures += 1; };
const check = (c, m) => (c ? ok(m) : fail(m));

async function login(page, email) {
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Войти', exact: true }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.waitFor({ state: 'visible', timeout: 8000 });
  await dlg.locator('#auth-email').fill(email);
  await dlg.locator('#auth-password').fill('Demo1234!');
  await dlg.getByRole('button', { name: 'Войти', exact: true }).click();
  await page.waitForURL('**/cabinet**', { timeout: 15000 });
}

async function visit(page, url, name, assertions = []) {
  const errs = [];
  const onErr = (m) => { if (m.type() === 'error') errs.push(m.text()); };
  page.on('console', onErr);
  const resp = await page.goto(`${BASE}${url}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  const status = resp?.status() ?? 0;
  check(status === 200, `${name}: HTTP ${status}`);
  for (const [desc, locator] of assertions) {
    // waitFor с таймаутом: элементы после hydration/загрузки данных (isVisible не ждёт)
    check(await locator.first().waitFor({ state: 'visible', timeout: 12000 }).then(() => true).catch(() => false), `${name}: ${desc}`);
  }
  await page.waitForTimeout(1200); // hydration + данные
  const realErrs = errs.filter((e) => !e.includes('favicon') && !e.includes('net::ERR_FAILED'));
  check(realErrs.length === 0, `${name}: без консольных ошибок${realErrs.length ? ' — ' + realErrs[0].slice(0, 120) : ''}`);
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: false });
  page.off('console', onErr);
}

async function main() {
  const browser = await chromium.launch();

  console.log('--- Гость: публичные страницы ---');
  const g = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const gp = await g.newPage();
  await visit(gp, '/', '01-home', [
    ['шапка с меню', gp.locator('header')],
    ['кнопка «Войти»', gp.getByRole('button', { name: 'Войти' })],
  ]);
  await visit(gp, '/catalog', '02-catalog', [
    ['фильтры каталога', gp.locator('aside[aria-label="Фильтры каталога"]')],
    ['карточки товаров', gp.locator('a[href^="/product/"]')],
  ]);
  const catCards = await gp.locator('a[href^="/product/"]').count();
  check(catCards >= 5, `каталог: карточек товаров ${catCards} ≥ 5`);
  // Карточка товара — по фактическому slug из каталога
  const firstHref = await gp.locator('a[href^="/product/"]').first().getAttribute('href');
  await visit(gp, firstHref, '03-product', [
    ['галерея/фото товара', gp.locator('img')],
    ['кнопка в корзину', gp.getByRole('button', { name: /В корзину|Добавить/ })],
  ]);
  // Фильтры: категория услуг
  await visit(gp, '/catalog?cat=celebration-services', '04-services-cat', [
    ['заголовок категории услуг', gp.locator('h1')],
  ]);
  await visit(gp, '/conditers', '05-conditers', [
    ['карточки исполнителей', gp.locator('a[href^="/conditer/"]')],
  ]);
  const condHrefs = await gp.locator('a[href^="/conditer/"]').evaluateAll((els) => els.map((e) => e.getAttribute('href')));
  const uniq = new Set(condHrefs);
  check(condHrefs.length === uniq.size, `кондитеры без дублей: ${uniq.size} уникальных из ${condHrefs.length}`);
  const profileHref = condHrefs[0];
  await visit(gp, profileHref, '06-conditer-profile', [
    ['профиль кондитера открылся', gp.locator('h1')],
  ]);
  await visit(gp, '/constructor', '07-constructor-guest', [
    ['кнопка входа для отправки проекта', gp.getByRole('link', { name: /Войти и отправить проект/ })],
  ]);
  await g.close();

  console.log('--- Покупатель: кабинет ---');
  const cCtx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const cp = await cCtx.newPage();
  await login(cp, 'client@conditera.ru');
  ok('вход покупателя client@conditera.ru → /cabinet');
  await visit(cp, '/cabinet', '08-cabinet-client', [
    ['панель кабинета', cp.locator('main')],
  ]);
  await visit(cp, '/my-projects', '09-my-projects', [
    ['список проектов/пусто-состояние', cp.locator('main')],
  ]);
  await cCtx.close();

  console.log('--- Кондитер: мастерская ---');
  const wCtx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const wp = await wCtx.newPage();
  await login(wp, 'anna@conditera.ru');
  ok('вход кондитера anna@conditera.ru');
  await visit(wp, '/workshop', '10-workshop', [
    ['вкладка «Заявки»', wp.getByRole('tab', { name: /Заявки/ })],
  ]);
  await visit(wp, '/cabinet/catalog', '11-conditer-catalog', [
    ['каталог исполнителя', wp.locator('main')],
  ]);
  await wCtx.close();

  await browser.close();
  console.log(failures ? `[visual] ЕСТЬ ОШИБКИ: ${failures}` : '[visual] всё ок');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error('[FAIL] crash:', e); process.exit(1); });
