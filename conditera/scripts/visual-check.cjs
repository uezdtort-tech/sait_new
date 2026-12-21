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
  // Фильтр «Услуги кондитеров» — тип предложения
  await visit(gp, '/catalog?type=service', '04-services-filter', [
    ['заголовок каталога', gp.locator('h1')],
    ['карточки с кнопкой «Заказать услугу»', gp.getByRole('link', { name: 'Заказать услугу' })],
  ]);
  // Главная: hero с полем запроса, способы начать, кондитеры, категории, экосистема
  await visit(gp, '/', '15-home-restored', [
    ['поле свободного запроса', gp.getByLabel('Что вы хотите заказать')],
    ['кнопка «Подобрать»', gp.getByRole('button', { name: /Подобрать/ })],
    ['секция «Способы начать»', gp.getByRole('heading', { name: 'Способы начать' })],
    ['секция «Кондитеры платформы»', gp.getByRole('heading', { name: 'Кондитеры платформы' })],
    ['секция «Категории»', gp.getByRole('heading', { name: 'Категории', exact: true })],
    ['секция «Как это работает»', gp.getByRole('heading', { name: 'Как это работает' })],
    ['секция «Экосистема Conditera»', gp.getByRole('heading', { name: 'Экосистема Conditera' })],
    ['ветка «Растём вместе»', gp.getByText('Растём вместе')],
    ['подвал: группа «Профессионалам»', gp.getByRole('navigation', { name: 'Профессионалам' })],
    ['подвал: группа «Партнёрам»', gp.getByRole('navigation', { name: 'Партнёрам' })],
  ]);
  // Пример-чипс главного экрана переносит запрос в панель желания
  await gp.getByLabel('Примеры запросов').getByRole('button').first().click();
  await gp.waitForURL('**/wish?text=**', { timeout: 10000 }).then(() => ok('чипс-пример → /wish с текстом')).catch(() => fail('чипс-пример → /wish с текстом'));
  // Dropdown-группа «Покупателям» раскрывается и содержит FAQ
  await gp.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await gp.getByRole('button', { name: 'Покупателям' }).first().click();
  check(await gp.getByRole('link', { name: 'FAQ' }).first().isVisible(), 'dropdown «Покупателям» открывается с FAQ');
  // Новые восстановленные страницы
  await visit(gp, '/faq', '16-faq', [
    ['вопрос «Как проходит оплата?»', gp.getByText('Как проходит оплата?')],
    ['раскрывающийся список FAQ', gp.locator('details').first()],
  ]);
  await gp.locator('details summary').first().click();
  check(await gp.getByText('Система сама подберёт готовые изделия', { exact: false }).first().isVisible(), 'FAQ: ответ раскрывается');
  await visit(gp, '/partners', '17-partners', [
    ['заголовок «Партнёрам и бизнесу»', gp.getByRole('heading', { name: 'Партнёрам и бизнесу' })],
    ['доступно сегодня', gp.getByRole('heading', { name: 'Доступно сегодня' })],
    ['направление «В развитии»', gp.getByText('В развитии').first()],
  ]);
  await visit(gp, '/for-confectioners', '18-for-pros', [
    ['CTA «Стать кондитером»', gp.getByRole('heading', { name: /Продавайте изделия и услуги/ })],
    ['секция «Растём вместе»', gp.getByText('Растём вместе', { exact: false }).first()],
    ['честное состояние «Честно о результатах»', gp.getByText('Честно о результатах')],
  ]);
  await visit(gp, '/reviews', '19-reviews', [
    ['агрегаты отзывов', gp.getByText('средняя оценка из 5')],
  ]);
  // Панель желания: форма для гостя
  await visit(gp, '/wish', '14-wish-panel', [
    ['панель желания', gp.getByText('Опишите, что вы хотите').first()],
    ['описание желания (textarea)', gp.getByLabel('Описание желания')],
    ['кнопка подбора', gp.getByRole('button', { name: /Подобрать для меня/ })],
  ]);
  // Карточка услуги: форма заявки и принцип расчёта
  await visit(gp, '/product/mk-kapkeyki', '12-service-page', [
    ['бейдж «Услуга»', gp.getByText('Услуга', { exact: true }).first()],
    ['принцип расчёта цены', gp.getByText(/1 800 ₽\/участник/).first()],
    ['гостю: кнопка «Войти и заказать услугу»', gp.getByRole('link', { name: /Войти и заказать услугу/ })],
    ['доп. опции с ценами', gp.getByText('Дополнительные опции')],
    ['условия услуги', gp.getByText('Условия:').first()],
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
  // Авторизованный покупатель: форма заявки на услугу
  await visit(cp, '/product/mk-kapkeyki', '13-service-request-form', [
    ['форма заявки на услугу', cp.getByRole('form', { name: 'Заявка на услугу' })],
    ['предварительная стоимость (ориентир)', cp.getByText('Предварительная стоимость')],
    ['пояснение «не окончательная»', cp.getByText(/Не окончательная/).first()],
    ['кнопка отправки заявки', cp.getByRole('button', { name: /Отправить заявку кондитеру/ })],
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
    ['бейдж услуги в списке карточек', wp.getByText('Услуга', { exact: true }).first()],
    ['кнопка «Изменить» карточки', wp.getByRole('button', { name: 'Изменить' }).first()],
  ]);
  await wCtx.close();

  await browser.close();
  console.log(failures ? `[visual] ЕСТЬ ОШИБКИ: ${failures}` : '[visual] всё ок');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error('[FAIL] crash:', e); process.exit(1); });
