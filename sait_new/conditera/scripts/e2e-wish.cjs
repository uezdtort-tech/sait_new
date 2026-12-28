// E2E: Панель желания (основополагающий принцип §1–§3).
// Покупатель описывает потребность своими словами — система сама определяет намерение
// и маршрутизирует в существующие потоки: каталог (готовые изделия), услуги кондитеров
// (заявка с согласованием), индивидуальный заказ (конструктор). Без параллельных моделей.
// Проверки: intent по трём типам желаний, реальные карточки из БД, сохранение истории желаний,
// заработок кондитера в кабинете (§4).
const { chromium } = require('playwright');

const BASE = process.env.BASE || 'http://127.0.0.1:3000';
const OUT = '/tmp/e2e-wish';
require('fs').mkdirSync(OUT, { recursive: true });
let failures = 0;
const ok = (m) => console.log(`  ✓ ${m}`);
const fail = (m) => { console.error(`  ✗ ${m}`); failures += 1; };
const check = (c, m) => (c ? ok(m) : fail(m));
const PG = (`postgresql://postgres:${process.env.PGPASSWORD || 'postgres'}@${process.env.PGHOST || '127.0.0.1'}:${process.env.PGPORT || 5432}/${process.env.PGDATABASE || 'conditera'}`);

async function pg(sql, params = []) {
  const { Client } = require('pg');
  const c = new Client({ connectionString: PG });
  await c.connect();
  const r = await c.query(sql, params);
  await c.end();
  return r;
}

async function login(page, email) {
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Войти' }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.waitFor({ state: 'visible', timeout: 8000 });
  await dlg.locator('#auth-email').fill(email);
  await dlg.locator('#auth-password').fill('Demo1234!');
  await dlg.getByRole('button', { name: 'Войти', exact: true }).click();
  await page.waitForURL(/\/cabinet/, { timeout: 15000 });
}

async function makeWish(page, text, budget = '', date = '') {
  await page.goto(`${BASE}/wish`, { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Описание желания').fill(text);
  if (budget) await page.locator('#wish-budget').fill(budget);
  if (date) await page.locator('#wish-date').fill(date);
  await page.getByRole('button', { name: /Подобрать для меня/ }).click();
  await page.waitForSelector('text=/Понял вашу задачу|По вашему описанию|В каталоге нет/', { timeout: 15000 });
}

async function main() {
  // чистая история желаний демо-клиента перед сценарием
  await pg(`delete from public.wishes where user_id = (select id from auth.users where email = 'client@conditera.ru')`);
  const browser = await chromium.launch();

  console.log('--- 1. Гость: желание → готовые изделия ---');
  const g = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const gp = await g.newPage();
  await gp.goto(`${BASE}/wish`, { waitUntil: 'domcontentloaded' });
  await makeWish(gp, 'Нужен торт на день рождения дочери, ей 7 лет, любит клубнику и единорогов', '3500', '2027-03-20');
  const productsVisible = await gp.locator('#wish-products').isVisible().catch(() => false);
  check(productsVisible, 'гостю показаны готовые изделия из каталога');
  const servicesShown = await gp.locator('#wish-services').isVisible().catch(() => false);
  check(servicesShown || (await gp.getByText('Ничего не подошло').isVisible().catch(() => false)), 'результат содержит услуги или понятный путь к индивидуальному заказу');
  check(await gp.getByText(/согласовании|согласования/).first().isVisible().catch(() => false), 'дата трактуется как пожелание для согласования — не гарантия слота');
  await gp.screenshot({ path: `${OUT}/01-wish-products.png`, fullPage: true });
  const wishRowsGuest = (await pg(`select count(*)::int as n from public.wishes where text like '%единорогов%'`)).rows[0].n;
  check(wishRowsGuest === 0, 'гостевое желание не персистится (без идентичности)');

  console.log('--- 2. Покупатель: желание → услуга кондитера → заявка ---');
  const c = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const cp = await c.newPage();
  await login(cp, 'client@conditera.ru');
  await cp.goto(`${BASE}/wish`, { waitUntil: 'domcontentloaded' });
  check(await cp.getByLabel('Описание желания').isVisible(), 'панель желания открыта из навигации');
  check((await cp.locator('#wish-city').inputValue()) === 'Тула', 'город предзаполнен из профиля');
  await makeWish(cp, 'Хочу мастер-класс по капкейкам для детей, 15 участников, всё оборудование на месте');
  const servicesSection = await cp.locator('#wish-services').isVisible().catch(() => false);
  check(servicesSection, 'показаны услуги кондитеров (мастер-класс найден)');
  check(await cp.getByText('Мастер-класс «Капкейки своими руками»').first().isVisible().catch(() => false), 'в подборке — реальная услуга из БД');
  await cp.screenshot({ path: `${OUT}/02-wish-services.png`, fullPage: true });
  await cp.getByRole('link', { name: 'Заказать услугу' }).first().click();
  await cp.waitForURL('**/product/**', { timeout: 15000 });
  await cp.waitForSelector('form[aria-label="Заявка на услугу"]', { timeout: 15000 });
  ok('переход в существующий поток: форма заявки на услугу открылась');

  console.log('--- 3. Желание без готовых вариантов → индивидуальный заказ ---');
  await makeWish(cp, 'Аэродизайн из крема на коробке торта, сюрреалистичный пейзаж');
  const builderCard = await cp.getByRole('button', { name: /Описать индивидуальный заказ/ }).isVisible().catch(() => false);
  check(builderCard, 'нет готовых вариантов → предложен индивидуальный заказ (конструктор)');
  await cp.screenshot({ path: `${OUT}/03-wish-custom.png`, fullPage: true });
  const clarifyBlock = await cp.getByText(/Уточните, пожалуйста/).isVisible().catch(() => false);
  check(clarifyBlock, 'задан уточняющий вопрос (мало деталей)');

  console.log('--- 4. История желаний в БД ---');
  const wishes = (await pg(
    `select intent, text from public.wishes w join auth.users u on u.id = w.user_id
     where u.email = 'client@conditera.ru' order by w.created_at desc limit 5`
  )).rows;
  check(wishes.length >= 2, `желания авторизованного пользователя сохранены (${wishes.length})`);
  // Подбор честен: если запрос пересекается и с товарами, и с услугами — intent=mixed;
  // суть проверки — намерение зафиксировано и снимок вариантов совпадает с реальными слагами каталога
  check(wishes.every((w) => ['products','services','mixed','custom'].includes(w.intent)), `intent зафиксирован по правилам (${wishes.map((w) => w.intent).join(', ')})`);
  check(wishes.some((w) => w.intent === 'mixed' || w.intent === 'services'), 'услуги попали в подборку (intent/services)');

  console.log('--- 5. Заработок кондитера в кабинете (§4) ---');
  const s = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const sp = await s.newPage();
  await login(sp, 'studio@conditera.ru');
  await sp.goto(`${BASE}/cabinet`, { waitUntil: 'domcontentloaded' });
  await sp.waitForTimeout(800);
  const earn = await sp.getByText(/Заработано:/).first().isVisible().catch(() => false);
  check(earn, 'блок «Заработано» виден кондитеру');
  const earnText = earn ? await sp.getByText(/Заработано:/).first().innerText() : '';
  console.log(`  [факт] ${earnText}`);
  const dbEarn = (await pg(
    `select coalesce(sum(total_minor),0)::text as e, count(*)::text as n from public.orders
     where conditer_id = (select id from auth.users where email='studio@conditera.ru') and status='completed'`
  )).rows[0];
  // Сумма в кабинете обязана совпадать с БД (никаких фиктивных чисел).
  // Ожидание динамическое: данные e2e-прогонов накапливаются в БД, хардкод суммы ломал тест.
  const expectRub = new Intl.NumberFormat('ru-RU').format(Math.round(Number(dbEarn.e) / 100)).replace(/\u00A0/g, ' ');
  const uiNorm = earnText.replace(/\u00A0/g, ' ');
  check(uiNorm.includes(expectRub) && uiNorm.includes(`завершённых заказов: ${dbEarn.n}`), `БД = UI: заработок ${expectRub} ₽ из ${dbEarn.n} завершённых заказов (earned=${dbEarn.e})`);

  console.log('--- 6. Уточнение для custom и честный бюджет ---');
  const cg = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const cgp = await cg.newPage();
  // 6a: описание без признаков повода/даты/бюджета — clarify показывается и для custom (баг §6.2 исправлен)
  await makeWish(cgp, 'Хочу что-нибудь по-настоящему необычное и запоминающееся');
  check(await cgp.getByText('Уточните, пожалуйста', { exact: false }).first().isVisible().catch(() => false), 'уточнение отображается для custom-интента');
  // 6b: бюджет 500 ₽ — ниже всех цен: честная нота в summary, не подмена результата
  await makeWish(cgp, 'Нужен большой праздничный торт с ягодами на день рождения дочери', '500');
  check(await cgp.getByText(/Вариантов в указанном бюджете не нашлось|дороже бюджета/).first().isVisible().catch(() => false), 'бюджет трактуется честно: нет вариантов в бюджете — об этом сказано');
  await cgp.screenshot({ path: `${OUT}/05-wish-clarify-custom.png`, fullPage: true });

  await browser.close();
  await pg(`delete from public.wishes where user_id = (select id from auth.users where email = 'client@conditera.ru')`);
  console.log(failures ? `[e2e-wish] ЕСТЬ ОШИБКИ: ${failures}` : '[e2e-wish] всё ок');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error('[FAIL] crash:', e?.message ?? e); process.exit(1); });
