// E2E: сквозной производственный процесс ТЗ:
// конструктор → рецептуры (46 карт) → предложение кондитера с техкартой → принятие покупателем →
// заказ с НЕИЗМЕНЯЕМЫМ снимком производственной спецификации → рабочее место кондитера
// (этапы, отметки) → изменения после согласования (отдельные согласования).
// Проверка полного цикла: интерфейс → бизнес-логика → API → PostgreSQL → чтение → интерфейс.
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:3000';
const OUT = '/tmp/e2e-spec';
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

// API внутри браузерного контекста: куки сессии + CSRF double-submit (как api-client)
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
  await dlg.locator('#auth-name').fill('Ева Спецификация');
  await dlg.locator('#auth-reg-phone').fill('+7 900 000-00-01');
  await dlg.locator('#auth-reg-email').fill(email);
  await dlg.locator('#auth-reg-password').fill('EvaSpec2026!');
  await dlg.getByRole('button', { name: 'Зарегистрироваться' }).click();
  await page.waitForURL('**/cabinet', { timeout: 20000 });
}

async function cleanup() {
  const uids = (await pgQuery(`select id from auth.users where email like 'eva-spec-%'`)).map((r) => r.id);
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
    await pgQuery(`delete from public.cake_offer_specs where offer_id in (select id from public.cake_offers where project_id in (select id from public.cake_projects where user_id = $1))`, [uid]);
    await pgQuery(`delete from public.audit_log where target_id ~ '^[0-9a-fA-F-]{36}$' and target_id::uuid in (select id from public.cake_offers where project_id in (select id from public.cake_projects where user_id = $1))`, [uid]);
    await pgQuery(`delete from public.cake_offers where project_id in (select id from public.cake_projects where user_id = $1)`, [uid]);
    await pgQuery(`delete from public.cake_projects where user_id = $1`, [uid]);
    await pgQuery(`delete from public.in_app_notifications where user_id = $1`, [uid]);
    await pgQuery(`delete from public.notification_deliveries where recipient_user_id = $1`, [uid]);
    await pgQuery(`delete from public.audit_log where actor_user_id = $1`, [uid]);
    await pgQuery(`delete from auth.users where id = $1`, [uid]);
  }
  return uids.length;
}

async function main() {
  const existed = await cleanup();
  console.log(`cleanup: удалено прошлых тестовых покупателей: ${existed}`);

  const buyerEmail = `eva-spec-${Date.now().toString(36)}@conditera.ru`;
  const browser = await chromium.launch();

  // ---------- 1. Покупатель: регистрация + проект из конструктора ----------
  console.log('--- 1. Покупатель: регистрация и проект из конструктора ---');
  const buyerCtx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const buyer = await buyerCtx.newPage();
  await registerBuyer(buyer, buyerEmail);
  ok(`покупатель зарегистрирован: ${buyerEmail}`);

  const comps = await pgQuery(`select id, kind, slug from public.cake_components where kind in ('shape','base','filling','soaking','coating','decor') and is_active = true order by kind`);
  const compId = (kind) => comps.find((c) => c.kind === kind)?.id;
  check(compId('shape') && compId('base') && compId('filling'), 'словарь конструктора заполнен (shape/base/filling)');
  // Начинка, связанная с рецептурой: словарь filling, который встречается в названии производственной карты
  const recipeRows = await pgQuery(`select id, title from public.recipes where moderation_state='approved' and is_public = true order by title limit 10`);
  check(recipeRows.length >= 5, `производственные карты доступны (${recipeRows.length} из выборки; всего в БД см. ниже)`);
  const totalRecipes = await pgOne(`select count(*)::int as n from public.recipes`);
  check(totalRecipes.n >= 46, `библиотека рецептур на месте: ${totalRecipes.n} (46 карт + 3 демо)`);

  const projRes = await api(buyer, 'POST', '/api/builder/projects', {
    product_type: 'Торт на юбилей фирмы',
    occasion: 'Юбилей компании',
    event_date: '2027-03-15',
    guests: 12,
    shape_id: compId('shape'),
    tiers: 2,
    weight_hint: '2.5 кг',
    base_id: compId('base'),
    filling_id: compId('filling'),
    soaking_id: compId('soaking'),
    coating_id: compId('coating'),
    style_id: compId('style'),
    inscription: 'С днём рождения!',
    decorations: [{ component_id: compId('decor'), position: 'сверху', scale: 'средний', rotation: 0, description: 'свежие цветы' }],
    dietary: 'без орехов',
    budget_min: '6000',
    budget_max: '12000',
    city: 'Москва',
    delivery_method: 'courier',
    address: 'ул. Тестовая, 1',
    delivery_window: '10:00-14:00',
    ref_urls: ['https://example.com/ref1.jpg'],
    comment: 'Пожелание: не слишком сладко',
  });
  check(projRes.status === 201, `проект создан (${projRes.status})`);
  const projectId = projRes.json?.data?.project_id;
  check(Boolean(projectId), `project_id получен`);

  // Покупатель не имеет доступа к списку рецептур для предложений
  const buyerRecipes = await api(buyer, 'GET', '/api/recipes');
  check(buyerRecipes.status === 403, `покупателю закрыт список рецептур для предложений (${buyerRecipes.status})`);

  // ---------- 2. Кондитер: список рецептур + расчёт + предложение ----------
  console.log('--- 2. Кондитер: рецептуры, расчёт, предложение ---');
  const sellerCtx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const seller = await sellerCtx.newPage();
  await login(seller, 'studio@conditera.ru', 'Demo1234!');
  ok('кондитер (студия) вошёл');

  const recipesRes = await api(seller, 'GET', '/api/recipes');
  check(recipesRes.status === 200, `список рецептур доступен кондитеру (${recipesRes.status})`);
  const recipes = recipesRes.json?.data?.recipes ?? [];
  check(recipes.length >= 46, `кондитеру доступно ${recipes.length} рецептур (46 карт импорта)`);
  check(recipes.every((r) => r.ingredients_count > 0), 'у всех рецептур есть состав (ingredients_count > 0)');

  const r1 = recipes[0];
  const r2 = recipes[1] ?? recipes[0];
  // Предварительный расчёт (без сохранения) — сервер считает по картам
  const prevRes = await api(seller, 'POST', '/api/builder/offers/preview', {
    project_id: projectId,
    final_weight_g: 2500,
    recipes: [
      { recipe_id: r1.id, output_g: 1000, target_g: 1200 },
      { recipe_id: r2.id, output_g: 800, target_g: 700 },
    ],
  });
  check(prevRes.status === 200, `предварительный расчёт выполнен (${prevRes.status})`);
  const prevTech = prevRes.json?.data?.tech;
  check(prevTech?.recipes?.length === 2, 'привязки рецептур зафиксированы в расчёте');
  check(prevTech?.ingredients?.length > 0, `ингредиенты рассчитаны: ${prevTech?.ingredients?.length ?? 0} позиций`);
  check(prevTech?.ingredients?.every((i) => i.amount), 'у каждой позиции есть количество');
  check(prevTech?.stages?.length > 0, `технологические этапы: ${prevTech?.stages?.length ?? 0}`);
  check(Array.isArray(prevTech?.allergens), 'аллергены собраны');
  const totalTarget = prevTech?.total_target_g;
  check(totalTarget === 1900, `масса заготовок посчитана: ${totalTarget} г (1200+700)`);

  // Негатив: закрытая/несуществующая рецептура
  const negAccess = await api(seller, 'POST', '/api/builder/offers/preview', {
    recipes: [{ recipe_id: '11111111-1111-4111-8111-999999999999', output_g: 1000, target_g: 500 }],
  });
  check(negAccess.status === 403, `несуществующая рецептура отклонена (${negAccess.status})`);
  // Негатив: завышенный пересчёт (factor > 20)
  const negFactor = await api(seller, 'POST', '/api/builder/offers/preview', {
    recipes: [{ recipe_id: r1.id, output_g: 100, target_g: 5000 }],
  });
  check(negFactor.status === 400, `неразумный пересчёт отклонён (${negFactor.status})`);

  const offerRes = await api(seller, 'POST', '/api/builder/offers', {
    project_id: projectId,
    price_rub: '9 800',
    composition: 'Двухъярусный торт 2.5 кг: бисквит + начинка по карте, крем, оформление цветами',
    lead_days: 3,
    delivery_terms: 'Доставка входит в цену',
    notes: 'Надпись шоколадом',
    final_weight_g: 2500,
    recipes: [
      { recipe_id: r1.id, output_g: 1000, target_g: 1200 },
      { recipe_id: r2.id, output_g: 800, target_g: 700 },
    ],
  });
  check(offerRes.status === 201, `предложение отправлено (${offerRes.status})`);
  const offerId = offerRes.json?.data?.offer_id;
  const offerTech = offerRes.json?.data?.tech;
  check(offerTech?.ingredients?.length > 0, 'в ответе предложения — технологическая карта');

  // В PostgreSQL: cake_offer_specs 1:1 с предложением
  const specRow = await pgOne(`select final_weight_g, jsonb_array_length(recipes) as nr, tech from public.cake_offer_specs where offer_id = $1`, [offerId]);
  check(Boolean(specRow), 'техкарта предложения сохранена в cake_offer_specs');
  check(specRow?.final_weight_g === 2500, `вес изделия в техкарте: ${specRow?.final_weight_g}`);
  check(specRow?.nr === 2, `привязано рецептур в БД: ${specRow?.nr}`);

  // Неизменяемость техкарты: попытка UPDATE через SQL должна упасть триггером
  let immutableOk = false;
  try {
    await pgQuery(`update public.cake_offer_specs set final_weight_g = 9999 where offer_id = $1`, [offerId]);
  } catch (e) { immutableOk = String(e.message).includes('неизменяема'); }
  check(immutableOk, 'триггер запрещает правку техкарты задним числом');

  // ---------- 3. Покупатель видит техкарту и принимает предложение ----------
  console.log('--- 3. Покупатель: техкарта предложения и принятие ---');
  const projDetail = await api(buyer, 'GET', `/api/builder/projects/${projectId}`);
  check(projDetail.status === 200, `детали проекта получены (${projDetail.status})`);
  const detOffer = projDetail.json?.data?.offers?.[0];
  check(detOffer?.tech?.recipes?.length === 2, 'покупатель видит привязанные рецептуры');
  check(detOffer?.tech?.allergens?.length > 0, 'покупатель видит аллергены');

  const acceptRes = await api(buyer, 'POST', `/api/builder/offers/${offerId}/decision`, {
    action: 'accept', contact_name: 'Ева Тестовая', contact_phone: '+7 900 111-22-33',
  });
  check(acceptRes.status === 201, `предложение принято, заказ создан (${acceptRes.status})`);
  const orderId = acceptRes.json?.data?.order_id;
  check(Boolean(orderId), `order_id: ${orderId}`);

  // PostgreSQL: снимок + этапы + позиция заказа
  const orderRow = await pgOne(`select production_spec, total_minor::bigint as total_minor, status, order_number, contact_name from public.orders where id = $1`, [orderId]);
  check(Boolean(orderRow), 'заказ читается из PostgreSQL');
  check(orderRow?.production_spec && Object.keys(orderRow.production_spec).length > 2, 'неизменяемый снимок производственной спецификации записан');
  check(Number(orderRow?.total_minor) === 980000, `цена заказа из предложения: ${orderRow?.total_minor} коп.`);
  const ps = orderRow.production_spec;
  check(ps?.project?.product_type === 'Торт на юбилей фирмы', 'снимок: конфигурация изделия на месте');
  check(ps?.project?.inscription === 'С днём рождения!', 'снимок: надпись сохранена');
  check(ps?.commercial?.price_minor === 980000, 'снимок: коммерческие условия зафиксированы');
  check(Array.isArray(ps?.tech?.ingredients) && ps.tech.ingredients.length > 0, 'снимок: ингредиенты в технологической карте');
  const stagesDb = await pgQuery(`select rev, n, title, minutes, done_at from public.order_production_stages where order_id = $1 order by rev, n`, [orderId]);
  check(stagesDb.length === (ps?.tech?.stages?.length ?? 0), `этапы производственной инструкции в БД: ${stagesDb.length}`);
  const itemRow = await pgOne(`select kind, unit_price_minor::bigint as unit_price_minor from public.order_items where order_id = $1`, [orderId]);
  check(itemRow?.kind === 'custom' && Number(itemRow?.unit_price_minor) === 980000, 'позиция заказа kind=custom с ценой предложения');

  // Идемпотентность: повторный accept возвращает тот же заказ
  const accept2 = await api(buyer, 'POST', `/api/builder/offers/${offerId}/decision`, { action: 'accept', contact_name: 'Ева', contact_phone: '+7 900 111-22-33' });
  check(accept2.status === 200 && accept2.json?.data?.idempotent, `повторный accept идемпотентен (${accept2.status})`);
  const orderCount = await pgOne(`select count(*)::int as n from public.orders where idempotency_key = $1`, [`builder_offer:${offerId}`]);
  check(orderCount.n === 1, 'второй заказ не создан (уникальный ключ идемпотентности)');

  // Снимок неизменяем: SQL-update должен упасть триггером
  let guardOk = false;
  try {
    await pgQuery(`update public.orders set production_spec = '{}'::jsonb where id = $1`, [orderId]);
  } catch (e) { guardOk = String(e.message).includes('неизменяем'); }
  check(guardOk, 'триггер запрещает перезапись снимка спецификации');

  // ---------- 4. Доступ и рабочее место кондитера ----------
  console.log('--- 4. Рабочее место кондитера: спецификация и этапы ---');
  const specBuyer = await api(buyer, 'GET', `/api/orders/${orderId}/production-spec`);
  check(specBuyer.status === 200, `покупатель читает спецификацию (${specBuyer.status})`);
  const specSeller = await api(seller, 'GET', `/api/orders/${orderId}/production-spec`);
  check(specSeller.status === 200 && specSeller.json?.data?.order?.can_work === true, 'кондитер читает спецификацию, can_work=true');

  // Чужой кондитер не видит заказ
  const otherCtx = await browser.newContext();
  const other = await otherCtx.newPage();
  await login(other, 'anna@conditera.ru', 'Demo1234!');
  const specOther = await api(other, 'GET', `/api/orders/${orderId}/production-spec`);
  check(specOther.status === 403, `чужой кондитер не видит спецификацию (${specOther.status})`);
  const otherStage = await api(other, 'POST', `/api/orders/${orderId}/production-stages`, { rev: 0, n: 1, done: true });
  check(otherStage.status === 403, `чужому кондитеру закрыты отметки этапов (${otherStage.status})`);

  // Отметка этапа: кондитер отмечает, БД фиксирует кто и когда
  const firstStage = stagesDb[0];
  const markRes = await api(seller, 'POST', `/api/orders/${orderId}/production-stages`, { rev: 0, n: firstStage.n, done: true });
  check(markRes.status === 200, `этап ${firstStage.n} отмечен (${markRes.status})`);
  const marked = await pgOne(`select done_at, done_by from public.order_production_stages where order_id = $1 and rev = 0 and n = $2`, [orderId, firstStage.n]);
  check(Boolean(marked?.done_at), 'отметка зафиксирована в PostgreSQL');
  const studioId = await pgOne(`select p.id as id from public.profiles p join auth.users u on u.id = p.id where u.email = 'studio@conditera.ru'`);
  check(marked?.done_by === studioId?.id, 'done_by = кондитер');
  const markAgain = await api(seller, 'POST', `/api/orders/${orderId}/production-stages`, { rev: 0, n: firstStage.n, done: true });
  check(markAgain.status === 200 && markAgain.json?.data?.idempotent, 'повторная отметка идемпотентна');
  const unmark = await api(seller, 'POST', `/api/orders/${orderId}/production-stages`, { rev: 0, n: firstStage.n, done: false });
  check(unmark.status === 200, `отметка снята (${unmark.status})`);
  await api(seller, 'POST', `/api/orders/${orderId}/production-stages`, { rev: 0, n: firstStage.n, done: true });

  // ---------- 5. Изменения после согласования ----------
  console.log('--- 5. Изменения после согласования (отдельные согласования) ---');
  // 5.1 Кондитер предлагает цену; решение за покупателем
  const priceRev = await api(seller, 'POST', `/api/orders/${orderId}/spec-revisions`, {
    kind: 'price', price_rub: '10500', reason: 'Покупатель добавил второй декор', note: '+цветочная композиция',
  });
  check(priceRev.status === 201, `изменение цены предложено (${priceRev.status})`);
  const rev1 = priceRev.json?.data?.rev;
  const selfDecide = await api(seller, 'POST', `/api/orders/${orderId}/spec-revisions/decision`, { rev: rev1, action: 'accept' });
  check(selfDecide.status === 403, `автор не может сам принять своё изменение (${selfDecide.status})`);
  const declineRes = await api(buyer, 'POST', `/api/orders/${orderId}/spec-revisions/decision`, { rev: rev1, action: 'decline' });
  check(declineRes.status === 200, `покупатель отклонил изменение цены (${declineRes.status})`);
  const totalAfterDecline = await pgOne(`select total_minor::bigint as total_minor from public.orders where id = $1`, [orderId]);
  check(Number(totalAfterDecline.total_minor) === 980000, 'цена не изменилась после отклонения');

  // 5.2 Покупатель просит изменение состава (текстовое); кондитер принимает как договорённость
  const compRevBuyer = await api(buyer, 'POST', `/api/orders/${orderId}/spec-revisions`, {
    kind: 'composition', reason: 'Хочу заменить декор на макаруны', note: 'макаруны вместо живых цветов',
  });
  check(compRevBuyer.status === 201, `покупатель предложил изменение состава (${compRevBuyer.status})`);
  const rev2 = compRevBuyer.json?.data?.rev;
  // Кондитер отвечает встречным изменением с пересчётом технологии (сервер считает по картам)
  const r3 = recipes[2] ?? r1;
  const compRevSeller = await api(seller, 'POST', `/api/orders/${orderId}/spec-revisions`, {
    kind: 'composition', reason: 'Согласовали замену декора; уточнена рецептура коржа',
    note: 'декор: макаруны', final_weight_g: 2600,
    recipes: [{ recipe_id: r1.id, output_g: 1000, target_g: 1400 }, { recipe_id: r3.id, output_g: 900, target_g: 800 }],
  });
  check(compRevSeller.status === 201, `кондитер предложил пересчитанную технологию (${compRevSeller.status})`);
  const rev3 = compRevSeller.json?.data?.rev;
  const rev3Row = await pgOne(`select full_tech from public.order_spec_revisions where order_id = $1 and rev = $2`, [orderId, rev3]);
  check(rev3Row?.full_tech?.ingredients?.length > 0, 'пересчитанная технология сохранена в изменении');
  const acceptRev3 = await api(buyer, 'POST', `/api/orders/${orderId}/spec-revisions/decision`, { rev: rev3, action: 'accept' });
  check(acceptRev3.status === 200, `покупатель принял новую редакцию (${acceptRev3.status})`);

  // Этапы: rev=0 выполненный сохранён, невыполненные удалены; rev=3 — действующая инструкция
  const stagesAfter = await pgQuery(`select rev, count(*)::int as n, count(done_at)::int as done from public.order_production_stages where order_id = $1 group by rev order by rev`, [orderId]);
  const rev0 = stagesAfter.find((s) => s.rev === 0);
  const rev3st = stagesAfter.find((s) => s.rev === rev3);
  check(rev0 && rev0.done === 1 && rev0.n === 1, `rev=0: выполненный этап сохранён (${rev0?.done}/${rev0?.n})`);
  check(rev3st && rev3st.n > 0, `rev=${rev3}: новая производственная инструкция (${rev3st?.n} этапов)`);
  const acceptRev2 = await api(seller, 'POST', `/api/orders/${orderId}/spec-revisions/decision`, { rev: rev2, action: 'accept' });
  check(acceptRev2.status === 200, `кондитер принял пожелание покупателя (${acceptRev2.status})`);

  // 5.3 Цена: согласование и серверный пересчёт до оплаты
  const priceRev2 = await api(seller, 'POST', `/api/orders/${orderId}/spec-revisions`, {
    kind: 'price', price_rub: '10500', reason: 'Согласовано с покупателем',
  });
  const rev4 = priceRev2.json?.data?.rev;
  const acceptRev4 = await api(buyer, 'POST', `/api/orders/${orderId}/spec-revisions/decision`, { rev: rev4, action: 'accept' });
  check(acceptRev4.status === 200, `изменение цены принято (${acceptRev4.status})`);
  const totalAfter = await pgOne(`select total_minor::bigint as total_minor from public.orders where id = $1`, [orderId]);
  check(Number(totalAfter.total_minor) === 1050000, `цена заказа пересчитана сервером: ${totalAfter.total_minor}`);
  const itemAfter = await pgOne(`select unit_price_minor::bigint as unit_price_minor, total_minor::bigint as total_minor from public.order_items where order_id = $1 and kind='custom'`, [orderId]);
  check(Number(itemAfter?.total_minor) === 1050000, 'позиция заказа синхронизирована с новой ценой');
  const psStill = await pgOne(`select production_spec->'commercial'->>'price_minor' as p from public.orders where id = $1`, [orderId]);
  check(Number(psStill?.p) === 980000, 'ИСХОДНЫЙ снимок не перезаписан (980000 сохранён)');

  // 5.4 После заявления об оплате цена блокируется
  const st1 = await api(seller, 'POST', `/api/orders/${orderId}/status`, { status: 'awaiting_payment' });
  check(st1.status === 200, `кондитер перевёл в awaiting_payment (${st1.status})`);
  const st2 = await api(buyer, 'POST', `/api/orders/${orderId}/status`, { status: 'payment_reported' });
  check(st2.status === 200, `покупатель заявил перевод (${st2.status})`);
  const priceLocked = await api(seller, 'POST', `/api/orders/${orderId}/spec-revisions`, { kind: 'price', price_rub: '12000', reason: 'Попробую после оплаты' });
  check(priceLocked.status === 409, `после payment_reported цена заблокирована (${priceLocked.status})`);

  // ---------- 6. Список заказов: флаг спецификации для обеих сторон ----------
  console.log('--- 6. Списки заказов и флаг спецификации ---');
  const ordersBuyer = await api(buyer, 'GET', '/api/orders');
  const buyerOrder = (ordersBuyer.json?.data?.orders ?? []).find((o) => o.id === orderId);
  check(buyerOrder?.has_production_spec === true, 'покупатель: has_production_spec=true');
  const ordersSeller = await api(seller, 'GET', '/api/orders');
  const sellerOrder = (ordersSeller.json?.data?.orders ?? []).find((o) => o.id === orderId);
  check(sellerOrder?.has_production_spec === true, 'кондитер: has_production_spec=true');

  // ---------- 7. Интерфейс: кабинеты обеих сторон ----------
  console.log('--- 7. Интерфейс: спецификация в кабинете и мастерской ---');
  await buyer.goto(`${BASE}/cabinet`, { waitUntil: 'networkidle' });
  const specBtn = buyer.getByRole('button', { name: 'Производственная спецификация заказа' }).first();
  await specBtn.waitFor({ state: 'visible', timeout: 10000 });
  await specBtn.click();
  await buyer.waitForSelector('[aria-label="Производственная спецификация заказа"]', { timeout: 10000 });
  const buyerPanelText = await buyer.locator('[aria-label="Производственная спецификация заказа"]').innerText();
  check(buyerPanelText.includes('Параметры изделия'), 'UI покупателя: параметры изделия');
  check(buyerPanelText.includes('Привязанные рецептуры') || buyerPanelText.includes('производственные карты'), 'UI покупателя: рецептуры');
  check(buyerPanelText.includes('Ингредиенты'), 'UI покупателя: ингредиенты');
  check(buyerPanelText.includes('Аллергены'), 'UI покупателя: аллергены');
  check(buyerPanelText.includes('Изменения после согласования'), 'UI покупателя: изменения');
  check(/10[\s\u00A0]500/.test(buyerPanelText), 'UI покупателя: обновлённая цена');
  await buyer.screenshot({ path: `${OUT}/buyer-spec.png`, fullPage: false });

  // Мобильный вид покупателя
  const mobCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const mob = await mobCtx.newPage();
  await login(mob, buyerEmail, 'EvaSpec2026!');
  await mob.goto(`${BASE}/cabinet`, { waitUntil: 'networkidle' });
  await mob.getByRole('button', { name: 'Производственная спецификация заказа' }).first().click();
  await mob.waitForSelector('[aria-label="Производственная спецификация заказа"]', { timeout: 10000 });
  await mob.screenshot({ path: `${OUT}/buyer-spec-mobile.png`, fullPage: false });
  const mobOverflow = await mob.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(mobOverflow <= 2, `мобильный: без горизонтального переполнения (${mobOverflow}px)`);
  await mobCtx.close();

  // Мастерская кондитера: этапы с чекбоксами
  await seller.goto(`${BASE}/workshop`, { waitUntil: 'networkidle' });
  // Частный заказ кондитера виден в кабинете; открываем спецификацию там
  await seller.goto(`${BASE}/cabinet`, { waitUntil: 'networkidle' });
  await seller.getByRole('button', { name: 'Производственная спецификация заказа' }).first().click();
  await seller.waitForSelector('[aria-label="Производственная спецификация заказа"]', { timeout: 10000 });
  const checkboxes = await seller.locator('[aria-label="Производственная спецификация заказа"] input[type="checkbox"]').count();
  check(checkboxes > 0, `UI кондитера: чекбоксы этапов (${checkboxes})`);
  const sellerPanel = await seller.locator('[aria-label="Производственная спецификация заказа"]').innerText();
  check(sellerPanel.includes('Технологическая последовательность'), 'UI кондитера: технологическая последовательность');
  await seller.screenshot({ path: `${OUT}/seller-spec.png`, fullPage: false });

  // ---------- 8. Полный прогон e2e-builder (регрессия базового конструктора) ----------
  console.log('--- 8. Регрессия: существующие функции не сломаны ---');
  // Чистим тестовые данные ДО регрессии: e2e-builder ищет свои заявки по тексту повода,
  // чужие статьи в инбоксе студии исказят выбор элемента.
  await cleanup();
  const { execFileSync } = require('child_process');
  try {
    const out = execFileSync('node', ['scripts/e2e-builder.cjs'], { cwd: process.cwd(), encoding: 'utf8', timeout: 420000 });
    const failed = /✗/.test(out);
    check(!failed, 'e2e-builder (базовый цикл конструктора) прошёл');
    if (failed) console.log(out.split('\n').filter((l) => l.includes('✗')).join('\n'));
  } catch (e) {
    check(false, `e2e-builder упал: ${String(e.message).slice(0, 200)}`);
  }

  await browser.close();
  console.log(failures === 0 ? '\nВСЕ ПРОВЕРКИ ПРОЙДЕНЫ' : `\nПРОВАЛЕНО: ${failures}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
