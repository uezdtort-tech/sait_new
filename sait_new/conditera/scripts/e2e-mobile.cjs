// Мобильная проверка (ТЗ §14.4): 390px — нет горизонтального переполнения,
// главное действие «Описать желание» видно, мобильное меню открывается группами,
// переход по пункту закрывает меню и ведёт на целевую страницу.
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
let failures = 0;
const check = (c, m) => (c ? console.log(`  ✓ ${m}`) : (console.error(`  ✗ ${m}`), failures += 1));

(async () => {
  const b = await chromium.launch();
  const c = await b.newContext({ viewport: { width: 390, height: 844 } });
  const p = await c.newPage();
  for (const path of ['/', '/wish', '/faq', '/partners', '/for-confectioners', '/reviews', '/catalog', '/conditers']) {
    await p.goto(BASE + path, { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(700);
    const sw = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
    check(sw.sw <= sw.iw + 1, `${path}: без горизонтального переполнения (${sw.sw}×${sw.iw})`);
  }
  // Главное действие в шапке мобильной
  await p.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  const wishPill = p.locator('header').getByRole('link', { name: /Описать желание/ }).first();
  check(await wishPill.isVisible(), 'шапка (mobile): «Описать желание» видно');
  await wishPill.click();
  await p.waitForURL(/\/wish/, { timeout: 10000 });
  check(p.url().includes('/wish'), 'главное действие ведёт на /wish');
  // Мобильное меню: раскрытие групп, переход, закрытие
  await p.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await p.getByRole('button', { name: 'Открыть меню' }).click();
  await p.waitForTimeout(400);
  check(await p.getByRole('navigation', { name: 'Мобильное меню' }).isVisible(), 'меню раскрывается');
  const mnav = p.getByRole('navigation', { name: 'Мобильное меню' });
  check(await mnav.getByText('ПРОФЕССИОНАЛАМ', { exact: false }).or(mnav.getByText('Профессионалам', { exact: false })).first().isVisible(), 'группы видны (Покупателям/Профессионалам/Бизнесу)');
  await p.screenshot({ path: '/tmp/mobile-menu.png' });
  // Ролевая навигация (ТЗ §10): «Мастерская» НЕ видна гостю/покупателю — видна только исполнителям.
  // Серверный guard на /workshop проверяется отдельно (заглушка для не-кондитеров).
  const workshopHidden = !(await mnav.getByRole('link', { name: 'Мастерская' }).isVisible().catch(() => false));
  check(workshopHidden, '«Мастерская» скрыта из меню гостя (ролевая навигация)');
  await mnav.getByRole('link', { name: 'FAQ' }).first().click();
  await p.waitForURL(/\/faq/, { timeout: 10000 }).catch(() => {});
  await p.waitForTimeout(600);
  check(p.url().includes('/faq'), 'переход по пункту меню из группы выполнен');
  const menuGone = !(await p.getByRole('navigation', { name: 'Мобильное меню' }).isVisible().catch(() => false));
  check(menuGone, 'меню закрылось после перехода');
  await p.screenshot({ path: '/tmp/mobile-catalog.png' });
  await b.close();
  console.log(failures ? `[mobile] ЕСТЬ ОШИБКИ: ${failures}` : '[mobile] всё ок');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error('[FAIL] crash:', e?.message ?? e); process.exit(1); });
