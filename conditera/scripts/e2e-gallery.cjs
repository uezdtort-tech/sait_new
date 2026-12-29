// E2E UI: кондитер заполняет карточку (3 фото + аллергены + сахарозаменители) → модерация → витрина.
// Проверка галереи: главное = 1-е, миниатюры ниже, клик меняет главное. Скриншоты → download/preview/.
const { chromium } = require('playwright');
const { execFileSync } = require('node:child_process');
const { Client } = require('pg');
const { adminConnString } = require('./runtime/db-conn.cjs');

const BASE = process.env.BASE || 'http://127.0.0.1:3000';
const OUT = '/home/z/my-project/download/preview';
const TITLE = 'Морковный торт с финиками';

const fail = (m) => { console.error(`[FAIL] ${m}`); process.exitCode = 1; };

async function pg() {
  const c = new Client({ connectionString: adminConnString() });
  await c.connect();
  return c;
}

(async () => {
  // чистим артефакты прошлых прогонов
  const db = await pg();
  await db.query(`delete from public.products where title like '%Морковный%'`);

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await ctx.newPage();

  let createStatus = 0, createBody = '';
  page.on('response', async (res) => {
    if (res.url().includes('/api/catalog/products') && res.request().method() === 'POST') {
      createStatus = res.status();
      createBody = await res.text().catch(() => '');
    }
  });

  // --- вход кондитером ---
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  const loginStatus = await page.evaluate(async () => {
    await fetch('/api/csrf', { credentials: 'same-origin' });
    const m = document.cookie.match(/(?:^|;\s*)conditera-csrf=([^;]+)/);
    const res = await fetch('/api/auth/login', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'x-csrf-token': m ? decodeURIComponent(m[1]) : '' },
      body: JSON.stringify({ email: 'anna@conditera.ru', password: 'Demo1234!' }),
    });
    return res.status;
  });
  console.log(`[login conditer] ${loginStatus}`);
  if (loginStatus !== 200) return fail('вход кондитером не удался');

  // --- форма карточки (скоуп: только форма с fieldset — на странице есть поиск в шапке и подписки в футере) ---
  await page.goto(`${BASE}/cabinet/catalog`, { waitUntil: 'networkidle' });
  await page.click('text=+ Новая карточка');
  const form = page.locator('form:has(fieldset)');
  await form.locator('input').nth(0).fill(TITLE);
  // в форме два select: #cc-kind (тип карточки) и #cc-cat (категория) — выбираем категорию явно
  await form.locator('select#cc-cat').selectOption({ index: 1 });
  await form.locator('input[type="number"]').nth(0).fill('1900');
  await form.locator('input[type="number"]').nth(1).fill('1200');
  await form.locator('textarea').fill('Морковные коржи, крем на финиковом сиропе, без рафинированного сахара.');
  await form.locator('input[type=file]').setInputFiles([
    '/tmp/e2e-fixtures/cake-a.png',
    '/tmp/e2e-fixtures/cake-b.png',
    '/tmp/e2e-fixtures/cake-c.png',
  ]);
  await page.waitForFunction(() => document.querySelectorAll('form ul li').length === 3, null, { timeout: 15000 });
  console.log('[form] превью фото: 3');
  await form.locator('label:has-text("Глютен")').click();
  await form.locator('label:has-text("Яйца")').click();
  await form.locator('label:has-text("Финиковый сироп")').click();
  await page.screenshot({ path: `${OUT}/11-conditer-form.png`, fullPage: true });

  await form.locator('button[type="submit"]').click();
  await page.waitForTimeout(2000);
  const toast = await page.locator('[data-sonner-toast]').first().textContent().catch(() => '');
  console.log(`[submit] status=${createStatus} toast=${(toast ?? '').trim().slice(0, 90)}`);
  if (createStatus !== 201) {
    console.error('[submit body]', createBody.slice(0, 300));
    return fail(`POST /api/catalog/products вернул ${createStatus}`);
  }

  // --- slug из API каталога кондитера ---
  const products = await page.evaluate(async () => {
    const res = await fetch('/api/catalog/products', { credentials: 'same-origin' });
    return (await res.json())?.data?.products ?? [];
  });
  const created = products.find((p) => p.title === TITLE);
  if (!created) return fail('карточка не появилась в списке кондитера');
  console.log(`[created] slug=${created.slug}`);

  // одобрение модерацией
  execFileSync('node', ['scripts/approve-product.mjs', created.slug], { cwd: '/home/z/my-project/conditera', stdio: 'inherit' });
  await db.query(`update public.products set is_active = true where slug = $1`, [created.slug]);

  // --- витрина: галерея ---
  await page.goto(`${BASE}/product/${created.slug}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  const checks = await page.evaluate(() => {
    const mainSrc = document.querySelector('img.aspect-square')?.getAttribute('src') ?? '';
    const thumbs = [...document.querySelectorAll('[role="option"]')];
    return {
      mainSrc,
      thumbs: thumbs.length,
      firstSelected: thumbs[0]?.getAttribute('aria-selected') === 'true',
      chips: [...document.querySelectorAll('.chip')].map((c) => c.textContent?.trim()),
    };
  });
  console.log('[gallery]', JSON.stringify(checks, null, 1));
  if (checks.thumbs !== 3) fail(`миниатюр: ${checks.thumbs}, ожидали 3`);
  if (!checks.firstSelected) fail('первая миниатюра не активна');
  if (!checks.mainSrc.includes('/api/media/')) fail('главное фото — не первое загруженное (/api/media/…)');

  // клик по 3-й миниатюре → главное меняется
  await page.click('[role="option"] >> nth=2');
  await page.waitForTimeout(400);
  const after = await page.evaluate(() => ({
    mainSrc: document.querySelector('img.aspect-square')?.getAttribute('src') ?? '',
    thirdSelected: document.querySelectorAll('[role="option"]')[2]?.getAttribute('aria-selected') === 'true',
  }));
  console.log('[swap]', JSON.stringify(after));
  if (after.mainSrc === checks.mainSrc) fail('главное фото не изменилось после клика');
  if (!after.thirdSelected) fail('третья миниатюра не активна после клика');
  await page.screenshot({ path: `${OUT}/12-new-product-gallery.png`, fullPage: true });

  // --- существующий товар: медовик (5 фото в сиде, аллергены) ---
  await page.goto(`${BASE}/product/tor-medovik-uezdnyy`, { waitUntil: 'networkidle' });
  const med = await page.evaluate(() => ({
    thumbs: document.querySelectorAll('[role="option"]').length,
    chips: [...document.querySelectorAll('.chip')].map((c) => c.textContent?.trim()),
  }));
  console.log('[medovik]', JSON.stringify(med));
  if (med.thumbs !== 5) fail(`медовик: миниатюр ${med.thumbs}, ожидали 5 (сид)`);
  await page.click('[role="option"] >> nth=1');
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/13-medovik-gallery.png`, fullPage: true });

  await browser.close();
  await db.end();
  console.log(process.exitCode ? '[e2e] ЕСТЬ ОШИБКИ' : '[e2e] всё ок');
})();
