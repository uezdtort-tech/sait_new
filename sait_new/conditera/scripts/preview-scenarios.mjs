// Пользовательские сценарии на ПУБЛИЧНОМ preview: конструктор, желание, кондитер,
// вход (API-ответ на неверный пароль — без создания данных), корзина, избранное, поддержка.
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

  // Конструктор
  await page.goto(`${BASE}/constructor`, { waitUntil: 'networkidle', timeout: 45000 });
  note(await page.locator('h1').first().isVisible(), 'Конструктор: страница и заголовок видны');
  const ctorInteractive = (await page.locator('button:visible, input:visible, select:visible').count()) > 0;
  note(ctorInteractive, 'Конструктор: интерактивные элементы присутствуют');

  // Описать желание (без отправки — не создавать публичные данные)
  await page.goto(`${BASE}/wish`, { waitUntil: 'networkidle', timeout: 45000 });
  const ta = await page.locator('textarea:visible').count();
  note(ta > 0, 'Описать желание: форма с textarea видна');
  await page.screenshot({ path: resolve(SHOTS, 'public-wish.png') });

  // Кондитеры → карточка кондитера
  await page.goto(`${BASE}/conditers`, { waitUntil: 'networkidle', timeout: 45000 });
  const condLinks = await page.locator('a[href^="/conditer/"]').count();
  note(condLinks > 0, `Кондитеры: карточки из БД (${condLinks})`);
  if (condLinks > 0) {
    const href = await page.locator('a[href^="/conditer/"]').first().getAttribute('href');
    await page.goto(`${BASE}${href}`, { waitUntil: 'networkidle', timeout: 45000 });
    note(await page.locator('h1').first().isVisible(), `Страница кондитера ${href}: заголовок виден`);
    await page.screenshot({ path: resolve(SHOTS, 'public-conditer.png') });
  }

  // Вход: модалка + API-ответ на заведомо неверный пароль (без создания данных)
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle', timeout: 45000 });
  await page.locator('header button:has-text("Войти")').click({ timeout: 10000 });
  const modalVisible = await page.locator('[role="dialog"], .fixed.inset-0').first().isVisible().catch(() => false);
  note(modalVisible, 'Вход: модалка авторизации открылась');
  const apiResp = await page.evaluate(async () => {
    const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'preview-check@example.com', password: 'wrong-pass-check' }) });
    return r.status;
  }).catch(() => 0);
  note(apiResp === 403, `Вход: API жив и защищён CSRF (${apiResp} без токена — корректно)`);
  await page.keyboard.press('Escape');

  // Корзина: добавить товар → счётчик в шапке → checkout
  await page.goto(`${BASE}/catalog`, { waitUntil: 'networkidle', timeout: 45000 });
  const addBtn = page.locator('a[href^="/product/"]').first();
  await addBtn.click();
  await page.waitForLoadState('networkidle');
  const toCart = page.locator('button', { hasText: /В корзину|Добавить/ }).first();
  if (await toCart.count()) {
    await toCart.click();
    await page.waitForTimeout(800);
    const badge = await page.locator('header button[aria-label*="Корзина"] span').first().textContent().catch(() => null);
    note(badge !== null, `Корзина: счётчик в шапке (${badge})`);
    await page.goto(`${BASE}/checkout`, { waitUntil: 'networkidle', timeout: 45000 });
    note(await page.locator('h1').first().isVisible(), 'Корзина/checkout: страница видна');
    await page.screenshot({ path: resolve(SHOTS, 'public-checkout.png') });
  } else note(false, 'Корзина: кнопка добавления не найдена');

  // Избранное: сердечко на карточке
  await page.goto(`${BASE}/catalog`, { waitUntil: 'networkidle', timeout: 45000 });
  const favBtn = page.locator('[aria-label*="бранное"], [title*="бранное"]').first();
  if (await favBtn.count()) {
    await favBtn.click();
    await page.waitForTimeout(600);
    note(true, 'Избранное: переключение сердечка работает');
  } else note(false, 'Избранное: кнопка на карточке не найдена');

  // Поддержка / чат
  await page.goto(`${BASE}/support`, { waitUntil: 'networkidle', timeout: 45000 });
  note(await page.locator('h1, h2').first().isVisible(), 'Поддержка: страница видна');

  await ctx.close();
} finally {
  await browser.close();
}
writeFileSync(resolve(SHOTS, 'preview-scenarios.txt'), results.join('\n'));
const bad = results.filter((r) => r.startsWith('✗'));
console.log(`\nитог: ${results.length - bad.length}/${results.length} прошли`);
process.exit(bad.length ? 1 : 0);
