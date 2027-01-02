// E2E: прямой заказ из конструктора (сквозной процесс ТЗ):
// конфигурация покупателя → серверная котировка (подбор производственной карты + совместимость
// + цена по тарифам) → прямой заказ без предложения кондитера → неизменяемый снимок
// производственной спецификации → кабинеты сторон → изоляция организаций → негативы.
// Проверки §11: сохранение спецификации, правильный рецепт, серверная цена, повторное чтение,
// отображение у покупателя/кондитера/организации, отказ при недопустимой комбинации,
// отказ при подмене цены, чужой заказ, идемпотентность, отсутствие рецепта/тарифа,
// исторический снимок после изменения каталога.
// §3 (изоляция): cleanup НЕ мутирует библиотеку — удаляются только данные этого запуска
// (пользователь, проект, заказ, уведомления, аудит). Тариф задаётся админ-API детерминированно
// в каждом запуске и остаётся в библиотеке (восстановление руками SQL запрещено).
// §6: диаметр/ярусы без тарифного правила → согласование, выдуманной цены нет.
// §8: изменение тарифа/отвязка карты после заказа не меняют снимок существующего заказа.
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:3000';
const OUT = '/tmp/e2e-direct';
const RUN_ID = Date.now().toString(36);
const BUYER_EMAIL = `eva-direct-${RUN_ID}@conditera.ru`;
require('fs').mkdirSync(OUT, { recursive: true });
let failures = 0;
const ok = (m) => console.log(`  ✓ ${m}`);
const fail = (m) => { console.error(`  ✗ ${m}`); failures += 1; };
const check = (c, m) => (c ? ok(m) : fail(m));

async function pgQuery(sql, params = []) {
  const { Client } = require('pg');
  const c = new Client({ connectionString: `postgresql://postgres@${process.env.PGHOST || '127.0.0.1'}:${process.env.PGPORT || 5432}/${process.env.PGDATABASE || 'conditera'}` });
  await c.connect();
  const r = await c.query(sql, params);
  await c.end();
  return r.rows;
}
async function pgOne(sql, params = []) { return (await pgQuery(sql, params))[0]; }

async function api(page, method, path, body) {
  return page.evaluate(async ({ method, path, body }) => {
    const csrf = decodeURIComponent((document.cookie.split('; ').find((c) => c.startsWith('conditera-csrf=')) ?? '').split('=')[1] ?? '');
    const res = await fetch(path, {
      method,
      headers: { 'content-type': 'application/json', ...(method !== 'GET' ? { 'x-csrf-token': csrf } : {}) },
      credentials: 'same-origin',
      body: body != null ? JSON.stringify(body) : undefined,
    });
    let json = null;
    try { json = await res.json(); } catch { /* пусто */ }
    return { status: res.status, json };
  }, { method, path, body });
}

// Параллельные запросы в одном браузерном контексте (одна сессия) — гонка отправок формы
async function apiParallel(page, path, bodies) {
  return page.evaluate(async ({ path, bodies }) => {
    const csrf = decodeURIComponent((document.cookie.split('; ').find((c) => c.startsWith('conditera-csrf=')) ?? '').split('=')[1] ?? '');
    const results = await Promise.all(bodies.map(async (body) => {
      const res = await fetch(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
        credentials: 'same-origin',
        body: JSON.stringify(body),
      });
      let json = null;
      try { json = await res.json(); } catch { /* пусто */ }
      return { status: res.status, json };
    }));
    return results;
  }, { path, bodies });
}

async function login(page, email, password) {
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Войти', exact: true }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.waitFor({ state: 'visible', timeout: 8000 });
  await dlg.locator('#auth-email').fill(email);
  await dlg.locator('#auth-password').fill(password);
  await dlg.getByRole('button', { name: 'Войти', exact: true }).click();
  await page.waitForURL(/\/cabinet|\/workshop/, { timeout: 20000 });
}

async function registerBuyer(page, email) {
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Войти' }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.waitFor({ state: 'visible', timeout: 8000 });
  await dlg.getByRole('tab', { name: 'Регистрация' }).click();
  await dlg.locator('#auth-name').fill('Ева Прямойзаказ');
  await dlg.locator('#auth-reg-phone').fill('+7 900 000-00-02');
  await dlg.locator('#auth-reg-email').fill(email);
  await dlg.locator('#auth-reg-password').fill('EvaDirect2027!');
  await dlg.getByRole('button', { name: 'Зарегистрироваться' }).click();
  await page.waitForURL('**/cabinet', { timeout: 20000 });
}

const FILL_SLUG = 'fill-01-molochnaya-devochka';

// Данные одного запуска: пользователь по уникальному email с RUN_ID, его проект, заказ,
// уведомления и аудит-строки. Библиотечные таблицы (cake_components, recipes, связи,
// тарифы) НЕ трогаются: тариф задаётся админ-API в начале каждого запуска и сохраняется.
async function cleanupRun(email) {
  const uids = (await pgQuery(`select id from auth.users where email = $1`, [email])).map((r) => r.id);
  for (const uid of uids) {
    const orderIds = (await pgQuery(`select id from public.orders where client_id = $1`, [uid])).map((r) => r.id);
    for (const oid of orderIds) {
      await pgQuery(`delete from public.order_production_stages where order_id = $1`, [oid]);
      await pgQuery(`delete from public.order_spec_revisions where order_id = $1`, [oid]);
      await pgQuery(`delete from public.order_items where order_id = $1`, [oid]);
      await pgQuery(`delete from public.order_status_history where order_id = $1`, [oid]);
      await pgQuery(`delete from public.outbox_events where payload->>'order_id' = $1::text`, [String(oid)]);
      await pgQuery(`delete from public.audit_log where target_id = $1`, [oid]);
      await pgQuery(`delete from public.orders where id = $1`, [oid]);
    }
    await pgQuery(`delete from public.audit_log where target_id in (select id::text from public.cake_projects where user_id = $1)`, [uid]);
    await pgQuery(`delete from public.cake_projects where user_id = $1`, [uid]);
    await pgQuery(`delete from public.in_app_notifications where user_id = $1`, [uid]);
    await pgQuery(`delete from public.notification_deliveries where recipient_user_id = $1`, [uid]);
    await pgQuery(`delete from public.audit_log where actor_user_id = $1`, [uid]);
    await pgQuery(`delete from auth.users where id = $1`, [uid]);
  }
  return uids.length;
}

async function main() {
  // Восстановление после прерванных прошлых прогонов: только namespace теста (eva-direct-*).
  // Библиотека и тарифы не затрагиваются — см. cleanupRun.
  const stale = (await pgQuery(`select email from auth.users where email like 'eva-direct-%'`)).map((r) => r.email);
  for (const email of stale) await cleanupRun(email);
  if (stale.length > 0) console.log(`cleanup: удалены данные прерванных прошлых прогонов: ${stale.length}`);

  const buyerEmail = BUYER_EMAIL;
  const browser = await chromium.launch();

  // ---------- 0. Справочники и тарифы ----------
  console.log('--- 0. Справочники и тарифы ---');
  const fill = (await pgQuery(`select id, name, price_minor from public.cake_components where slug = $1`, [FILL_SLUG]))[0];
  const shape = (await pgQuery(`select id, name, price_minor from public.cake_components where slug = 'shape-heart'`))[0];
  check(!!fill && !!shape, 'тестовые позиции словаря на месте (начинка с картой + форма)');
  const link = await pgOne(
    `select r.id as recipe_id, r.title, r.conditer_id from public.cake_component_recipes m
     join public.cake_components c on c.id = m.component_id
     join public.recipes r on r.id = m.recipe_id where c.slug = $1`, [FILL_SLUG]
  );
  check(!!link && link.title.includes('Молочная девочка'), `карта начинки связана: ${link ? link.title : '—'}`);
  const studio = (await pgQuery(`select id from auth.users where email = 'studio@conditera.ru'`))[0];
  check(!!studio && studio.id === link.conditer_id, 'исполнитель прямой карты — студия (studio@conditera.ru)');

  const adminCtx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const admin = await adminCtx.newPage();
  await login(admin, 'admin@conditera.ru', 'Demo1234!');

  // Тариф задаётся админ-API детерминированно в КАЖДОМ запуске (не SQL) и сохраняется в
  // библиотеке после теста (§3): тест не сбрасывает чужие тарифы и не зависит от прошлого прогона.
  const setPrice = await api(admin, 'PATCH', `/api/admin/cake-components/${fill.id}`, { price_minor: 6500 });
  check(setPrice.status < 300, `тариф начинки задан админом: 6500 коп./кг (${fill.name})`);
  check(shape.price_minor === 30000, `тариф формы соответствует сиду: ${shape.price_minor} коп. (${shape.name}) — иначе каталог изменён вне теста`);

  // Ожидаемая серверная цена: 6500×3 кг (per_kg) + 30000 (fixed)
  const expectedMinor = 6500 * 3 + 30000;
  ok(`ожидаемая цена позитивной конфигурации: ${expectedMinor} коп. (6500/кг × 3 кг + 30000)`);

  // ---------- 1. Покупатель: котировка в UI конструктора ----------
  console.log('--- 1. Покупатель: конструктор и котировка прямого заказа ---');
  const buyerCtx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const buyer = await buyerCtx.newPage();
  await registerBuyer(buyer, buyerEmail);
  ok(`покупатель зарегистрирован: ${buyerEmail}`);

  await buyer.goto(`${BASE}/constructor`, { waitUntil: 'networkidle' });
  await buyer.locator('#cb-guests').fill('');
  await buyer.locator('#cb-weight').fill('3 кг');
  // Форма «Сердце» (кнопка) и начинка со связанной картой (select по value)
  await buyer.getByRole('button', { name: shape.name, exact: true }).click();
  await buyer.locator('#cb-filling').selectOption(fill.id);
  // Способ получения: самовывоз (иначе сервер требует адрес)
  await buyer.getByRole('button', { name: 'Самовывоз', exact: true }).click();
  await buyer.getByText('Проверяем возможность прямого заказа', { exact: false }).waitFor({ state: 'hidden', timeout: 1000 }).catch(() => {});
  await buyer.getByText('Прямой заказ доступен', { exact: true }).waitFor({ state: 'visible', timeout: 15000 });
  ok('котировка показала «Прямой заказ доступен» (рецепт + совместимость + полные тарифы)');
  const priceText = await buyer.getByText(expectedMinor === 49500 ? '495' : String(expectedMinor), { exact: false }).count();
  check(priceText > 0, `серверная цена видна покупателю (${expectedMinor} коп. = 495 ₽)`);
  const recipeShown = await buyer.getByText('Производственная карта: «Молочная девочка»', { exact: false }).count();
  check(recipeShown > 0, 'покупателю показано название производственной карты (без внутренних деталей)');

  // Выбор исполнителя и контакты
  await buyer.getByText('Студия «Сладкий уезд»', { exact: false }).first().click();
  await buyer.getByLabel('Контактное имя для заказа').fill('Ева Прямойзаказ');
  await buyer.getByLabel('Контактный телефон').fill('+7 900 000-00-02');
  const submitBtn = buyer.getByRole('button', { name: 'Оформить заказ', exact: true });
  check(await submitBtn.count() === 1, 'кнопка сменилась на «Оформить заказ» после выбора исполнителя');

  await submitBtn.click();
  await buyer.waitForURL(/\/cabinet/, { timeout: 20000 });
  ok('после оформления — переход в кабинет покупателя');

  // ---------- 2. БД: заказ, снимок, этапы, идемпотентность ----------
  console.log('--- 2. PostgreSQL: заказ, снимок спецификации, этапы ---');
  const proj = (await pgQuery(`select id, status, order_id, assigned_conditer_id, client_key, diameter_cm from public.cake_projects where user_id = $1`, [(await pgQuery(`select id from auth.users where email = $1`, [buyerEmail]))[0].id]))[0];
  check(!!proj && proj.status === 'accepted' && !!proj.order_id, 'проект принят и привязан к заказу (status=accepted, order_id)');
  check(proj.assigned_conditer_id === studio.id, 'исполнитель заказа — выбранная студия');
  check(!!proj.client_key, 'client_key формы сохранён (идемпотентность)');

  const order = (await pgQuery(`select id, order_number, status, total_minor, org_id, conditer_id, production_spec, idempotency_key from public.orders where id = $1`, [proj.order_id]))[0];
  check(order.status === 'new', 'статус заказа: new (существующий жизненный цикл)');
  check(Number(order.total_minor) === expectedMinor, `цена заказа = серверному расчёту (${order.total_minor} = ${expectedMinor})`);
  check(order.conditer_id === studio.id, 'conditer_id = выбранной студии');
  check(order.idempotency_key === `builder_project:${proj.id}`, 'детерминированный ключ идемпотентности builder_project:<id>');
  const spec = order.production_spec;
  check(spec?.project?.filling === fill.name, `снимок спецификации: начинка «${spec?.project?.filling}»`);
  check(spec?.project?.shape === shape.name, `снимок: форма «${spec?.project?.shape}»`);
  check(spec?.commercial?.pricing_source === 'component_tariffs', 'источник цены в снимке: тарифы конструктора (не оффер)');
  check(spec?.commercial?.price_minor === expectedMinor, 'цена в снимке совпадает с серверным расчётом');
  const specRecipe = spec?.tech?.recipes?.[0];
  check(specRecipe?.recipe_id === link.recipe_id, 'применена именно карта выбранной начинки (recipe_id)');
  check(specRecipe?.target_g === 3000, `целевая масса в снимке: ${specRecipe?.target_g} г (вес 3 кг)`);
  check((spec?.tech?.stages ?? []).length > 0, `этапы технологии в снимке: ${(spec?.tech?.stages ?? []).length}`);
  const stages = await pgOne(`select count(*)::int as n from public.order_production_stages where order_id = $1`, [order.id]);
  check(stages.n === (spec?.tech?.stages ?? []).length && stages.n > 0, `производственная инструкция (rev=0): ${stages.n} этапов = техкарте`);
  const item = (await pgQuery(`select kind, unit_price_minor, total_minor from public.order_items where order_id = $1`, [order.id]))[0];
  check(item.kind === 'custom' && Number(item.total_minor) === expectedMinor, `позиция заказа kind='custom', сумма ${item.total_minor}`);
  const dupOrders = await pgOne(`select count(*)::int as n from public.orders where idempotency_key = $1`, [`builder_project:${proj.id}`]);
  check(dupOrders.n === 1, 'ровно один заказ на ключ идемпотентности');

  // ---------- 3. Повторное чтение и кабинеты ----------
  console.log('--- 3. Повторное чтение и кабинеты сторон ---');
  const buyerOrders = await api(buyer, 'GET', '/api/orders');
  const buyerOrder = buyerOrders.json?.data?.orders?.find((o) => o.id === order.id);
  check(!!buyerOrder && buyerOrder.has_production_spec === true, 'кабинет покупателя: заказ со спецификацией восстановлен из БД');
  const specPanel = await api(buyer, 'GET', `/api/orders/${order.id}/production-spec`);
  check(specPanel.status === 200 && specPanel.json?.data?.spec?.commercial?.price_minor === expectedMinor, 'повторное чтение снимка покупателем: цена и состав из БД');
  const projList = await api(buyer, 'GET', '/api/builder/projects');
  const projRow = projList.json?.data?.projects?.find((p) => p.id === proj.id);
  check(!!projRow && projRow.order_id === order.id && !!projRow.order_number, `список «Мои проекты»: order_id + номер ${projRow?.order_number ?? '—'}`);

  const studioCtx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const studioPage = await studioCtx.newPage();
  await login(studioPage, 'studio@conditera.ru', 'Demo1234!');
  const studioOrders = await api(studioPage, 'GET', '/api/orders');
  const studioOrder = studioOrders.json?.data?.orders?.find((o) => o.id === order.id);
  check(!!studioOrder, 'кабинет кондитера: заказ виден исполнителю');
  const specConditer = await api(studioPage, 'GET', `/api/orders/${order.id}/production-spec`);
  check(specConditer.status === 200 && specConditer.json?.data?.order?.can_work === true, 'кондитер читает спецификацию с правом работы (can_work)');
  const conditerStages = specConditer.json?.data?.stages ?? [];
  check(conditerStages.length > 0, `кондитер получает производственную инструкцию (${conditerStages.length} этапов)`);

  // ---------- 4. Изоляция: чужой исполнитель не видит заказ ----------
  console.log('--- 4. Изоляция организаций и чужих исполнителей ---');
  const annaCtx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const anna = await annaCtx.newPage();
  await login(anna, 'anna@conditera.ru', 'Demo1234!');
  const annaOrder = await api(anna, 'GET', `/api/orders/${order.id}`);
  check(annaOrder.status >= 400 || annaOrder.json?.data?.order?.id !== order.id, 'чужой кондитер не получает заказ (403/404)');
  const annaSpec = await api(anna, 'GET', `/api/orders/${order.id}/production-spec`);
  check(annaSpec.status >= 400, 'чужой кондитер не получает спецификацию');
  const annaList = await api(anna, 'GET', '/api/orders');
  check(!annaList.json?.data?.orders?.some((o) => o.id === order.id), 'чужой кондитер не видит заказ в списке');

  // ---------- 5. Негативы: подмена, недопустимые комбинации ----------
  console.log('--- 5. Негативы: подмена цены, недопустимые комбинации ---');
  const tamperBody = {
    product_type: 'Торт', guests: null, weight_hint: '3 кг', shape_id: shape.id,
    filling_id: fill.id, tiers: 1, delivery_method: 'pickup',
    executor_id: studio.id, contact_name: 'Ева', contact_phone: '+7 900 000-00-02',
    client_key: crypto.randomUUID ? crypto.randomUUID() : undefined,
    price_minor: 1, total_minor: 1, estimate_minor: 1,
  };
  const tamperRes = await api(buyer, 'POST', '/api/builder/projects', tamperBody);
  check(tamperRes.status === 201 && tamperRes.json?.data?.order_id, 'подмена цены в запросе не мешает серверу создать заказ');
  const tamperOrder = (await pgQuery(`select total_minor from public.orders where id = $1`, [tamperRes.json.data.order_id]))[0];
  check(Number(tamperOrder.total_minor) === expectedMinor, `подменённая цена проигнорирована: в БД ${tamperOrder.total_minor} (серверный расчёт)`);
  const tamperItem = (await pgQuery(`select total_minor from public.order_items where order_id = $1`, [tamperRes.json.data.order_id]))[0];
  check(Number(tamperItem.total_minor) === expectedMinor, 'позиция заказа тоже без подмены');

  // Идемпотентность: повтор той же отправки (тот же client_key) — дубля нет
  const againRes = await api(buyer, 'POST', '/api/builder/projects', tamperBody);
  check(againRes.status === 200 && againRes.json?.data?.idempotent === true && againRes.json.data.project_id === tamperRes.json.data.project_id, 'повторная отправка (тот же client_key) возвращает тот же проект');
  const againCount = await pgOne(`select count(*)::int as n from public.orders where idempotency_key = $1`, [`builder_project:${tamperRes.json.data.project_id}`]);
  check(againCount.n === 1, 'повторная отправка не создала второй заказ');

  // Недопустимая комбинация: несовпадение типов словаря
  const badKind = await api(buyer, 'POST', '/api/builder/projects', {
    product_type: 'Торт', weight_hint: '3 кг', base_id: fill.id, delivery_method: 'pickup',
  });
  check(badKind.status === 400 && badKind.json?.error?.code === 'COMPONENT_KIND_MISMATCH', 'недопустимая комбинация: тип словаря не совпал (400)');
  // Несуществующий компонент
  const badComp = await api(buyer, 'POST', '/api/builder/projects', {
    product_type: 'Торт', weight_hint: '3 кг', base_id: '00000000-0000-4000-8000-000000000000', delivery_method: 'pickup',
  });
  check(badComp.status === 400 && badComp.json?.error?.code === 'COMPONENT_UNAVAILABLE', 'несуществующий компонент отклонён (400)');
  // Прямой заказ самому себе запрещён
  const selfDirect = await api(buyer, 'POST', '/api/builder/projects', {
    product_type: 'Торт', weight_hint: '3 кг', filling_id: fill.id, delivery_method: 'pickup',
    executor_id: (await pgQuery(`select id from auth.users where email = $1`, [buyerEmail]))[0].id,
    contact_name: 'Ева', contact_phone: '+7 900 000-00-02', client_key: crypto.randomUUID(),
  });
  check(selfDirect.status === 400 && selfDirect.json?.error?.code === 'DIRECT_UNAVAILABLE', 'прямой заказ самому себе отклонён (DIRECT_UNAVAILABLE)');

  // ---------- 6. Котировка: нет карты / нет тарифа / несовместимость ----------
  console.log('--- 6. Котировка: согласование вместо фиктивной цены ---');
  const mango = (await pgQuery(`select id from public.cake_components where slug = 'fill-mango-passion'`))[0];
  const noRecipe = await api(buyer, 'POST', '/api/builder/quote', { weight_hint: '3 кг', filling_id: mango.id });
  check(noRecipe.status === 200 && noRecipe.json?.data?.mode === 'offer', 'начинка без производственной карты → согласование (mode=offer)');
  check((noRecipe.json?.data?.reasons ?? []).join(' ').includes('карт'), 'причина согласования объясняет отсутствие карты');
  check(noRecipe.json?.data?.executors?.length === 0, 'исполнители для прямой карты не подставляются случайно');

  const fill2 = (await pgQuery(`select id, name from public.cake_components where slug = 'fill-02-klubnichnye-oblaka'`))[0];
  const noTariff = await api(buyer, 'POST', '/api/builder/quote', { weight_hint: '3 кг', filling_id: fill2.id });
  check(noTariff.status === 200 && noTariff.json?.data?.mode === 'offer', 'карта есть, но тариф не задан → согласование');
  check((noTariff.json?.data?.reasons ?? []).join(' ').includes('Тарифы не заданы'), 'причина согласования называет позиции без тарифов');
  check(noTariff.json?.data?.price_minor == null, 'фиктивная цена не подставляется (price=null)');

  const baseChocolate = (await pgQuery(`select id from public.cake_components where slug = 'base-chocolate'`))[0];
  const incompat = await api(buyer, 'POST', '/api/builder/quote', { weight_hint: '3 кг', filling_id: fill.id, base_id: baseChocolate.id });
  check(incompat.status === 200 && incompat.json?.data?.mode === 'offer', 'основа вне производственной карты → согласование');
  check((incompat.json?.data?.reasons ?? []).join(' ').toLowerCase().includes('основа'), 'причина согласования называет несовместимую основу');

  // §6: параметры без подтверждённых тарифных правил (диаметр, ярусы) не получают выдуманных сумм
  const diamQuote = await api(buyer, 'POST', '/api/builder/quote', { weight_hint: '3 кг', filling_id: fill.id, diameter_cm: 24 });
  check(diamQuote.status === 200 && diamQuote.json?.data?.mode === 'offer', 'диаметр без тарифного правила → согласование (mode=offer)');
  check((diamQuote.json?.data?.reasons ?? []).join(' ').includes('Диаметр'), 'причина согласования называет диаметр без тарифного правила');
  check(diamQuote.json?.data?.price_minor == null, 'финальная цена не выдаётся при диаметре без тарифа (price=null)');
  const tiersQuote = await api(buyer, 'POST', '/api/builder/quote', { weight_hint: '3 кг', filling_id: fill.id, tiers: 2 });
  check(tiersQuote.status === 200 && tiersQuote.json?.data?.mode === 'offer', 'ярусы без тарифного правила → согласование (mode=offer)');
  check((tiersQuote.json?.data?.reasons ?? []).join(' ').includes('ярусов'), 'причина согласования называет число ярусов без тарифного правила');
  const diamOrder = await api(buyer, 'POST', '/api/builder/projects', {
    product_type: 'Торт', weight_hint: '3 кг', shape_id: shape.id, filling_id: fill.id, tiers: 1,
    delivery_method: 'pickup', executor_id: studio.id, contact_name: 'Ева', contact_phone: '+7 900 000-00-02',
    client_key: crypto.randomUUID(), diameter_cm: 24,
  });
  check(diamOrder.status === 400 && diamOrder.json?.error?.code === 'DIRECT_UNAVAILABLE', 'прямой заказ с диаметром без тарифа отклонён (DIRECT_UNAVAILABLE)');
  check((diamOrder.json?.error?.details?.reasons ?? []).join(' ').includes('Диаметр'), 'сервер называет причину: диаметр требует согласования');
  const tiersOrder = await api(buyer, 'POST', '/api/builder/projects', {
    product_type: 'Торт', weight_hint: '3 кг', shape_id: shape.id, filling_id: fill.id, tiers: 2,
    delivery_method: 'pickup', executor_id: studio.id, contact_name: 'Ева', contact_phone: '+7 900 000-00-02',
    client_key: crypto.randomUUID(),
  });
  check(tiersOrder.status === 400 && tiersOrder.json?.error?.code === 'DIRECT_UNAVAILABLE', 'прямой заказ с ярусами без тарифа отклонён (DIRECT_UNAVAILABLE)');
  // Некорректные значения параметров отклоняются валидацией (граничные значения)
  const badDiam = await api(buyer, 'POST', '/api/builder/quote', { weight_hint: '3 кг', filling_id: fill.id, diameter_cm: 500 });
  check(badDiam.status === 400 && badDiam.json?.error?.code === 'BAD_DIAMETER', 'некорректный диаметр отклонён (BAD_DIAMETER)');
  const badTiers = await api(buyer, 'POST', '/api/builder/quote', { weight_hint: '3 кг', filling_id: fill.id, tiers: 9 });
  check(badTiers.status === 400 && badTiers.json?.error?.code === 'BAD_TIERS', 'некорректное число ярусов отклонено (BAD_TIERS)');

  // ---------- 7. Гонка: конкурентная отправка одной формы ----------
  console.log('--- 7. Конкурентная отправка (гонка) ---');
  const raceKey = crypto.randomUUID();
  const raceBodies = Array.from({ length: 4 }, () => ({
    product_type: 'Торт', weight_hint: '3 кг', shape_id: shape.id, filling_id: fill.id,
    tiers: 1, delivery_method: 'pickup',
    executor_id: studio.id, contact_name: 'Ева', contact_phone: '+7 900 000-00-02',
    client_key: raceKey,
  }));
  const raceRes = await apiParallel(buyer, '/api/builder/projects', raceBodies);
  const raceCreated = raceRes.filter((r) => r.status === 201);
  const raceIdempotent = raceRes.filter((r) => r.status === 200 && r.json?.data?.idempotent);
  check(raceCreated.length + raceIdempotent.length === 4, `все 4 конкурентных запроса завершились (создано ${raceCreated.length}, идемпотентно ${raceIdempotent.length})`);
  const raceProjects = await pgOne(`select count(*)::int as n from public.cake_projects where client_key = $1`, [raceKey]);
  check(raceProjects.n === 1, `конкурентная отправка создала один проект (${raceProjects.n})`);
  const raceOrderKey = `builder_project:${(await pgQuery(`select id from public.cake_projects where client_key = $1`, [raceKey]))[0].id}`;
  const raceOrders = await pgOne(`select count(*)::int as n from public.orders where idempotency_key = $1`, [raceOrderKey]);
  check(raceOrders.n === 1, `конкурентная отправка создала один заказ (${raceOrders.n})`);

  // ---------- 8. Исторический снимок переживает изменение каталога ----------
  console.log('--- 8. Исторический снимок спецификации ---');
  await api(admin, 'PATCH', `/api/admin/cake-components/${fill.id}`, { name: 'Молочная девочка (каталог изменён)' });
  const specAfter = (await pgQuery(`select production_spec->'project'->>'filling' as filling, total_minor from public.orders where id = $1`, [order.id]))[0];
  check(specAfter.filling === fill.name, `снимок не изменился после правки каталога: «${specAfter.filling}»`);
  check(Number(specAfter.total_minor) === expectedMinor, 'сумма заказа не изменилась после правки каталога');
  await api(admin, 'PATCH', `/api/admin/cake-components/${fill.id}`, { name: fill.name });
  const quoteAfterRename = await api(buyer, 'POST', '/api/builder/quote', { weight_hint: '3 кг', filling_id: fill.id });
  check(quoteAfterRename.status === 200 && quoteAfterRename.json?.data?.mode === 'direct', 'котировка живая: имя каталога восстановлено');

  // §8: изменение Тарифа после заказа не меняет снимок существующего заказа
  await api(admin, 'PATCH', `/api/admin/cake-components/${fill.id}`, { price_minor: 9900 });
  const priceAfter = (await pgQuery(`select total_minor, production_spec->'commercial'->>'price_minor' as spec_price from public.orders where id = $1`, [order.id]))[0];
  check(Number(priceAfter.total_minor) === expectedMinor, `сумма заказа не изменилась после смены тарифа (${priceAfter.total_minor})`);
  check(Number(priceAfter.spec_price) === expectedMinor, 'цена в снимке спецификации не изменилась после смены тарифа');
  const liveQuote = await api(buyer, 'POST', '/api/builder/quote', { weight_hint: '3 кг', filling_id: fill.id });
  check(Number(liveQuote.json?.data?.price_minor) === 9900 * 3, 'живая котировка использует новый тариф (начинка 9900 коп./кг × 3 кг, без формы в запросе)');
  await api(admin, 'PATCH', `/api/admin/cake-components/${fill.id}`, { price_minor: 6500 });

  // §8: отвязка карты не разрушает снимок существующего заказа; связь восстанавливается API
  await api(admin, 'DELETE', `/api/admin/cake-components/${fill.id}/recipes?recipe_id=${link.recipe_id}`);
  const unbound = await pgOne(`select count(*)::int as n from public.cake_component_recipes where component_id = $1 and recipe_id = $2`, [fill.id, link.recipe_id]);
  check(unbound.n === 0, 'связь отключена через админ-API');
  const specUnbound = (await pgQuery(`select production_spec->'tech'->'recipes'->0->>'recipe_id' as rid, total_minor from public.orders where id = $1`, [order.id]))[0];
  check(specUnbound.rid === link.recipe_id && Number(specUnbound.total_minor) === expectedMinor, 'снимок заказа после отвязки карты прежний (рецепт и цена)');
  const quoteUnbound = await api(buyer, 'POST', '/api/builder/quote', { weight_hint: '3 кг', filling_id: fill.id });
  check(quoteUnbound.status === 200 && quoteUnbound.json?.data?.mode === 'offer', 'после отвязки новые заказы идут на согласование (mode=offer)');
  const rebind = await api(admin, 'POST', `/api/admin/cake-components/${fill.id}/recipes`, { recipe_id: link.recipe_id });
  check(rebind.status === 201, 'связь восстановлена через админ-API (история заказов не затронута)');
  const rebindDup = await api(admin, 'POST', `/api/admin/cake-components/${fill.id}/recipes`, { recipe_id: link.recipe_id });
  check(rebindDup.status === 400 && rebindDup.json?.error?.code === 'LINK_DUPLICATE', 'повторная привязка той же карты отклонена (LINK_DUPLICATE)');

  // ---------- 9. Скриншоты ----------
  await buyer.goto(`${BASE}/cabinet`, { waitUntil: 'networkidle' });
  await buyer.getByText('Производственная спецификация заказа', { exact: false }).first().click().catch(() => {});
  await buyer.waitForTimeout(600);
  await buyer.screenshot({ path: `${OUT}/buyer-cabinet.png`, fullPage: false });
  ok('скриншот кабинета покупателя сохранён');

  await browser.close();

  // ---------- 10. Очистка ----------
  const removed = await cleanupRun(buyerEmail);
  const fillFinal = (await pgQuery(`select price_minor, name from public.cake_components where slug = $1`, [FILL_SLUG]))[0];
  console.log(`cleanup: данные запуска удалены (${removed} пользователь(ей)); тариф начинки в библиотеке: ${fillFinal?.price_minor} коп., название: «${fillFinal?.name}»`);

  console.log(failures === 0 ? '\n[e2e-builder-direct] всё ок' : `\n[e2e-builder-direct] ЕСТЬ ОШИБКИ: ${failures}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
