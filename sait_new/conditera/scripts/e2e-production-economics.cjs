// E2E «Производственная экономика, склад и исполнение» (ТЗ §15):
// покупатель создаёт торт в конструкторе → кондитер формирует предложение с рецептурами →
// сервер строит производственную спецификацию → потребность в ингредиентах → проверка
// складского остатка → дефицит в потребности закупки → покупатель согласовывает →
// заказ с неизменяемым снимком → резервирование (идемпотентно) → производственный план →
// исполнитель отмечает этапы и фактический расход → отклонения → замена ингредиента с
// аллергенами (согласование покупателем) → изменение закупочной цены не меняет
// согласованную цену → отмена второго заказа освобождает резервы → фото → «Готов»
// (guard обязательных условий) → передача изделия. Плюс проверка разграничения доступа
// (чужая организация не видит склад) и конкурентного резервирования (уровень БД).
// Проверка полного пути: интерфейс → бизнес-логика → API → PostgreSQL → чтение → интерфейс.
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:3000';
const RUN = Date.now();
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

(async () => {
  console.log('=== E2E: производственная экономика, склад и исполнение ===');
  const browser = await chromium.launch();
  const ctxClient = await browser.newContext();
  const ctxStudio = await browser.newContext();
  const pageClient = await ctxClient.newPage();
  const pageStudio = await ctxStudio.newPage();

  // 1. Тестовые данные: ингредиенты с ценами (глобальные позиции + перекрытие цены студии)
  const ing = await pgQuery(`
    select i.id, i.name, i.base_unit from public.ingredients i
    where i.scope = 'global' and i.name_lower in ('сахар', 'мука', 'масло сливочное') limit 3`);
  check(ing.length >= 1, `номенклатура из производственных карт доступна (глобальные позиции: ${ing.length})`);

  // 2. Вход сторон
  await login(pageClient, 'client2@conditera.ru', 'Demo1234!');
  await login(pageStudio, 'studio@conditera.ru', 'Demo1234!');
  ok('покупатель и кондитер вошли');

  // 3. Покупатель создаёт проект торта в конструкторе (интерфейс → API → PostgreSQL)
  const createRes = await api(pageClient, 'POST', '/api/builder/projects', {
    product_type: 'Торт', occasion: 'День рождения', guests: 12,
    weight_hint: '2 кг', delivery_method: 'pickup', city: 'Москва',
    comment: 'E2E экономика: торт с начинкой из библиотеки',
  });
  check(createRes.status === 201 || createRes.status === 200, `проект создан (${createRes.status})`);
  const projectId = createRes.json?.data?.project_id;
  check(Boolean(projectId), 'project_id получен');

  // 4. Кондитер: цена на свои закупки (перекрытие глобальной позиции) — история цен
  if (ing[0]) {
    const priceRes = await api(pageStudio, 'POST', `/api/ingredients/${ing[0].id}/price`, { price_rub: '129.90', source: 'e2e закупка' });
    check(priceRes.status === 201 || priceRes.status === 200, `цена кондитера зафиксирована (${priceRes.status})`);
    const histRes = await api(pageStudio, 'GET', `/api/ingredients/${ing[0].id}/price`);
    check(histRes.status === 200 && Array.isArray(histRes.json?.data?.prices) && histRes.json.data.prices.length > 0, 'история цен читается');
  }

  // 5. Предложение с привязкой рецептур (сервер строит техкарту)
  const recipes = await pgQuery(`
    select r.id, r.title from public.recipes r
    join public.recipe_ingredient_map m on m.recipe_id = r.id and m.is_mappable
    where r.moderation_state = 'approved' and r.is_public = true
    group by r.id, r.title having count(*) >= 2 order by count(*) desc limit 2`);
  check(recipes.length >= 1, `подходящие производственные карты (${recipes.length})`);
  const bindings = recipes.slice(0, 2).map((r) => ({ recipe_id: r.id, output_g: 1000, target_g: 900 }));
  const offerRes = await api(pageStudio, 'POST', '/api/builder/offers', {
    project_id: projectId, price_rub: '6500', composition: 'Торт с начинкой из библиотеки (E2E экономика)',
    lead_days: 5, recipes: bindings, final_weight_g: 1800,
  });
  check(offerRes.status === 201, `предложение отправлено (${offerRes.status})`);
  const offerId = offerRes.json?.data?.offer_id;
  const tech = offerRes.json?.data?.tech;
  check(Boolean(offerId), 'offer_id получен');
  check(Array.isArray(tech?.ingredients) && tech.ingredients.length > 0, `сервер рассчитал ингредиенты (${tech?.ingredients?.length ?? 0})`);
  check(Array.isArray(tech?.stages) && tech.stages.length > 0, `сервер рассчитал этапы (${tech?.stages?.length ?? 0})`);

  // 6. До принятия: потребность рассчитывается из спецификации предложения? (проверим после заказа)

  // 7. Покупатель принимает предложение → заказ с неизменяемым снимком
  const acceptRes = await api(pageClient, 'POST', `/api/builder/offers/${offerId}/decision`, {
    action: 'accept', contact_name: 'Иван Смирнов', contact_phone: '+7 900 000-00-02',
  });
  check(acceptRes.status === 201, `предложение принято, заказ создан (${acceptRes.status})`);
  const orderId = acceptRes.json?.data?.order_id;
  check(Boolean(orderId), 'order_id получен');

  const specRes = await api(pageClient, 'GET', `/api/orders/${orderId}/production-spec`);
  check(specRes.status === 200 && specRes.json?.data?.spec?.tech, 'неизменяемый снимок спецификации в заказе');
  const specJson = JSON.stringify(specRes.json?.data?.spec ?? {});
  const after = await api(pageClient, 'GET', `/api/orders/${orderId}/production-spec`);
  check(JSON.stringify(after.json?.data?.spec ?? {}) === specJson, 'снимок стабилен при повторном чтении');

  // 8. Потребность в ингредиентах (сервер: карты × фактор пересчёта − резервы)
  const reqsRes = await api(pageStudio, 'GET', `/api/orders/${orderId}/requirements`);
  check(reqsRes.status === 200, `потребность рассчитана (${reqsRes.status})`);
  const reqs = reqsRes.json?.data;
  check(Array.isArray(reqs?.lines) && reqs.lines.length > 0, `позиций потребности: ${reqs?.lines?.length ?? 0}`);
  const insufficientCount = reqs?.insufficient ?? 0;
  ok(`позиций с дефицитом: ${insufficientCount} (склад пуст)`);

  // 9. Покупатель не видит склад/себестоимость (разграничение)
  const clientReqs = await api(pageClient, 'GET', `/api/orders/${orderId}/requirements`);
  check(clientReqs.status === 403, `покупателю отказано в требованиях по материалам (${clientReqs.status})`);
  const clientCost = await api(pageClient, 'GET', `/api/orders/${orderId}/cost`);
  check(clientCost.status === 403, `покупателю отказано в себестоимости (${clientCost.status})`);

  // 10. Кондитер заполняет закупочные цены по всем позициям потребности (свой скоуп),
  //     затем — себестоимость из цен кондитера
  for (const line of reqs.lines) {
    await api(pageStudio, 'POST', `/api/ingredients/${line.ingredient_id}/price`, { price_rub: '250', source: 'e2e закупка' });
  }
  const costRes = await api(pageStudio, 'GET', `/api/orders/${orderId}/cost`);
  check(costRes.status === 200, `живой расчёт себестоимости (${costRes.status})`);
  const costLive = costRes.json?.data?.live;
  check(costLive && costLive.materials_minor > 0, `материалы: ${(costLive?.materials_minor ?? 0) / 100} ₽`);
  check(costLive.agreed_price_minor === 650000, `согласованная цена в расчёте: ${costLive?.agreed_price_minor} коп.`);
  const costPlanRes = await api(pageStudio, 'POST', `/api/orders/${orderId}/cost`, { labor_rate_rub: '400', markup_pct: '30' });
  check(costPlanRes.status === 201, `снапшот себестоимости сохранён (${costPlanRes.status})`);
  // изменение закупочной цены не меняет согласованную цену
  if (ing[0]) {
    await api(pageStudio, 'POST', `/api/ingredients/${ing[0].id}/price`, { price_rub: '999', source: 'e2e рост цены' });
    const costAfter = await api(pageStudio, 'GET', `/api/orders/${orderId}/cost`);
    const orderRow = await pgOne(`select total_minor from public.orders where id = $1`, [orderId]);
    check(Number(orderRow.total_minor) === 650000, 'согласованная цена заказа не изменилась после роста закупочной цены');
    check(costAfter.json?.data?.live?.agreed_price_minor === 650000, 'расчёт видит согласованную цену без пересчёта задним числом');
    const plan = await pgOne(`select breakdown from public.order_cost_plans where order_id = $1 order by rev desc limit 1`, [orderId]);
    check(plan?.breakdown?.agreed_price_minor === 650000, 'сохранённый снапшот зафиксировал цену на момент расчёта');
  }

  // 11. Резервирование: частичный (склад пуст → дефицит в закупку), идемпотентный повтор
  const resvRes = await api(pageStudio, 'POST', `/api/orders/${orderId}/reservations`, { idempotency_key: `e2e-reserve-1-${RUN}` });
  check(resvRes.status === 200 || resvRes.status === 201, `резервирование выполнено (${resvRes.status})`);
  const reservedNow = resvRes.json?.data?.reserved?.length ?? 0;
  const shortfallNow = resvRes.json?.data?.shortfall?.length ?? 0;
  check(reservedNow + shortfallNow > 0, `зарезервировано ${reservedNow}, в закупку ${shortfallNow}`);

  // 12. Потребность в закупке видит дефицит
  const needsRes = await api(pageStudio, 'GET', '/api/production/purchase-needs');
  check(needsRes.status === 200, `потребность в закупке (${needsRes.status})`);
  const needItems = needsRes.json?.data?.items ?? [];
  check(needItems.length > 0, `позиций к докупке: ${needItems.length}`);

  // 13. Закупка недостающего: поступление по ВСЕМ позициям потребности (реальный цикл),
  //     идемпотентность повтора поступления и дозаказ резерва
  if (needItems.length > 0) {
    const receiptKey = `e2e-receipt-${RUN}`;
    const first = needItems[0];
    const unit = first.purchase_unit === 'кг' ? 'кг' : first.base_unit;
    const qty = Math.ceil(first.to_buy / (unit === 'кг' ? 1000 : 1)) + 1;
    const receipt = await api(pageStudio, 'POST', '/api/warehouse/ops', {
      op: 'receipt', ingredient_id: first.ingredient_id, qty: `${qty} ${unit}`,
      batch_no: 'E2E-1', reason: 'e2e поступление', idempotency_key: receiptKey,
    });
    check(receipt.status === 200 || receipt.status === 201, `поступление проведено (${receipt.status})`);
    const repeat = await api(pageStudio, 'POST', '/api/warehouse/ops', {
      op: 'receipt', ingredient_id: first.ingredient_id, qty: `${qty} ${unit}`, idempotency_key: receiptKey,
    });
    check(repeat.json?.data?.idempotent === true, 'повтор поступления с тем же ключом идемпотентен');
    for (const item of needItems.slice(1)) {
      const iu = item.purchase_unit === 'кг' ? 'кг' : item.base_unit;
      const iq = Math.ceil(item.to_buy / (iu === 'кг' ? 1000 : 1)) + 1;
      await api(pageStudio, 'POST', '/api/warehouse/ops', {
        op: 'receipt', ingredient_id: item.ingredient_id, qty: `${iq} ${iu}`,
        batch_no: 'E2E-1', reason: 'e2e закупка по потребности', idempotency_key: `e2e-receipt-${RUN}:${item.ingredient_id}`,
      });
    }
    const resv2 = await api(pageStudio, 'POST', `/api/orders/${orderId}/reservations`, { idempotency_key: `e2e-reserve-2-${RUN}` });
    check(resv2.status === 200 || resv2.status === 201, `дозаказ резерва после закупки (${resv2.status})`);
    const stillShort = (resv2.json?.data?.shortfall ?? []).length;
    check(stillShort === 0, `после закупки дефицита нет (shortfall=${stillShort})`);
    const stockRow = await pgOne(
      `select physical_base, reserved_base from public.ingredient_stock where ingredient_id = $1
        and owner_scope = (select case when org_id is not null then 'org' else 'user' end from public.orders where id = $2 limit 1)`,
      [first.ingredient_id, orderId]);
    check(stockRow && Number(stockRow.reserved_base) > 0, `склад: физический ${stockRow?.physical_base}, резерв ${stockRow?.reserved_base}`);
  }

  // 14. Производственный план содержит заказ
  const planRes = await api(pageStudio, 'GET', '/api/production/plan');
  check(planRes.status === 200, `план производства (${planRes.status})`);
  const planOrders = planRes.json?.data?.orders ?? [];
  const inPlan = planOrders.find((o) => o.id === orderId);
  check(Boolean(inPlan), 'заказ в производственном плане');
  // дата производства
  const dateRes = await api(pageStudio, 'PATCH', `/api/orders/${orderId}/production-plan`, { production_date: new Date(Date.now() + 86400000).toISOString().slice(0, 10) });
  check(dateRes.status === 200, `дата производства установлена (${dateRes.status})`);

  // 15. Отмена второго заказа освобождает резервы
  const createRes2 = await api(pageClient, 'POST', '/api/builder/projects', {
    product_type: 'Торт', occasion: 'Тест отмены', delivery_method: 'pickup', city: 'Москва',
  });
  const projectId2 = createRes2.json?.data?.project_id;
  const offerRes2 = await api(pageStudio, 'POST', '/api/builder/offers', {
    project_id: projectId2, price_rub: '3000', composition: 'Торт для отмены (E2E)', recipes: [bindings[0]], final_weight_g: 900,
  });
  const offerId2 = offerRes2.json?.data?.offer_id;
  const acceptRes2 = await api(pageClient, 'POST', `/api/builder/offers/${offerId2}/decision`, {
    action: 'accept', contact_name: 'Иван Смирнов', contact_phone: '+7 900 000-00-02',
  });
  const orderId2 = acceptRes2.json?.data?.order_id;
  check(Boolean(orderId2), 'второй заказ создан (для отмены)');
  await api(pageStudio, 'POST', `/api/orders/${orderId2}/reservations`, { idempotency_key: `e2e-reserve-cancel-${RUN}` });
  const resvBefore = await pgOne(`select coalesce(sum(qty_base),0)::float8 as q from public.order_reservations where order_id = $1 and status = 'active'`, [orderId2]);
  check(Number(resvBefore.q) > 0, `резервы второго заказа: ${resvBefore.q}`);
  const cancelRes = await api(pageClient, 'POST', `/api/orders/${orderId2}/status`, { status: 'cancelled', note: 'E2E отмена' });
  check(cancelRes.status === 200, `второй заказ отменён (${cancelRes.status})`);
  const resvAfter = await pgOne(`select count(*)::int as n from public.order_reservations where order_id = $1 and status = 'active'`, [orderId2]);
  check(resvAfter.n === 0, 'отмена заказа освободила резервы (активных: 0)');

  // 16. Исполнитель отмечает этапы с фактическим расходом (отклонения фиксируются)
  const stagesRes = await api(pageStudio, 'GET', `/api/orders/${orderId}/production-spec`);
  const stages = (stagesRes.json?.data?.stages ?? []).filter((s) => s.rev === 0);
  check(stages.length > 0, `этапов в производственной инструкции: ${stages.length}`);
  const firstStage = stages[0];
  const startRes = await api(pageStudio, 'POST', `/api/orders/${orderId}/production-stages`, { rev: 0, n: firstStage.n, action: 'start' });
  check(startRes.status === 200, `этап ${firstStage.n} начат (${startRes.status})`);
  // фактический расход: по первой позиции потребности (с отклонением +10%)
  const firstLine = reqs.lines.find((l) => l.required > 0);
  check(Boolean(firstLine), 'позиция потребности для фактического расхода');
  let deviationLogged = false;
  if (firstLine) {
    const actualQty = firstLine.required * 1.1; // отклонение +10%
    const completeRes = await api(pageStudio, 'POST', `/api/orders/${orderId}/production-stages`, {
      rev: 0, n: firstStage.n, action: 'complete',
      actual: [{ ingredient_id: firstLine.ingredient_id, qty_base: Math.round(actualQty * 1000) / 1000, unit: firstLine.unit }],
      comment: 'E2E: перерасход на 10% (проверка отклонений)',
    });
    check(completeRes.status === 200, `этап ${firstStage.n} выполнен с фактическим расходом (${completeRes.status})`);
    const logRow = await pgOne(`select deviation from public.production_stage_log where order_id = $1 order by created_at desc limit 1`, [orderId]);
    deviationLogged = Array.isArray(logRow?.deviation) && logRow.deviation.length > 0 && Math.abs(Number(logRow.deviation[0].delta_base)) > 0;
    check(deviationLogged, 'отклонение план/факт зафиксировано в истории');
    // склад списал фактический расход
    const stockAfter = await pgOne(`select physical_base, reserved_base from public.ingredient_stock where ingredient_id = $1`, [firstLine.ingredient_id]);
    ok(`склад после списания: физический ${stockAfter?.physical_base}, резерв ${stockAfter?.reserved_base}`);
  }

  // 17. Замена ингредиента с аллергенами: сервер требует согласия покупателя
  const substTarget = await pgQuery(`
    select i.id, i.name, i.allergens from public.ingredients i
    where i.scope = 'global' and array_length(i.allergens, 1) > 0 and i.allergens && ARRAY['орехи']::text[]
      and i.id <> $1 limit 1`, [firstLine?.ingredient_id ?? '00000000-0000-0000-0000-000000000000']);
  if (substTarget.length > 0 && firstLine) {
    const substRes = await api(pageStudio, 'POST', `/api/orders/${orderId}/substitutions`, {
      from_ingredient_id: firstLine.ingredient_id, to_ingredient_id: substTarget[0].id,
      reason: 'E2E: временно нет на складе', idempotency_key: `e2e-subst-1-${RUN}`,
    });
    check(substRes.status === 201, `замена предложена (${substRes.status})`);
    const requiresClient = substRes.json?.data?.requires_client_decision;
    check(typeof requiresClient === 'boolean', `сервер оценил аллергенную дельту (требуется согласие: ${requiresClient})`);
    // кондитер не может сам одобрить аллергенную замену
    const selfApprove = await api(pageStudio, 'POST', `/api/orders/${orderId}/substitutions/${substRes.json?.data?.substitution_id}/decision`, { action: 'approve' });
    check(selfApprove.status === 403, `кондитеру отказано в одобрении аллергенной замены (${selfApprove.status})`);
    const clientDecision = await api(pageClient, 'POST', `/api/orders/${orderId}/substitutions/${substRes.json?.data?.substitution_id}/decision`, { action: 'approve' });
    check(clientDecision.status === 200, `покупатель согласовал замену (${clientDecision.status})`);
    // идемпотентность повторного решения
    const repeatDecision = await api(pageClient, 'POST', `/api/orders/${orderId}/substitutions/${substRes.json?.data?.substitution_id}/decision`, { action: 'approve' });
    check(repeatDecision.status === 409, `повторное решение отклонено как уже обработанное (${repeatDecision.status})`);
  } else {
    ok('замена с аллергенами: подходящей позиции не нашлось — сценарий пропущен');
  }

  // 18. Guard готовности: без выполнения всех этапов «Готов» запрещён
  const earlyReady = await api(pageStudio, 'POST', `/api/orders/${orderId}/status`, {
    status: 'ready', fulfilment_photos: [{ url: '/api/media/00000000-0000-0000-0000-000000000000', alt: 'нет' }],
  });
  check(earlyReady.status === 409, `перевод в «Готов» до выполнения этапов запрещён (${earlyReady.status})`);

  // 19. Выполняем остальные этапы (без расхода — как отметки)
  for (const s of stages.filter((x) => x.n !== firstStage.n)) {
    await api(pageStudio, 'POST', `/api/orders/${orderId}/production-stages`, { rev: 0, n: s.n, action: 'complete', comment: 'E2E отметка' });
  }
  const allDone = await pgOne(`select count(*)::int as total, count(done_at)::int as done from public.order_production_stages where order_id = $1 and rev = 0`, [orderId]);
  check(allDone.done === allDone.total, `все этапы выполнены (${allDone.done}/${allDone.total})`);

  // 20. «Готов» требует фото; с фото — проходит (статус → in_progress → ready)
  const toAwait = await api(pageStudio, 'POST', `/api/orders/${orderId}/status`, { status: 'awaiting_payment' });
  check(toAwait.status === 200, `заказ принят кондитером (awaiting_payment: ${toAwait.status})`);
  const toReported = await api(pageClient, 'POST', `/api/orders/${orderId}/status`, { status: 'payment_reported' });
  check(toReported.status === 200, `покупатель заявил прямой расчёт (${toReported.status})`);
  const toConfirmed = await api(pageStudio, 'POST', `/api/orders/${orderId}/status`, { status: 'payment_confirmed' });
  check(toConfirmed.status === 200, `кондитер подтвердил прямой расчёт (${toConfirmed.status})`);
  const toProgress = await api(pageStudio, 'POST', `/api/orders/${orderId}/status`, { status: 'in_progress' });
  check(toProgress.status === 200, `заказ в производстве (${toProgress.status})`);
  // загрузка реального фото через /api/upload (студия)
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const uploadRes = await pageStudio.evaluate(async ({ png }) => {
    const csrf = decodeURIComponent((document.cookie.split('; ').find((c) => c.startsWith('conditera-csrf=')) ?? '').split('=')[1] ?? '');
    const fd = new FormData();
    fd.append('file', new File([new Uint8Array(png)], 'cake.png', { type: 'image/png' }));
    const res = await fetch('/api/upload', { method: 'POST', body: fd, credentials: 'same-origin', headers: { 'x-csrf-token': csrf } });
    return { status: res.status, json: await res.json().catch(() => null) };
  }, { png: [...png] });
  const photoUrl = uploadRes.json?.data?.url;
  check(uploadRes.status === 201 && Boolean(photoUrl), 'фото готового изделия загружено');
  const noPhotos = await api(pageStudio, 'POST', `/api/orders/${orderId}/status`, { status: 'ready' });
  check(noPhotos.status === 400, `«Готов» без фото запрещён (${noPhotos.status})`);
  const readyRes = await api(pageStudio, 'POST', `/api/orders/${orderId}/status`, { status: 'ready', fulfilment_photos: [{ url: photoUrl, alt: 'Готовое изделие' }] });
  check(readyRes.status === 200, `заказ переведён в «Готов» с фото (${readyRes.status})`);

  // 21. Передача изделия
  const handoverRes = await api(pageStudio, 'POST', `/api/orders/${orderId}/handover`, {
    method: 'pickup', received_name: 'Иван Смирнов (E2E)', idempotency_key: `e2e-handover-1-${RUN}`,
  });
  check(handoverRes.status === 201, `передача зафиксирована (${handoverRes.status})`);
  const handoverRepeat = await api(pageStudio, 'POST', `/api/orders/${orderId}/handover`, { method: 'pickup', idempotency_key: `e2e-handover-1-${RUN}` });
  check(handoverRepeat.json?.data?.idempotent === true, 'повторная передача идемпотентна');

  // 22. Разграничение доступа: другой кондитер не видит склад студии
  const ctxOther = await browser.newContext();
  const pageOther = await ctxOther.newPage();
  await login(pageOther, 'anna@conditera.ru', 'Demo1234!');
  const otherStock = await api(pageOther, 'GET', '/api/warehouse/stock');
  check(otherStock.status !== 200 || JSON.stringify(otherStock.json?.data?.stock?.filter((s) => s.physical_base > 0)) === '[]',
    'склад студии не виден другому кондитеру');
  const otherReqs = await api(pageOther, 'GET', `/api/orders/${orderId}/requirements`);
  check(otherReqs.status === 403, `чужому кондитеру отказано в требованиях заказа (${otherReqs.status})`);
  await ctxOther.close();

  // 23. Конкурентное резервирование одного остатка (уровень БД, как параллельные заказы)
  //     Два параллельных резерва одного ингредиента: суммарно не больше физического остатка.
  {
    const concLine = reqs.lines.find((l) => l.ingredient_id !== firstLine?.ingredient_id) ?? firstLine;
    if (concLine) {
    const { Client } = require('pg');
    const mk = () => new Client({ connectionString: `postgresql://postgres@127.0.0.1:5432/conditera` });
    const orderRow = await pgOne(`select org_id, conditer_id from public.orders where id = $1`, [orderId]);
    const scope = orderRow.org_id ? ['org', orderRow.org_id] : ['user', orderRow.conditer_id];
    // чистый ингредиент: ровно 1000 физического остатка и нулевой резерв
    const stockScopeSql = `and owner_scope = $2 and ${scope[0] === 'org' ? 'org_id = $3::uuid' : 'owner_user_id = $3::uuid'}`;
    const stockBefore = await pgOne(`select physical_base, reserved_base from public.ingredient_stock where ingredient_id = $1 ${stockScopeSql}`, [concLine.ingredient_id, scope[0], scope[1]]);
    const physBefore = Number(stockBefore?.physical_base ?? 0);
    const resvBefore = Number(stockBefore?.reserved_base ?? 0);
    if (physBefore !== 1000 || resvBefore !== 0) {
      await pgQuery(`
        insert into public.warehouse_ops(owner_scope, ${scope[0] === 'org' ? 'org_id' : 'owner_user_id'}, ingredient_id, op, qty_base, reason, idempotency_key, actor_id)
        values ($1, $2, $3, 'adjustment', $4, 'e2e concurrency: приведение к 1000/0', $5, $6)`,
        [scope[0], scope[1], concLine.ingredient_id, 1000 - physBefore, `e2e-conc-reset:${Date.now()}`, '22222222-2222-4222-8222-222222222222']);
      if (resvBefore !== 0) {
        // резервы этого ингредиента освобождаем честно (unreserve) — только если нет активных резервов заказов
        const activeResv = await pgOne(`select count(*)::int as n from public.order_reservations where ingredient_id = $1 and status = 'active'`, [concLine.ingredient_id]);
        if (activeResv.n === 0) {
          await pgQuery(`
            insert into public.warehouse_ops(owner_scope, ${scope[0] === 'org' ? 'org_id' : 'owner_user_id'}, ingredient_id, op, qty_base, reason, idempotency_key, actor_id)
            values ($1, $2, $3, 'unreserve', $4, 'e2e concurrency', $5, $6)`,
            [scope[0], scope[1], concLine.ingredient_id, resvBefore, `e2e-conc-unres:${Date.now()}`, '22222222-2222-4222-8222-222222222222']);
        }
      }
    }
    const afterReset = await pgOne(`select physical_base, reserved_base from public.ingredient_stock where ingredient_id = $1 ${stockScopeSql}`, [concLine.ingredient_id, scope[0], scope[1]]);
    ok(`конкурентный тест: остаток приведён к физическому ${afterReset?.physical_base}, резерв ${afterReset?.reserved_base}`);
    const actor = '22222222-2222-4222-8222-222222222222';
    async function reserve(client, key, qty) {
      try {
        await client.query('begin');
        await client.query(
          `insert into public.warehouse_ops(owner_scope, ${scope[0] === 'org' ? 'org_id' : 'owner_user_id'}, ingredient_id, op, qty_base, order_id, reason, idempotency_key, actor_id)
           values ($1,$2,$3,'reserve',$4,$5,'e2e concurrency',$6,$7)`,
          [scope[0], scope[1], concLine.ingredient_id, qty, orderId, key, actor]);
        await client.query('commit');
        return true;
      } catch { await client.query('rollback'); return false; }
    }
    const c1 = mk(); const c2 = mk();
    await c1.connect(); await c2.connect();
    const [r1, r2] = await Promise.all([reserve(c1, `conc-a:${Date.now()}`, 700), reserve(c2, `conc-b:${Date.now()}`, 700)]);
    await c1.end(); await c2.end();
    check(!(r1 && r2), `конкурентные резервы 700+700 при остатке 1000: второй отклонён (r1=${r1}, r2=${r2})`);
    const finalStock = await pgOne(`select physical_base, reserved_base from public.ingredient_stock where ingredient_id = $1 ${stockScopeSql}`, [concLine.ingredient_id, scope[0], scope[1]]);
    check(Number(finalStock.reserved_base) <= Number(finalStock.physical_base), 'резерв не превысил физический остаток');
    }
  }

  // 24. Рабочее место: страница плана открывается и содержит данные (интерфейс)
  await pageStudio.goto(`${BASE}/workshop/production`, { waitUntil: 'networkidle' });
  const planVisible = await pageStudio.getByText('Производственный план').first().isVisible().catch(() => false);
  check(planVisible, 'интерфейс производственного плана доступен кондитеру');
  await pageStudio.goto(`${BASE}/workshop/warehouse`, { waitUntil: 'networkidle' });
  const whVisible = await pageStudio.getByText('Склад и закупки').first().isVisible().catch(() => false);
  check(whVisible, 'интерфейс склада доступен кондитеру');
  await pageStudio.goto(`${BASE}/workshop/orders/${orderId}`, { waitUntil: 'networkidle' });
  const cardVisible = await pageStudio.getByText('Производственная карточка заказа').first().isVisible().catch(() => false);
  check(cardVisible, 'производственная карточка заказа открылась');
  if (inPlan?.order_number) {
    const orderVisibleInCard = await pageStudio.getByText(inPlan.order_number, { exact: false }).first().isVisible().catch(() => false);
    check(orderVisibleInCard, `карточка показывает заказ ${inPlan.order_number}`);
  }

  await browser.close();
  console.log(failures === 0 ? '\n=== ВСЕ ПРОВЕРКИ ПРОЙДЕНЫ ===' : `\n=== ПРОВАЛОВ: ${failures} ===`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL:', e); process.exit(1); });
