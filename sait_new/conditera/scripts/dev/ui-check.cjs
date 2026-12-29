// UI-проверка §7: реальные страницы в браузере на 5 ширинах.
// Проверки: загрузка, отсутствие горизонтального переполнения, шапка/меню,
// Escape закрывает модал входа, клавиатура (Tab-фокус виден), реальные данные.
// Артефакты: runtime/logs/ui/ (скриншоты + отчёт). Логин реальными сид-аккаунтами.
const { chromium } = require('playwright');
const { mkdirSync, writeFileSync } = require('node:fs');
const { Client } = require('pg');

const BASE = process.env.BASE || 'http://127.0.0.1:3000';
const OUT = 'runtime/logs/ui';
mkdirSync(OUT, { recursive: true });

const WIDTHS = [375, 768, 1024, 1366, 1440];
let failures = 0;
const lines = [];
const rec = (ok, label) => {
  lines.push(`${ok ? '  ✓' : '  ✗'} ${label}`);
  console.log(lines[lines.length - 1]);
  if (!ok) failures += 1;
};

async function slug(kind) {
  const c = new Client({ host: '127.0.0.1', port: 5432, user: 'postgres', database: 'conditera' });
  await c.connect();
  const r = await c.query(`select slug from public.products where is_active and moderation_state='approved' and kind=$1 order by slug limit 1`, [kind]);
  await c.end();
  return r.rows[0]?.slug;
}

(async () => {
  const productSlug = await slug('good');
  const serviceSlug = await slug('service');
  console.log(`товар: ${productSlug}, услуга: ${serviceSlug}`);

  const browser = await chromium.launch();

  // Публичные страницы: все ширины
  const publicPages = [
    ['/', 'главная'],
    ['/catalog', 'каталог'],
    [`/product/${productSlug}`, 'карточка товара'],
    [`/product/${serviceSlug}`, 'карточка услуги'],
    ['/constructor', 'конструктор торта'],
    ['/wish', '/wish'],
    ['/conditers', 'список кондитеров'],
    ['/reviews', 'отзывы'],
  ];

  for (const width of WIDTHS) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await ctx.newPage();
    for (const [path, name] of publicPages) {
      try {
        const resp = await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle', timeout: 30000 });
        rec(resp.ok(), `${width}px ${name}: HTTP ${resp.status()}`);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        rec(overflow <= 1, `${width}px ${name}: без горизонтального переполнения (излишек ${overflow}px)`);
        const headerOk = await page.evaluate(() => {
          const h = document.querySelector('header');
          if (!h) return false;
          const r = h.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        });
        rec(headerOk, `${width}px ${name}: шапка отрисована`);
        if ([375, 1440].includes(width)) {
          await page.screenshot({ path: `${OUT}/${name.replace(/[^a-zа-я0-9]+/gi, '-')}-${width}.png`, fullPage: false });
        }
      } catch (e) {
        rec(false, `${width}px ${name}: крах — ${String(e.message).slice(0, 90)}`);
      }
    }
    await ctx.close();
  }

  // Модал входа: Escape закрывает; Tab даёт видимый фокус
  {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Войти', exact: true }).first().click();
    const dlg = page.getByRole('dialog');
    await dlg.waitFor({ state: 'visible', timeout: 8000 });
    rec(true, 'модал входа открывается');
    await page.keyboard.press('Escape');
    const closed = await dlg.waitFor({ state: 'hidden', timeout: 5000 }).then(() => true).catch(() => false);
    rec(closed, 'Escape закрывает модал');
    // клавиатура: фокус виден на первом интерактивном элементе
    await page.reload({ waitUntil: 'networkidle' });
    await page.keyboard.press('Tab');
    const focusedVisible = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return false;
      const st = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none';
    });
    rec(focusedVisible, 'Tab: фокус на видимом интерактивном элементе');
    await ctx.close();
  }

  // Кабинет покупателя + история расчётов: реальный вход, реальный заказ
  {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
    const email = page.locator('#auth-email');
    await email.fill('client2@conditera.ru');
    await page.locator('#auth-password').fill('Demo1234!');
    await page.locator('main').getByRole('button', { name: 'Войти', exact: true }).click();
    await page.waitForURL(/\/cabinet/, { timeout: 15000 });
    rec(true, 'кабинет покупателя: вход реальным аккаунтом');
    await page.waitForTimeout(1500);
    const orderCards = await page.locator('article').count();
    rec(orderCards > 0, `кабинет покупателя: карточки заказов из БД (${orderCards} шт.)`);
    // история расчётов: блок SettlementHistory в карточке, где есть расчёт
    const settlements = await page.locator('text=Расчёт').count();
    lines.push(`  ℹ блоков «Расчёт» в кабинете: ${settlements}`);
    console.log(lines[lines.length - 1]);
    await page.screenshot({ path: `${OUT}/cabinet-1366.png`, fullPage: false });
    await ctx.close();
  }

  // Рабочее пространство продавца (/workshop)
  {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
    await page.locator('#auth-email').fill('studio@conditera.ru');
    await page.locator('#auth-password').fill('Demo1234!');
    await page.locator('main').getByRole('button', { name: 'Войти', exact: true }).click();
    await page.waitForURL(/\/(cabinet|workshop)/, { timeout: 15000 });
    await page.goto(`${BASE}/workshop`, { waitUntil: 'networkidle' });
    const hasDash = await page.locator('main').innerText().then((t) => t.length > 100).catch(() => false);
    rec(hasDash, 'рабочее пространство продавца /workshop: контент рендерится');
    await page.screenshot({ path: `${OUT}/workshop-1366.png`, fullPage: false });
    await ctx.close();
  }

  await browser.close();
  writeFileSync(`${OUT}/ui-check-report.txt`, lines.join('\n') + `\n\nИТОГ: ${failures === 0 ? 'OK' : failures + ' проблем'}\n`);
  console.log(failures === 0 ? '\nUI-CHECK OK' : `\nUI-CHECK: ПРОБЛЕМ: ${failures}`);
  process.exit(failures === 0 ? 0 : 1);
})();
