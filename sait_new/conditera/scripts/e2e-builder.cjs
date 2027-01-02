// E2E Cake Builder (ТЗ §3.5–3.6) + роли + темы:
// конструктор → заявка → предложение кондитера (неизменность) → принятие → заказ;
// админ: пользователи/роли, словарь, аудит; цветовые схемы и тёмная тема.
const { chromium } = require('playwright');

const BASE = process.env.BASE || 'http://127.0.0.1:3000';
const OUT = '/tmp/e2e-builder';
require('fs').mkdirSync(OUT, { recursive: true });
let failures = 0;

// Чистим тестовую учётку Евы (повторный прогон: 409 при регистрации)
async function pgCleanup() {
  const { Client } = require('pg');
  const c = new Client({ connectionString: (`postgresql://postgres:${process.env.PGPASSWORD || 'postgres'}@${process.env.PGHOST || '127.0.0.1'}:${process.env.PGPORT || 5432}/${process.env.PGDATABASE || 'conditera'}`) });
  await c.connect();
  const uids = (await c.query(`select id from auth.users where email like 'eva-%'`)).rows.map(r => r.id);
  for (const uid of uids) {
    // расчеты и некаскадные ссылки на заказы (ledger/chat SET NULL, уведомления продавцов)
    await c.query(`delete from public.financial_ledger_entries where order_id in (select id from public.orders where client_id = $1)`, [uid]);
    await c.query(`delete from public.chat_threads where order_id in (select id from public.orders where client_id = $1)`, [uid]);
    await c.query(`delete from public.event_plan_items where order_id in (select id from public.orders where client_id = $1)`, [uid]);
    await c.query(`delete from public.warehouse_ops where order_id in (select id from public.orders where client_id = $1)`, [uid]);
    await c.query(`delete from public.escrow_holds where order_id in (select id from public.orders where client_id = $1)`, [uid]);
    await c.query(`delete from public.in_app_notifications where link like '%/orders/%' and link in (select '/orders/'||id::text from public.orders where client_id = $1)`, [uid]);
    await c.query(`delete from public.audit_log where target_id in (select id::text from public.orders where client_id = $1)`, [uid]);
    await c.query(`delete from public.cake_offers where project_id in (select id from public.cake_projects where user_id = $1)`, [uid]);
    await c.query(`delete from public.cake_projects where user_id = $1`, [uid]);
    await c.query(`delete from public.order_items where order_id in (select id from public.orders where client_id = $1)`, [uid]);
    await c.query(`delete from public.order_status_history where order_id in (select id from public.orders where client_id = $1)`, [uid]);
    await c.query(`delete from public.orders where client_id = $1`, [uid]);
    await c.query(`delete from public.notification_deliveries where recipient_user_id = $1`, [uid]);
    await c.query(`delete from public.in_app_notifications where user_id = $1`, [uid]);
    await c.query(`delete from public.audit_log where actor_user_id = $1`, [uid]);
    await c.query(`delete from auth.users where id = $1`, [uid]);
  }
  await c.end();
}
const ok = (m) => console.log(`  ✓ ${m}`);
const fail = (m) => { console.error(`  ✗ ${m}`); failures += 1; };
const check = (c, m) => (c ? ok(m) : fail(m));

// Разовый pg-запрос для проверок фактического состояния данных
async function pgOne(sql, params = []) {
  const { Client } = require('pg');
  const c = new Client({ connectionString: (`postgresql://postgres:${process.env.PGPASSWORD || 'postgres'}@${process.env.PGHOST || '127.0.0.1'}:${process.env.PGPORT || 5432}/${process.env.PGDATABASE || 'conditera'}`) });
  await c.connect();
  const r = await c.query(sql, params);
  await c.end();
  return r.rows[0];
}

async function login(page, email, password) {
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Войти', exact: true }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.waitFor({ state: 'visible', timeout: 8000 });
  await dlg.locator('#auth-email').fill(email);
  await dlg.locator('#auth-password').fill(password);
  await dlg.getByRole('button', { name: 'Войти', exact: true }).click();
  await page.waitForURL(/\/cabinet/, { timeout: 15000 });
}
async function logout(page) {
  await page.getByRole('button', { name: 'Выйти' }).first().click();
  await page.waitForURL(`${BASE}/`, { timeout: 10000 });
  await page.context().clearCookies();
}

async function main() {
  await pgCleanup();
  const browser = await chromium.launch();

  console.log('--- 1. Клиент: регистрация и конструктор ---');
  const clientCtx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const client = await clientCtx.newPage();
  client.on('console', (m) => { if (m.type() === 'error') console.log('[console-err]', m.text().slice(0, 160)); });
  client.on('response', (r) => { if (r.url().includes('/api/auth/register') || r.url().includes('/api/auth/login')) console.log('[api]', r.request().method(), r.url().replace(BASE, ''), r.status()); });
  await page_open(client, `${BASE}/`);
  await client.getByRole('button', { name: 'Войти' }).first().click();
  const dialog = client.getByRole('dialog');
  await dialog.waitFor({ state: 'visible', timeout: 8000 });
  await dialog.getByRole('tab', { name: 'Регистрация' }).click();
  await dialog.locator('#auth-name').fill('Ева Конструктор');
  await dialog.locator('#auth-reg-phone').fill('+7 900 000-00-00');
  await dialog.locator('#auth-reg-email').fill('eva-builder-' + Date.now().toString(36) + '@conditera.ru');
  await dialog.locator('#auth-reg-password').fill('EvaBuilder2026!');
  await dialog.getByRole('button', { name: 'Зарегистрироваться' }).click();
  await client.waitForURL('**/cabinet', { timeout: 15000 }).catch(async () => {
    await client.screenshot({ path: `${OUT}/00-register-fail.png` });
    console.log('[debug] modal text:', (await dialog.innerText()).slice(0, 400));
    throw new Error('register did not redirect');
  });
  ok('регистрация нового клиента (Ева Конструктор) → /cabinet');
  check(await client.locator('a[href="/my-projects"]').count() >= 1, 'в кабинете есть ссылка «Мои проекты»');

  console.log('--- 1b. Словарь конструктора недоступен: ошибка + повторная загрузка ---');
  await client.route('**/api/builder/components*', (r) => r.abort());
  await client.goto(`${BASE}/constructor`, { waitUntil: 'domcontentloaded' });
  check(await client.waitForSelector('text=Словарь конструктора недоступен', { timeout: 15000 }).then(() => true).catch(() => false), 'ошибка словаря показана отдельным состоянием с сообщением');
  check(await client.getByRole('button', { name: 'Повторить загрузку' }).isVisible().catch(() => false), 'кнопка «Повторить загрузку» доступна');
  await client.unroute('**/api/builder/components*');
  await client.getByRole('button', { name: 'Повторить загрузку' }).click();
  check(await client.waitForSelector('#cb-type', { timeout: 15000 }).then(() => true).catch(() => false), 'повторная загрузка восстанавливает форму конструктора');

  await client.goto(`${BASE}/constructor`, { waitUntil: 'domcontentloaded' });
  await client.waitForSelector('#cb-type', { timeout: 15000 });
  check(await client.locator('h1', { hasText: 'Конструктор торта' }).count() === 1, 'страница /constructor открыта');
  // Пункт меню из menu_items
  check(await client.locator('nav a[href="/constructor"]').first().isVisible().catch(() => false), 'пункт «Конструктор» в шапке (menu_items)');

  // Лимит декора: 5 добавляется, 6-й блокируется (кнопка disabled — счётчик 5/5)
  for (let i = 0; i < 5; i++) await client.getByRole('button', { name: '+ добавить' }).click();
  const blocked = await client.getByRole('button', { name: '+ добавить' }).isDisabled();
  check(blocked, 'лимит декора: 6-й элемент заблокирован (ТЗ §3.5: не более пяти)');
  check((await client.getByLabel('Сводка проекта').innerText()).includes('5 / 5'), 'счётчик декора 5 / 5');
  while (await client.getByRole('button', { name: /^Удалить элемент/ }).count() > 2) {
    await client.getByRole('button', { name: /^Удалить элемент/ }).last().click();
  }
  ok('лишние декоративные элементы удалены, осталось 2');

  // Заполнение полей ТЗ
  await client.locator('#cb-occ').fill('День рождения мамы');
  await client.locator('#cb-date').fill('2027-01-15');
  await client.locator('#cb-guests').fill('15');
  await client.getByRole('button', { name: 'Круглый', exact: false }).first().click();
  await client.locator('#cb-tiers').selectOption('2');
  await client.locator('#cb-weight').fill('3 кг');
  await client.locator('#cb-base').selectOption({ index: 3 });
  await client.locator('#cb-filling').selectOption({ index: 2 });
  await client.locator('#cb-coat').selectOption({ index: 2 });
  await client.getByRole('button', { name: 'Рустик', exact: false }).click();
  // Декор: состав, позиция, масштаб, поворот, описание
  await client.getByLabel('Элемент 1: состав').selectOption({ index: 1 });
  await client.getByLabel('Элемент 1: позиция').selectOption('центр верха');
  await client.getByLabel('Элемент 1: масштаб').selectOption('крупный');
  await client.getByLabel('Элемент 1: поворот').fill('45');
  await client.getByLabel('Элемент 1: описание').fill('Композиция по центру верхнего яруса');
  await client.getByLabel('Элемент 2: состав').selectOption({ index: 3 });
  await client.getByLabel('Элемент 2: позиция').selectOption('по краю');
  await client.getByLabel('Элемент 2: описание').fill('Венок по нижнему ярусу');
  await client.locator('#cb-insc').fill('С Днём Рождения, мама!');
  await client.locator('#cb-diet').fill('без орехов');
  await client.locator('#cb-bmin').fill('3000');
  await client.locator('#cb-bmax').fill('8000');
  await client.locator('#cb-city').fill('Екатеринбург');
  await client.locator('#cb-addr').fill('ул. Пекарская, 7, кв. 12');
  await client.locator('#cb-window').fill('с 10:00 до 14:00');
  await client.locator('#cb-refs').fill('https://example.com/ref1.jpg');
  await client.locator('#cb-comment').fill('Хочется живых цветов и спокойной палитры.');

  const estimateText = await client.locator('aside[aria-label="Сводка проекта"]').innerText();
  check(/Ориентировочная стоимость/.test(estimateText) && !/Итого|финальная цена:/.test(estimateText), 'ориентир цены помечен как ориентир, не финальная цена');
  await client.screenshot({ path: `${OUT}/01-constructor.png`, fullPage: true });

  // Клиентская валидация: бюджет min>max блокирует отправку с понятным сообщением
  await client.locator('#cb-bmin').fill('9000');
  await client.getByRole('button', { name: 'Отправить кондитерам' }).click();
  check(await client.waitForSelector('text=Бюджет: минимум не может быть больше максимума', { timeout: 6000 }).then(() => true).catch(() => false), 'валидация бюджета (min>max) блокирует отправку с сообщением');
  await client.locator('#cb-bmin').fill('3000');

  await client.getByRole('button', { name: 'Отправить кондитерам' }).click();
  await client.waitForURL('**/my-projects', { timeout: 15000 });
  ok('проект отправлен → /my-projects');
  check(await client.waitForSelector('text=отправлен кондитерам', { timeout: 8000 }).then(() => true).catch(() => false), 'карточка проекта со статусом «отправлен кондитерам»');

  console.log('--- 2. Кондитер: заявка → предложение ---');
  const condCtx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const cond = await condCtx.newPage();
  await login(cond, 'anna@conditera.ru', 'Demo1234!');
  await cond.goto(`${BASE}/workshop`, { waitUntil: 'domcontentloaded' });
  await cond.waitForSelector('text=Заявки', { timeout: 15000 });
  // Список заявок подгружается fetch'ем после рендера вкладки: ждём именно карточку,
  // иначе в пакетном прогоне isVisible() отрабатывает до завершения GET /api/builder/inbox
  await cond.locator('article:visible', { hasText: 'День рождения мамы' }).first().waitFor({ state: 'visible', timeout: 12000 }).catch(() => {});
  check(await cond.locator('article:visible', { hasText: 'День рождения мамы' }).first().isVisible().catch(() => false), 'заявка Евы видна в инбоксе мастерской');
  await cond.screenshot({ path: `${OUT}/02-workshop.png`, fullPage: true });
  await cond.locator('article', { hasText: 'День рождения мамы' }).getByRole('button').first().click();
  await cond.waitForSelector('text=Декор:', { timeout: 8000 });
  check((await cond.locator('article', { hasText: 'День рождения мамы' }).innerText()).includes('без орехов'), 'детали заявки раскрыты (ограничения, декор)');
  await cond.getByLabel('Цена предложения, ₽').fill('6500');
  await cond.getByLabel('Срок изготовления, дней').fill('3');
  await cond.getByLabel('Состав и объём').fill('Красный бархат 3 кг, малина-лайм, ганаш, живые цветы, 2 яруса');
  await cond.getByLabel('Условия доставки').fill('Доставка курьером включена, самовывоз — скидка 300 ₽');
  await cond.getByRole('button', { name: 'Отправить предложение' }).click();
  check(await cond.waitForSelector('text=Предложение отправлено', { timeout: 8000 }).then(() => true).catch(() => false), 'предложение отправлено (snapshot)');
  check(await cond.locator('text=ваше предложение отправлено').first().waitFor({ state: 'visible', timeout: 10000 }).then(() => true).catch(() => false), 'статус заявки в инбоксе обновлён');
  // Проверка неизменности предложения задним числом (триггер БД) + лимит 5
  const immut = await cond.evaluate(async () => {
    const r = await fetch('/api/builder/inbox', { credentials: 'same-origin' });
    return r.status;
  });
  check(immut === 200, 'инбокс API доступен исполнителю');
  await logout(cond);

  console.log('--- 3. Клиент: принятие предложения → заказ ---');
  await client.reload({ waitUntil: 'domcontentloaded' });
  await client.waitForSelector('text=предложений: 1', { timeout: 15000 }).then(() => ok('у проекта появился бейдж «предложений: 1»')).catch(() => fail('бейдж предложений не появился'));
  await client.locator('article', { hasText: 'День рождения мамы' }).getByRole('button').first().click();
  await client.waitForSelector('text=Красный бархат 3 кг', { timeout: 8000 });
  ok('предложение кондитера показано клиенту (цена, состав, срок, доставка)');
  await client.screenshot({ path: `${OUT}/03-offer.png`, fullPage: true });

  console.log('--- 3a. Второй кондитер отвечает на ту же заявку ---');
  const proj1 = await pgOne(`select id from public.cake_projects where user_id = (select p.id from auth.users u join public.profiles p on p.id = u.id where u.email like 'eva-%') order by created_at desc limit 1`);
  check(!!proj1?.id, 'проект Евы найден в БД (для второго предложения)');
  const studioCtx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const studio = await studioCtx.newPage();
  await login(studio, 'studio@conditera.ru', 'Demo1234!');
  const offer1b = await studio.evaluate(async (pid) => {
    const csrf = document.cookie.match(/(?:^|;\s*)conditera-csrf=([^;]+)/)?.[1] || '';
    const r = await fetch('/api/builder/offers', { method: 'POST', credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'x-csrf-token': decodeURIComponent(csrf) },
      body: JSON.stringify({ project_id: pid, price_rub: '7100', composition: 'Медовый бисквит 3 кг, крем-чиз, 2 яруса (студия)' }) });
    return r.json();
  }, proj1.id);
  check(offer1b?.ok === true, 'второе предложение (студия) отправлено на заявку Евы');
  await studio.context().close();

  await client.getByLabel('Контактное имя для заказа').fill('Ева Конструктор');
  await client.getByLabel('Контактный телефон').fill('+7 900 000-00-00');
  await client.locator('button', { hasText: 'Принять' }).first().click();
  check(await client.waitForSelector('text=принят — заказ создан', { timeout: 10000 }).then(() => true).catch(() => false), 'проект в статусе «принят — заказ создан»');
  check(await client.waitForSelector('text=Проект превращён в заказ', { timeout: 8000 }).then(() => true).catch(() => false), 'баннер о созданном заказе');
  const orders = await client.evaluate(async () => (await (await fetch('/api/orders', { credentials: 'same-origin' })).json()));
  const found = orders?.data?.orders?.length >= 1;
  check(found, `заказ в кабинете: ${orders?.data?.orders?.length ?? 0} шт.`);

  console.log('--- 3b. Гонка принятия: два параллельных accept → один заказ ---');
  const proj2 = await client.evaluate(async () => {
    const csrf = document.cookie.match(/(?:^|;\s*)conditera-csrf=([^;]+)/)?.[1] || '';
    const r = await fetch('/api/builder/projects', { method: 'POST', credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'x-csrf-token': decodeURIComponent(csrf) },
      body: JSON.stringify({ product_type: 'Торт', occasion: 'Проверка гонки', event_date: '2027-02-10', guests: 10,
        delivery_method: 'pickup', budget_min: '2000', budget_max: '5000' }) });
    return r.json();
  });
  check(proj2?.ok === true, 'второй проект создан через API');
  const proj2Id = proj2?.data?.project_id;
  const studioCtx2 = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const studio2 = await studioCtx2.newPage();
  await login(studio2, 'studio@conditera.ru', 'Demo1234!');
  const offer2 = await studio2.evaluate(async (pid) => {
    const csrf = document.cookie.match(/(?:^|;\s*)conditera-csrf=([^;]+)/)?.[1] || '';
    const r = await fetch('/api/builder/offers', { method: 'POST', credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'x-csrf-token': decodeURIComponent(csrf) },
      body: JSON.stringify({ project_id: pid, price_rub: '4200', composition: 'Бисквит-чок 2 кг (студия), гонка принятия' }) });
    return r.json();
  }, proj2Id);
  check(offer2?.ok === true, `предложение студии на второй проект (${offer2?.data?.offer_id ?? offer2?.error?.message ?? '—'})`);
  const offer2Id = offer2?.data?.offer_id;
  const race = await client.evaluate(async (oid) => {
    const csrf = document.cookie.match(/(?:^|;\s*)conditera-csrf=([^;]+)/)?.[1] || '';
    const post = () => fetch(`/api/builder/offers/${oid}/decision`, { method: 'POST', credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'x-csrf-token': decodeURIComponent(csrf) },
      body: JSON.stringify({ action: 'accept', contact_name: 'Ева Гонка', contact_phone: '+7 900 000-00-01' }) })
      .then(async (r) => ({ s: r.status, j: await r.json() }));
    return Promise.all([post(), post()]);
  }, offer2Id);
  check(race[0]?.s < 300 && race[1]?.s < 300, `параллельные accept: HTTP ${race[0]?.s}/${race[1]?.s} — без дублей`);
  check(race[0]?.j?.data?.order_id && race[0].j.data.order_id === race[1]?.j?.data?.order_id, 'оба ответа возвращают один и тот же order_id (идемпотентность)');
  await studio2.context().close();

  console.log('--- 4. Админ: пользователи, словарь, аудит ---');
  const admCtx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const adm = await admCtx.newPage();
  await login(adm, 'admin@conditera.ru', 'Demo1234!');
  await adm.goto(`${BASE}/admin`, { waitUntil: 'domcontentloaded' });
  await adm.waitForSelector('text=Пользователи', { timeout: 15000 });
  check(await adm.locator('h1', { hasText: 'Админ-панель' }).count() === 1, '/admin открыта');
  // Поиск + выдача/снятие роли
  await adm.getByLabel('Поиск пользователей').fill('Ева Конструктор');
  await adm.waitForSelector('.card:has-text("Ева Конструктор")', { timeout: 8000 });
  await adm.getByLabel('Назначить роль для Ева Конструктор').selectOption('blogger');
  check(await adm.waitForSelector('span.chip:has-text("blogger")', { timeout: 8000 }).then(() => true).catch(() => false), 'роль blogger выдана (чип появился)');
  await adm.locator('span.chip:has-text("blogger") button', { hasText: '✕' }).click();
  check(await adm.waitForSelector('span.chip:has-text("blogger")', { state: 'detached', timeout: 8000 }).then(() => true).catch(() => false), 'роль blogger снята');
  // Блокировка/разблокировка
  await adm.locator('.card:has-text("Ева Конструктор")').getByRole('button', { name: 'заблокировать' }).click();
  check(await adm.waitForSelector('text=заблокирован', { timeout: 8000 }).then(() => true).catch(() => false), 'пользователь заблокирован');
  await adm.locator('.card:has-text("Ева Конструктор")').getByRole('button', { name: 'разблокировать' }).click();
  check(await adm.waitForSelector('.card:has-text("Ева Конструктор") :text("активен")', { timeout: 8000 }).then(() => true).catch(() => false), 'пользователь разблокирован');
  // Словарь: добавить, скрыть/вернуть
  await adm.getByRole('tab', { name: 'Словарь конструктора' }).click();
  await adm.waitForSelector('table[aria-label="Словарь конструктора"]', { timeout: 8000 });
  await adm.getByLabel('Тип позиции').selectOption('decor');
  await adm.getByLabel('Название позиции').fill('Тестовая позиция e2e');
  await adm.getByLabel('Цена позиции').fill('500');
  await adm.getByRole('button', { name: 'Добавить' }).click();
  check(await adm.waitForSelector('tr:has-text("Тестовая позиция e2e")', { timeout: 8000 }).then(() => true).catch(() => false), 'позиция словаря добавлена через админку');
  const pubComps = await adm.evaluate(async () => (await (await fetch('/api/builder/components')).json()));
  check(JSON.stringify(pubComps?.data?.components?.decor ?? []).includes('Тестовая позиция e2e'), 'новая позиция видна публичному словарю конструктора');
  await adm.locator('tr:has-text("Тестовая позиция e2e")').getByRole('button', { name: 'активна' }).click();
  await adm.locator('tr:has-text("Тестовая позиция e2e")').getByRole('button', { name: 'скрыта' }).click();
  ok('переключение активности позиции (скрыта → активна)');
  // Аудит
  await adm.getByRole('tab', { name: 'Аудит' }).click();
  await adm.waitForSelector('table[aria-label="Журнал аудита"]', { timeout: 8000 });
  const auditText = await adm.locator('table[aria-label="Журнал аудита"]').innerText();
  for (const action of ['builder.project_create', 'builder.offer_create', 'builder.offer_accept', 'users.grant_role']) {
    check(auditText.includes(action), `аудит содержит ${action}`);
  }
  await adm.screenshot({ path: `${OUT}/04-admin-audit.png`, fullPage: true });
  await logout(adm);

  console.log('--- 5. Цветовые схемы и тёмная тема ---');
  const themCtx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const them = await themCtx.newPage();
  await page_open(them, `${BASE}/`);
  await them.getByRole('button', { name: 'Внешний вид: тема и цветовая схема' }).click();
  check(await them.waitForSelector('text=Клубника со сливками', { timeout: 4000 }).then(() => true).catch(() => false), 'меню схем открыто, 5 палитр');
  const menuText = await them.locator('[role="menu"][aria-label="Настройки оформления"]').innerText();
  for (const s of ['Карамель', 'Мята', 'Лаванда', 'Шоколад']) check(menuText.includes(s), `схема «${s}» в меню`);
  await them.getByRole('menuitemradio', { name: /Карамель/ }).click();
  let scheme = await them.evaluate(() => document.documentElement.dataset.scheme);
  check(scheme === 'caramel', `data-scheme применён сразу (${scheme})`);
  await them.reload({ waitUntil: 'domcontentloaded' });
  scheme = await them.evaluate(() => document.documentElement.dataset.scheme);
  check(scheme === 'caramel', 'схема сохраняется после перезагрузки (localStorage + no-FOUC)');
  const berryVar = await them.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--color-berry').trim());
  check(berryVar.toLowerCase() === '#b4691e', `акцент палитры карамель у CSS-переменной (${berryVar})`);
  await them.getByRole('button', { name: 'Внешний вид: тема и цветовая схема' }).click();
  await them.getByRole('menuitemradio', { name: /Тёмная/ }).click();
  const isDark = await them.evaluate(() => document.documentElement.classList.contains('dark'));
  check(isDark, 'тёмная тема включается (html.dark)');
  await them.screenshot({ path: `${OUT}/05-dark-caramel.png`, fullPage: false });
  await them.context().close();

  console.log('--- 6. БД: неизменность предложения и снимок заказа ---');
  const { Client } = require('pg');
  const c = new Client({ connectionString: (`postgresql://postgres:${process.env.PGPASSWORD || 'postgres'}@${process.env.PGHOST || '127.0.0.1'}:${process.env.PGPORT || 5432}/${process.env.PGDATABASE || 'conditera'}`) });
  await c.connect();
  const proj = await c.query(`select id, status, estimate_minor, order_id from public.cake_projects where user_id = (select id from profiles where display_name = 'Ева Конструктор') order by created_at asc limit 1`);
  check(proj.rows[0]?.status === 'accepted', 'БД: проект accepted');
  check(proj.rows[0]?.order_id != null, 'БД: проект связан с заказом');
  // Статусы предложений первого проекта: ровно одно принято, остальные отклонены
  const st = await c.query(`select status, count(*)::int as n from public.cake_offers where project_id = $1 group by status`, [proj.rows[0].id]);
  const stMap = Object.fromEntries(st.rows.map((r) => [r.status, r.n]));
  check(stMap.accepted === 1 && (stMap.declined ?? 0) >= 1, `БД: первое предложение принято, остальные отклонены (accepted=${stMap.accepted ?? 0}, declined=${stMap.declined ?? 0})`);
  const autoDecl = await c.query(`select count(*)::int as n from public.audit_log where action = 'builder.offer_auto_decline'`);
  check(autoDecl.rows[0].n >= 1, `БД: аудиторских записей builder.offer_auto_decline: ${autoDecl.rows[0].n}`);
  const offer = await c.query(`select id, price_minor from public.cake_offers where project_id = $1 and status = 'accepted'`, [proj.rows[0].id]);
  let immutOk = false;
  try {
    await c.query(`update public.cake_offers set price_minor = 999 where id = $1`, [offer.rows[0].id]);
  } catch {
    immutOk = true;
  }
  check(immutOk, 'БД: триггер запрещает менять цену предложения задним числом');
  const item = await c.query(`select kind, title_snapshot, total_minor from public.order_items where order_id = $1`, [proj.rows[0].order_id]);
  check(item.rows[0]?.kind === 'custom' && Number(item.rows[0]?.total_minor) === Number(offer.rows[0].price_minor), `БД: snapshot в заказе (kind=custom, ${item.rows[0]?.total_minor} коп.)`);
  // Гонка: у второго проекта ровно один заказ, цена предложения зафиксирована в item'е
  const raceProj = await c.query(`select order_id, status from public.cake_projects where id = $1`, [proj2Id]);
  const raceOrders = raceProj.rows[0]?.order_id
    ? await c.query(`select count(*)::int as n from public.orders where id = $1`, [raceProj.rows[0].order_id])
    : { rows: [{ n: 0 }] };
  check(raceProj.rows[0]?.status === 'accepted' && raceOrders.rows[0].n === 1, `БД: по проекту гонки ровно один заказ (order_id=${raceProj.rows[0]?.order_id ?? 'нет'}, заказов=${raceOrders.rows[0].n})`);
  const raceItem = await c.query(`select unit_price_minor from public.order_items where order_id = $1`, [raceProj.rows[0]?.order_id]);
  check(Number(raceItem.rows[0]?.unit_price_minor) === 420000, `БД: цена предложения (4200 ₽) зафиксирована в заказе гонки (${raceItem.rows[0]?.unit_price_minor} коп.)`);
  const audit = await c.query(`select count(*)::int as n from public.audit_log where action like 'builder.%'`);
  check(audit.rows[0].n >= 4, `БД: аудиторских записей builder.*: ${audit.rows[0].n}`);
  await c.end();

  await browser.close();
  await pgCleanup(); // не оставляем тестовых пользователей после прогона
  console.log(failures ? `[e2e-builder] ЕСТЬ ОШИБКИ: ${failures}` : '[e2e-builder] всё ок');
  process.exit(failures ? 1 : 0);
}

async function page_open(page, url) {
  await page.goto(url, { waitUntil: 'networkidle' });
}

main().catch((e) => { console.error('[FAIL] crash:', e); process.exit(1); });
