// Скриншот-обзор ключевых страниц Conditera (Этап 1 ТЗ UI): desktop 1360×900 + мобильная 390×844.
// Результат: /tmp/ui-review/*.png — материал для карты интерфейса и визуальной проверки.
import { chromium } from 'playwright';
import { readFileSync, mkdirSync } from 'node:fs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const OUT = '/tmp/ui-review';
mkdirSync(OUT, { recursive: true });

const DESKTOP_PAGES = [
  ['home', '/'],
  ['catalog', '/catalog'],
  ['conditers', '/conditers'],
  ['recipes', '/recipes'],
  ['wish', '/wish'],
  ['constructor', '/constructor'],
  ['faq', '/faq'],
  ['not-found', '/product/nesuschestvuyushchiy-404'],
];

async function login(page, email) {
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Войти', exact: true }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.waitFor({ state: 'visible', timeout: 8000 });
  await dlg.locator('#auth-email').fill(email);
  await dlg.locator('#auth-password').fill('Demo1234!');
  await dlg.getByRole('button', { name: 'Войти', exact: true }).click();
  await page.waitForURL(/\/cabinet/, { timeout: 15000 });
}

(async () => {
  const browser = await chromium.launch();

  // --- Desktop ---
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const p = await ctx.newPage();
  for (const [name, path] of DESKTOP_PAGES) {
    await p.goto(`${BASE}${path}`, { waitUntil: 'networkidle' }).catch(() => {});
    await p.waitForTimeout(700);
    await p.screenshot({ path: `${OUT}/d-${name}.png`, fullPage: false });
    console.log('d-' + name);
  }
  // Товар: первая карточка из каталога
  await p.goto(`${BASE}/catalog`, { waitUntil: 'networkidle' });
  const firstCard = p.locator('a[href^="/product/"]').first();
  const href = await firstCard.getAttribute('href').catch(() => null);
  if (href) {
    await p.goto(`${BASE}${href}`, { waitUntil: 'networkidle' });
    await p.waitForTimeout(700);
    await p.screenshot({ path: `${OUT}/d-product.png`, fullPage: false });
    console.log('d-product', href);
  }
  // Мастер: первый кондитер
  await p.goto(`${BASE}/conditers`, { waitUntil: 'networkidle' });
  const condHref = await p.locator('a[href^="/conditer/"]').first().getAttribute('href').catch(() => null);
  if (condHref) {
    await p.goto(`${BASE}${condHref}`, { waitUntil: 'networkidle' });
    await p.waitForTimeout(700);
    await p.screenshot({ path: `${OUT}/d-conditer.png`, fullPage: false });
    console.log('d-conditer', condHref);
  }
  // Кабинет покупателя
  await login(p, 'client@conditera.ru');
  await p.waitForTimeout(1000);
  await p.screenshot({ path: `${OUT}/d-cabinet-client.png`, fullPage: false });
  console.log('d-cabinet-client');
  await p.getByRole('button', { name: 'Выйти' }).click().catch(() => {});
  await p.waitForTimeout(800);
  // Кабинет кондитера + мастерская
  await login(p, 'anna@conditera.ru');
  await p.waitForTimeout(1000);
  await p.screenshot({ path: `${OUT}/d-cabinet-conditer.png`, fullPage: false });
  console.log('d-cabinet-conditer');
  await p.goto(`${BASE}/workshop`, { waitUntil: 'networkidle' });
  await p.waitForTimeout(700);
  await p.screenshot({ path: `${OUT}/d-workshop.png`, fullPage: false });
  console.log('d-workshop');
  await ctx.close();

  // --- Mobile 390 ---
  const mctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const m = await mctx.newPage();
  for (const [name, path] of [['m-home', '/'], ['m-catalog', '/catalog'], ['m-wish', '/wish']]) {
    await m.goto(`${BASE}${path}`, { waitUntil: 'networkidle' }).catch(() => {});
    await m.waitForTimeout(700);
    await m.screenshot({ path: `${OUT}/${name}.png`, fullPage: false });
    console.log(name);
  }
  await mctx.close();

  // --- Mobile 360 (минимальный смартфон, ТЗ §18) ---
  const sctx = await browser.newContext({ viewport: { width: 360, height: 740 } });
  const s = await sctx.newPage();
  const overflow = [];
  for (const path of ['/', '/catalog', '/wish', '/faq', '/checkout', '/conditers', '/constructor', '/recipes']) {
    await s.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' }).catch(() => {});
    await s.waitForTimeout(500);
    const { sw, iw } = await s.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
    if (sw > iw + 1) overflow.push(`${path}: ${sw}>${iw}`);
    await s.screenshot({ path: `${OUT}/s360-${path.replace(/\//g, '_') || 'home'}.png`, fullPage: false });
  }
  console.log('360px overflow:', overflow.length ? overflow.join('; ') : 'нет');
  await sctx.close();

  await browser.close();
  console.log('DONE →', OUT);
})();
