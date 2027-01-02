// E2E: административное управление библиотекой (§5–§7).
// Цикл: интерфейс → API → PostgreSQL → повторное чтение → интерфейс.
// Проверки: серверная авторизация (аноним/кондитер/админ), RBAC, привязка/отвязка
// карт через UI, защита от дублей и несуществующих карт, тип компонента,
// покрытие библиотеки (без карты / без тарифа), ведение выход партии карты.
// Библиотека возвращается в исходное состояние: отвязка удаляет только добавленную
// в этом прогоне связь; выход партии очищается после проверки.
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:3000';
const OUT = '/tmp/e2e-admin-links';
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

async function login(page, email, password) {
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Войти', exact: true }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.waitFor({ state: 'visible', timeout: 8000 });
  await dlg.locator('#auth-email').fill(email);
  await dlg.locator('#auth-password').fill(password);
  await dlg.getByRole('button', { name: 'Войти', exact: true }).click();
  await page.waitForURL(/\/cabinet|\/workshop|\/admin/, { timeout: 20000 });
}

async function main() {
  const browser = await chromium.launch();
  const fill = (await pgQuery(`select id, name from public.cake_components where slug = 'fill-01-molochnaya-devochka'`))[0];
  const shape = (await pgQuery(`select id, name from public.cake_components where slug = 'shape-heart'`))[0];
  // Восстановление после прерванных прогонов: этот сценарий единственный добавляет
  // связь «Молочная девочка → Клубничные облака» — убираем её, если прошлый прогон упал.
  await pgQuery(`delete from public.cake_component_recipes m using public.cake_components c, public.recipes r
      where m.component_id = c.id and m.recipe_id = r.id
        and c.slug = 'fill-01-molochnaya-devochka' and r.title like '%Клубничные облака%'`);
  const baseLinks = (await pgQuery(`select count(*)::int as n from public.cake_component_recipes where component_id = $1`, [fill.id]))[0].n;

  // ---------- 1. Серверная авторизация ----------
  console.log('--- 1. Серверная авторизация (аноним, кондитер, админ) ---');
  const anonCtx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const anon = await anonCtx.newPage();
  await anon.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  const anonRes = await api(anon, 'GET', `/api/admin/cake-components/${fill.id}/recipes`);
  check(anonRes.status === 401, `аноним не читает связи (${anonRes.status})`);
  const anonBind = await api(anon, 'POST', `/api/admin/cake-components/${fill.id}/recipes`, { recipe_id: '00000000-0000-4000-8000-000000000000' });
  check(anonBind.status === 401 || anonBind.status === 403, `аноним не привязывает карту (${anonBind.status}: auth или CSRF-слой)`);

  const studioCtx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const studio = await studioCtx.newPage();
  await login(studio, 'studio@conditera.ru', 'Demo1234!');
  const studioRead = await api(studio, 'GET', `/api/admin/cake-components/${fill.id}/recipes`);
  check(studioRead.status === 403, `кондитер без права builder.manage не читает связи (${studioRead.status})`);
  const studioBind = await api(studio, 'POST', `/api/admin/cake-components/${fill.id}/recipes`, { recipe_id: '00000000-0000-4000-8000-000000000000' });
  check(studioBind.status === 403, `кондитер не привязывает карту (${studioBind.status})`);
  const studioList = await api(studio, 'GET', '/api/admin/cake-components');
  check(studioList.status === 403, `кондитер не видит словарь админки (${studioList.status})`);

  const adminCtx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const admin = await adminCtx.newPage();
  await login(admin, 'admin@conditera.ru', 'Demo1234!');
  const adminRead = await api(admin, 'GET', `/api/admin/cake-components/${fill.id}/recipes`);
  check(adminRead.status === 200 && adminRead.json?.data?.linkable === true, 'админ читает связи начинки');
  check(adminRead.json?.data?.links?.length === baseLinks, `базовые связи на месте (${baseLinks})`);

  // Тариф начинки задаётся админ-API детерминированно (тот же паттерн, что в e2e-builder-direct):
  // на свежем сиде у «Молочная девочка» тарифа нет и прямой заказ честно недоступен —
  // состояние «доступен» проверяем при полном наборе (карта + тариф). Тариф сохраняется в
  // библиотеке как административные данные (SQL-восстановление запрещено политикой изоляции).
  const setTariff = await api(admin, 'PATCH', `/api/admin/cake-components/${fill.id}`, { price_minor: 6500 });
  check(setTariff.status === 200, `тариф начинки задан админ-API (${setTariff.status})`);

  // ---------- 2. UI: список словаря, покрытие, панель карт ----------
  console.log('--- 2. UI словаря: колонки покрытия и панель карт ---');
  await admin.goto(`${BASE}/admin`, { waitUntil: 'networkidle' });
  await admin.getByRole('tab', { name: 'Словарь конструктора' }).click();
  await admin.getByRole('table', { name: 'Словарь конструктора' }).waitFor({ state: 'visible', timeout: 10000 });
  check((await admin.getByRole('table', { name: 'Словарь конструктора' }).count()) === 1, 'таблица словаря открыта');
  check((await admin.getByText('Без карты (согласование)', { exact: true }).count()) === 1, 'фильтр «без карты» на месте');
  check((await admin.getByText('Без тарифа', { exact: true }).count()) === 1, 'фильтр «без тарифа» на месте');
  // Колонка «Прямой заказ»: у начинки с картой и тарифом — «доступен»
  const fillRow = admin.getByRole('row', { name: new RegExp(fill.name) }).first();
  check((await fillRow.getByText('доступен', { exact: true }).count()) === 1, `у «${fill.name}» статус прямого заказа: доступен`);
  // Фильтр «без тарифа» показывает позиции без тарифа (манго без карты — пример согласования)
  await admin.getByRole('button', { name: 'Без карты (согласование)', exact: true }).click();
  await admin.waitForTimeout(300);
  const mangoRow = admin.getByRole('row', { name: /Манго/ }).first();
  check((await mangoRow.getByText('нет карты — согласование', { exact: true }).count()) === 1, 'начинка без карты помечена «согласование»');
  await admin.getByRole('button', { name: 'Все позиции', exact: true }).click();

  // Панель управления картами начинки
  await admin.getByRole('button', { name: `Карты позиции ${fill.name}` }).click();
  await admin.getByText('Связанные карты', { exact: true }).waitFor({ state: 'visible', timeout: 10000 });
  ok('панель «Производственные карты» открылась');
  check((await admin.getByText(`«${fill.name}» — производственная карта`).count()) >= 1, 'связанная карта видна в панели');

  // Поиск и привязка карты через UI (добавляем связь Клубничные облака)
  await admin.getByLabel('Поиск производственной карты').fill('Клубничные');
  await admin.waitForTimeout(600);
  const bindBtn = admin.getByRole('button', { name: /Привязать/ }).first();
  await bindBtn.waitFor({ state: 'visible', timeout: 8000 });
  const candidateTitle = await admin.getByRole('button', { name: /Привязать/ }).first().locator('xpath=ancestor::div[1]').getByText(/производственная карта/).first().textContent();
  await bindBtn.click();
  await admin.waitForTimeout(800);
  const linksAfterBind = (await pgQuery(`select count(*)::int as n from public.cake_component_recipes where component_id = $1`, [fill.id]))[0].n;
  check(linksAfterBind === baseLinks + 1, `привязка через UI записана в PostgreSQL (${baseLinks} → ${linksAfterBind})`);
  ok(`привязана карта: ${candidateTitle ?? '—'}`);
  // Повторное чтение в UI: список связей обновился
  check((await admin.getByText(/производственная карта/).count()) >= 2, 'повторное чтение UI: обе карты в списке');

  // Дубль связи: API отклоняет
  const linkedSecond = (await pgQuery(`select m.recipe_id from public.cake_component_recipes m
      join public.cake_components c on c.id = m.component_id
      where c.slug = 'fill-01-molochnaya-devochka' order by m.created_at desc limit 1`))[0];
  const dupBind = await api(admin, 'POST', `/api/admin/cake-components/${fill.id}/recipes`, { recipe_id: linkedSecond.recipe_id });
  check(dupBind.status === 400 && dupBind.json?.error?.code === 'LINK_DUPLICATE', 'дублирующая связь отклонена (LINK_DUPLICATE)');

  // Несуществующая карта
  const ghostBind = await api(admin, 'POST', `/api/admin/cake-components/${fill.id}/recipes`, { recipe_id: '00000000-0000-4000-8000-000000000000' });
  check(ghostBind.status === 404 && ghostBind.json?.error?.code === 'LINK_RECIPE_NOT_FOUND', 'несуществующая карта не привязывается (LINK_RECIPE_NOT_FOUND)');

  // Тип компонента: у формы нет кнопки карт (честный UI) и API отклоняет привязку
  const shapeRow = admin.getByRole('row', { name: new RegExp(shape.name) }).first();
  check((await shapeRow.getByRole('button', { name: `Карты позиции ${shape.name}` }).count()) === 0, 'у не-начинки нет кнопки управления картами (тип не поддерживает связь)');
  const shapeBind = await api(admin, 'POST', `/api/admin/cake-components/${shape.id}/recipes`, { recipe_id: linkedSecond.recipe_id });
  check(shapeBind.status === 400 && shapeBind.json?.error?.code === 'LINK_KIND_UNSUPPORTED', 'связь не-начинки отклонена (LINK_KIND_UNSUPPORTED)');

  // Отвязка добавленной связи через UI (точечно по названию карты) — библиотека в исходном состоянии
  const unbindBtn = admin.getByRole('button', { name: /Отвязать .*Клубничные/ }).first();
  await unbindBtn.click();
  await admin.waitForTimeout(800);
  const linksAfterUnbind = (await pgQuery(`select count(*)::int as n from public.cake_component_recipes where component_id = $1`, [fill.id]))[0].n;
  check(linksAfterUnbind === baseLinks, `отвязка через UI удалила только добавленную связь (${linksAfterUnbind})`);
  // Аудит: действия зафиксированы
  const auditN = (await pgQuery(`select count(*)::int as n from public.audit_log where action in ('builder.link_create','builder.link_delete') and created_at > now() - interval '5 minutes'`))[0].n;
  check(auditN >= 2, `действия связей в аудите (${auditN} записей)`);

  // Покрытие: GET списка отдаёт флаги карты/тарифа (сверка с фактическим состоянием БД)
  const listCheck = await api(admin, 'GET', '/api/admin/cake-components');
  const compRow = listCheck.json?.data?.components?.find((c) => c.id === fill.id);
  const mango = listCheck.json?.data?.components?.find((c) => c.slug === 'fill-mango-passion');
  const mangoDb = (await pgQuery(`select price_minor from public.cake_components where slug = 'fill-mango-passion'`))[0];
  check(compRow?.has_tariff === true && (compRow?.linked_ready_cards ?? 0) === baseLinks, 'покрытие в API: тариф + готовые карты начинки');
  check(mango?.has_tariff === (Number(mangoDb.price_minor) > 0), 'покрытие манго соответствует фактическому тарифу в БД');
  // Начинка без тарифа (карта есть) — флаги API соответствуют БД; пометка согласования в UI
  const noTariff = listCheck.json?.data?.components?.find((c) => c.kind === 'filling' && c.has_tariff === false);
  check(!!noTariff && noTariff.linked_ready_cards === (await pgQuery(
    `select count(*)::int as n from public.cake_component_recipes m join public.recipes r on r.id = m.recipe_id
     where m.component_id = $1 and r.moderation_state = 'approved' and r.is_public = true`, [noTariff.id]))[0].n,
    `начинка без тарифа имеет согласованную статистику карт: ${noTariff?.name ?? '—'}`);
  check((await admin.getByRole('row', { name: new RegExp(noTariff.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }).first().getByText('нет тарифа — согласование', { exact: true }).count()) === 1, 'начинка без тарифа помечена «нет тарифа — согласование»');
  await admin.screenshot({ path: `${OUT}/admin-dictionary.png`, fullPage: false });

  // ---------- 3. Мобильная вёрстка словаря ----------
  const mCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const mAdmin = await mCtx.newPage();
  await login(mAdmin, 'admin@conditera.ru', 'Demo1234!');
  await mAdmin.goto(`${BASE}/admin`, { waitUntil: 'networkidle' });
  await mAdmin.getByRole('tab', { name: 'Словарь конструктора' }).click();
  await mAdmin.getByRole('table', { name: 'Словарь конструктора' }).waitFor({ state: 'visible', timeout: 10000 });
  await mAdmin.getByRole('button', { name: `Карты позиции ${fill.name}` }).click();
  await mAdmin.getByText('Связанные карты', { exact: true }).waitFor({ state: 'visible', timeout: 8000 });
  await mAdmin.screenshot({ path: `${OUT}/admin-dictionary-mobile.png`, fullPage: false });
  ok('мобильный вид словаря и панели карт отрисован');
  await mCtx.close();

  // ---------- 4. Кондитер: ведение выход партии карты ----------
  console.log('--- 3. Кондитер: выход партии производственной карты ---');
  const cardRecipe = (await pgQuery(`select r.id, r.title, r.output_g from public.cake_component_recipes m
      join public.recipes r on r.id = m.recipe_id where m.component_id = $1 limit 1`, [fill.id]))[0];
  const studioOut = await api(studio, 'POST', `/api/recipes/${cardRecipe.id}/ingredients`, { output_g: 1200 });
  check(studioOut.status === 200, `кондитер подтверждает выход партии карты (1200 г)`);
  const outDb = (await pgQuery(`select output_g from public.recipes where id = $1`, [cardRecipe.id]))[0].output_g;
  check(Number(outDb) === 1200, `выход партии записан в PostgreSQL (${outDb})`);
  // ЧУЖОЙ кондитер (не автор карты, не админ) не может менять выход партии
  const annaCtx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const annaPage = await annaCtx.newPage();
  await login(annaPage, 'anna@conditera.ru', 'Demo1234!');
  const foreignOut = await api(annaPage, 'POST', `/api/recipes/${cardRecipe.id}/ingredients`, { output_g: 999 });
  check(foreignOut.status === 403, `чужой кондитер не меняет карту (${foreignOut.status})`);
  const outStill = (await pgQuery(`select output_g from public.recipes where id = $1`, [cardRecipe.id]))[0].output_g;
  check(Number(outStill) === 1200, `выход партии не изменён чужим кондитером (${outStill})`);
  await annaCtx.close();
  // Прямой заказ теперь использует подтверждённый выход (фактор считается честно)
  const evaCtx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const eva = await evaCtx.newPage();
  await login(eva, 'client2@conditera.ru', 'Demo1234!');
  const directQuote = await api(eva, 'POST', '/api/builder/quote', { weight_hint: '3 кг', filling_id: fill.id });
  check(directQuote.json?.data?.mode === 'direct', 'котировка с подтверждённым выходом остаётся прямой');
  // Некорректное значение отклоняется
  const badOut = await api(studio, 'POST', `/api/recipes/${cardRecipe.id}/ingredients`, { output_g: 5 });
  check(badOut.status === 400, 'выход партии вне диапазона (5 г) отклонён');
  // Очистка: вернуть null (исходное состояние библиотеки)
  const clearOut = await api(studio, 'POST', `/api/recipes/${cardRecipe.id}/ingredients`, { output_g: null });
  check(clearOut.status === 200, 'выход партии очищен (исходное состояние)');
  const outAfter = (await pgQuery(`select output_g from public.recipes where id = $1`, [cardRecipe.id]))[0].output_g;
  check(outAfter == null, `библиотека возвращена в исходное состояние (output_g=${outAfter})`);

  // UI мастерской: вкладка «Мои производственные карты»
  await studio.goto(`${BASE}/workshop`, { waitUntil: 'networkidle' });
  await studio.getByRole('tab', { name: 'Мои производственные карты' }).click();
  await studio.getByText('Выход партии — фактическая масса готового изделия по карте', { exact: false }).waitFor({ state: 'visible', timeout: 8000 });
  // Список под нагрузкой полного прогона может догружаться: ждём строку карты, при пустом
  // списке даём рефетчу и перепроверяем (транзиентные состояния не маскируются — падение
  // после второй попытки фиксируется как ошибка).
  await studio.getByText(/производственная карта/).first().waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
  let noOutputRows = await studio.getByText('выход партии не задан — базовая инструкция, требует ручного уточнения объёма').count();
  if (noOutputRows === 0) {
    await studio.waitForTimeout(2000);
    noOutputRows = await studio.getByText('выход партии не задан — базовая инструкция, требует ручного уточнения объёма').count();
  }
  check(noOutputRows >= 1, 'базовая инструкция честно помечена в UI');
  await studio.screenshot({ path: `${OUT}/workshop-cards.png`, fullPage: false });

  await browser.close();
  console.log(failures === 0 ? '\n[e2e-admin-links] всё ок' : `\n[e2e-admin-links] ЕСТЬ ОШИБКИ: ${failures}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
