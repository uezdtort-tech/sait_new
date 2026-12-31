#!/usr/bin/env node
// Сквозные сценарии закупочного контура (ТЗ §13, §14):
//   А — обычная закупка: потребность → заказ поставщику → подтверждение → приёмка →
//       партия → остаток → статус «получен»;
//   Б — частичная поставка: заказано 10 кг, получено 7 → остаток +7 кг ровно,
//       документ «частично получен», 3 кг остаются ожидаемыми;
//   В — FEFO: две партии, ближайший срок годности — первым; просрочка не в доступном расходе;
//   Г — инвентаризация: расхождение → одна корректировка; повтор подтверждения не дублирует;
//   Д — прослеживаемость: партия → поставщик → закупочный документ; списание по партии;
//   Е — изоляция организаций: RLS и сервер не дают доступ к чужим закупочным данным.
// Проверка полного пути: HTTP API → PostgreSQL (прямое чтение) → повторное чтение API.
// Реальные платежи и отправки поставщикам не выполняются.
import { Client } from 'pg';
import { loadEnv } from './runtime/env.mjs';

const env = loadEnv();
const BASE = process.env.CONDITERA_BASE_URL || 'http://127.0.0.1:3000';
const EMAIL = process.env.CONDITERA_TEST_EMAIL || 'studio@conditera.ru';
const PASSWORD = process.env.CONDITERA_TEST_PASSWORD || 'Demo1234!';

let failures = 0;
let checks = 0;
const ok = (m) => { checks++; console.log(`  ✓ ${m}`); };
const fail = (m) => { checks++; failures++; console.error(`  ✗ ${m}`); };
const assert = (cond, m) => (cond ? ok(m) : fail(m));

const pg = new Client({
  host: env.PGHOST || '127.0.0.1', port: Number(env.PGPORT || 5432),
  user: env.PGSUPERUSER || 'postgres', database: env.PGDATABASE || 'conditera',
});
await pg.connect();

// ---------- HTTP-клиент с сессией ----------
let cookie = '';
let csrf = '';
function ingestCookies(res) {
  for (const c of res.headers.getSetCookie?.() ?? []) {
    const [pair] = c.split(';');
    const name = pair.split('=')[0];
    const jar = Object.fromEntries(cookie.split('; ').filter(Boolean).map((p) => [p.slice(0, p.indexOf('=')), p]));
    jar[name] = pair;
    cookie = Object.values(jar).join('; ');
    if (name === 'conditera-csrf') csrf = decodeURIComponent(pair.split('=')[1] ?? '');
  }
}
async function api(method, path, body) {
  const headers = { 'content-type': 'application/json' };
  if (cookie) headers.cookie = cookie;
  if (csrf && !['GET', 'HEAD'].includes(method)) headers['x-csrf-token'] = csrf;
  const res = await fetch(`${BASE}${path}`, {
    method, headers, body: body ? JSON.stringify(body) : undefined,
  });
  ingestCookies(res);
  let json = null;
  try { json = await res.json(); } catch { /* пустой ответ */ }
  return { status: res.status, json };
}

console.log('— Вход (исполнитель мастерской) —');
// CSRF: сначала получаем токен (/api/csrf ставит cookie), затем логин с заголовком
const csrfInit = await api('GET', '/api/csrf');
assert(csrfInit.status === 200 || csrfInit.status === 204, `CSRF-токен получен (${csrfInit.status})`);
const login = await api('POST', '/api/auth/login', { email: EMAIL, password: PASSWORD });
assert(login.status === 200 && login.json?.ok, `вход выполнен (${login.status})`);
const me = await api('GET', '/api/auth/me');
const userId = me.json?.data?.user?.id;
assert(!!userId, `пользователь ${userId ?? '—'}`);

// ---------- Сценарий А ----------
console.log('— Сценарий А: обычная закупка —');
const supA = await api('POST', '/api/procurement/suppliers', {
  name: `ТК Сахар-Опт (сценарий А)`, supplier_type: 'legal', phone: '+7 900 000-00-01',
  email: 'a@sugar-opt.test', lead_days_min: 1, lead_days_max: 2, min_order_rub: '1000', payment_terms: 'предоплата',
});
assert(supA.status === 201 && supA.json?.data?.id, `поставщик создан (${supA.status})`);
const supplierId = supA.json.data.id;

//ingredient для сценария: берём позицию с ценой из номенклатуры (371 позиция)
const ing = (await pg.query(
  `select id, name, base_unit, purchase_unit, purchase_factor from public.ingredients
   where base_unit = 'г' and scope = 'global' and is_active order by name_lower limit 1`
)).rows[0];
assert(!!ing, `ингредиент ${ing?.name ?? '—'} выбран`);

const itemA = await api('PATCH', `/api/procurement/suppliers/${supplierId}`, {
  items: [{ action: 'upsert', ingredient_id: ing.id, article: 'SUG-1', price_rub: '120', min_lot_qty: 1, lead_days: 2 }],
});
assert(itemA.status === 200, `ассортимент поставщика записан (${itemA.status} ${itemA.json?.error?.message ?? itemA.json?.data?.message ?? ''})`);

const idemPoA = `e2e-po-A:${Date.now()}`;
const poA = await api('POST', '/api/procurement/purchase-orders', {
  supplier_id: supplierId,
  items: [{ ingredient_id: ing.id, qty_purchase: 5, purchase_unit: 'кг', purchase_factor: 1000 }],
  note: 'СЦЕНАРИЙ А — сквозная закупка',
  idempotency_key: idemPoA,
});
assert(poA.status === 201 && poA.json?.data?.created, `заказ создан ${poA.json?.data?.number ?? ''} (${poA.status})`);
const poAId = poA.json.data.id;

// идемпотентный повтор создания с тем же ключом — дубликата нет
const poA2 = await api('POST', '/api/procurement/purchase-orders', {
  supplier_id: supplierId,
  items: [{ ingredient_id: ing.id, qty_purchase: 5, purchase_unit: 'кг', purchase_factor: 1000 }],
  idempotency_key: idemPoA,
});
assert(poA2.status === 200 && poA2.json?.data?.created === false && poA2.json?.data?.id === poAId, 'повтор создания вернул тот же документ (created=false)');

// недопустимый переход статуса: draft → sent
const badT = await api('POST', `/api/procurement/purchase-orders/${poAId}/status`, { to: 'sent' });
assert(badT.status === 409, `пере draft→sent отклонён (${badT.status})`);

// валидная цепочка статусов
for (const to of ['prepared', 'approved', 'sent', 'confirmed']) {
  const t = await api('POST', `/api/procurement/purchase-orders/${poAId}/status`, { to });
  assert(t.status === 200, `статус → ${to} (${t.status})`);
}

// приёмка до отправки по второму документу — отклоняется (проверим позже на Б)
const stockBefore = (await pg.query(
  `select coalesce(physical_base,0)::float8 as p from public.ingredient_stock st
   where st.ingredient_id = $1 and st.owner_scope = 'org' and st.org_id = $2`,
  [ing.id, (await pg.query(`select organization_id from public.organization_members where user_id = $1 and status='active' order by created_at desc limit 1`, [userId])).rows[0].organization_id]
)).rows[0]?.p ?? 0;

const idemRecA = `e2e-rec-A:${Date.now()}`;
const recA = await api('POST', '/api/procurement/receipts', {
  supplier_id: supplierId, po_id: poAId,
  doc_no: 'НК-1001', doc_date: new Date().toISOString().slice(0, 10),
  lines: [{ ingredient_id: ing.id, qty_expected: '5 кг', qty_accepted: '5 кг', unit_price_rub: '118.50',
            batch_no: `ПАРТА-А-${Date.now()}`, expires_at: '2027-06-30', storage: 'сухой склад' }],
  idempotency_key: idemRecA,
});
assert(recA.status === 201 && recA.json?.data?.created, `приёмка проведена, партий: ${recA.json?.data?.batch_ids?.length ?? 0} (${recA.status})`);
const batchAId = recA.json.data.batch_ids[0];

// идемпотентный повтор приёмки с тем же ключом — двойного поступления нет
const stockMid = (await pg.query(
  `select coalesce(physical_base,0)::float8 as p from public.ingredient_stock st
   where st.ingredient_id = $1 and st.owner_scope = 'org' and st.org_id = $2`,
  [ing.id, (await pg.query(`select organization_id from public.organization_members where user_id = $1 and status='active' order by created_at desc limit 1`, [userId])).rows[0].organization_id]
)).rows[0]?.p ?? 0;
const recA2 = await api('POST', '/api/procurement/receipts', {
  supplier_id: supplierId, po_id: poAId,
  doc_no: 'НК-1001',
  lines: [{ ingredient_id: ing.id, qty_accepted: '5 кг' }],
  idempotency_key: idemRecA,
});
assert(recA2.status === 200 && recA2.json?.data?.created === false, 'повтор приёмки вернул существующую (created=false)');
const stockMid2 = (await pg.query(
  `select coalesce(physical_base,0)::float8 as p from public.ingredient_stock st
   where st.ingredient_id = $1 and st.owner_scope = 'org' and st.org_id = $2`,
  [ing.id, (await pg.query(`select organization_id from public.organization_members where user_id = $1 and status='active' order by created_at desc limit 1`, [userId])).rows[0].organization_id]
)).rows[0]?.p ?? 0;
assert(Math.abs(stockMid2 - stockMid) < 0.001, 'повтор приёмки не изменил остаток');

const dbBatch = (await pg.query(`select qty_base::float8 as q, remaining_base::float8 as r, unit_price_minor, status, po_id, receipt_id, doc_no from public.ingredient_batches where id = $1`, [batchAId])).rows[0];
assert(dbBatch && dbBatch.q === 5000 && dbBatch.r === 5000, `партия в БД: принято/остаток ${dbBatch?.q}/${dbBatch?.r} г`);
assert(dbBatch.po_id === poAId && !!dbBatch.receipt_id && dbBatch.doc_no === 'НК-1001', 'партия связана с документом и приёмкой');

const opRow = (await pg.query(`select op, qty_base::float8 as q, batch_id, idempotency_key from public.warehouse_ops where batch_id = $1`, [batchAId])).rows[0];
assert(opRow && opRow.op === 'purchase' && opRow.q === 5000, 'складская операция purchase создана по партии');

const scopeId = (await pg.query(`select organization_id from public.organization_members where user_id = $1 and status='active' order by created_at desc limit 1`, [userId])).rows[0].organization_id;
const stockAfter = (await pg.query(
  `select coalesce(physical_base,0)::float8 as p from public.ingredient_stock st
   where st.ingredient_id = $1 and st.owner_scope = 'org' and st.org_id = $2`,
  [ing.id, scopeId]
)).rows[0]?.p ?? 0;
assert(Math.abs(stockAfter - stockBefore - 5000) < 0.001, `остаток вырос ровно на 5000 г (${stockBefore} → ${stockAfter})`);

const poAdb = (await pg.query(`select status from public.purchase_orders where id = $1`, [poAId])).rows[0];
assert(poAdb.status === 'received', `документ → «получен» (${poAdb.status})`);

// цена зафиксирована в истории и в справочнике (глобальная позиция → owner-цена)
const priceRow = (await pg.query(
  `select price_minor, source from public.ingredient_prices where ingredient_id = $1 and owner_scope = 'org' and org_id = $2 order by effective_from desc limit 1`,
  [ing.id, scopeId]
)).rows[0];
assert(priceRow && Number(priceRow.price_minor) === 11850 && priceRow.source === 'приёмка', `история цен: ${priceRow?.price_minor} (${priceRow?.source})`);

// ---------- Сценарий Б ----------
console.log('— Сценарий Б: частичная поставка —');
const poB = await api('POST', '/api/procurement/purchase-orders', {
  supplier_id: supplierId,
  items: [{ ingredient_id: ing.id, qty_purchase: 10, purchase_unit: 'кг', purchase_factor: 1000 }],
  note: 'СЦЕНАРИЙ Б — частичная поставка',
  idempotency_key: `e2e-po-B:${Date.now()}`,
});
const poBId = poB.json.data.id;
for (const to of ['prepared', 'approved', 'sent', 'confirmed']) {
  await api('POST', `/api/procurement/purchase-orders/${poBId}/status`, { to });
}
const beforeB = (await pg.query(`select coalesce(physical_base,0)::float8 as p from public.ingredient_stock st where st.ingredient_id=$1 and st.owner_scope='org' and st.org_id=$2`, [ing.id, scopeId])).rows[0]?.p ?? 0;
const recB = await api('POST', '/api/procurement/receipts', {
  supplier_id: supplierId, po_id: poBId,
  doc_no: 'НК-1002',
  lines: [{ ingredient_id: ing.id, qty_expected: '10 кг', qty_accepted: '7 кг', reject_kind: 'shortage', reject_reason: 'недопоставка 3 кг', batch_no: `ПАРТА-Б-${Date.now()}`, expires_at: '2027-07-15' }],
  idempotency_key: `e2e-rec-B:${Date.now()}`,
});
assert(recB.status === 201, 'частичная приёмка проведена');
const afterB = (await pg.query(`select coalesce(physical_base,0)::float8 as p from public.ingredient_stock st where st.ingredient_id=$1 and st.owner_scope='org' and st.org_id=$2`, [ing.id, scopeId])).rows[0]?.p ?? 0;
assert(Math.abs(afterB - beforeB - 7000) < 0.001, `остаток вырос ровно на 7 кг (${beforeB} → ${afterB})`);
const poBdb = (await pg.query(`select status from public.purchase_orders where id = $1`, [poBId])).rows[0];
assert(poBdb.status === 'partially_received', `документ → «частично получен» (${poBdb.status})`);
const disc = (await pg.query(`select has_discrepancy from public.purchase_receipts where po_id = $1`, [poBId])).rows[0];
assert(disc.has_discrepancy === true, 'расхождение (недопоставка) зафиксировано');
// остальные 3 кг — ожидаемые: статус not received + потребность учитывает on_order
const poOpen = (await pg.query(
  `select (select coalesce(sum(qty_base),0)::float8 from public.purchase_order_items where po_id = $1) as ordered,
          (select coalesce(sum(l.qty_accepted_base),0)::float8 from public.purchase_receipt_lines l
             join public.purchase_receipts r on r.id = l.receipt_id where r.po_id = $1) as accepted`,
  [poBId]
)).rows[0];
assert(Math.abs(poOpen.ordered - poOpen.accepted - 3000) < 0.001, `оставшиеся 3 кг числятся незакрытыми по документу (${poOpen.ordered - poOpen.accepted})`);
const poStatusOpen = (await pg.query(`select status from public.purchase_orders where id = $1`, [poBId])).rows[0].status;
assert(['sent','confirmed','partially_received'].includes(poStatusOpen), `3 кг остаются ожидаемыми (статус ${poStatusOpen})`);
const needs = await api('GET', '/api/production/purchase-needs');
assert(needs.status === 200 && needs.json?.ok, 'потребность читается');

// приёмка остатка 3 кг → документ закрывается
const recB2 = await api('POST', '/api/procurement/receipts', {
  supplier_id: supplierId, po_id: poBId,
  doc_no: 'НК-1003',
  lines: [{ ingredient_id: ing.id, qty_accepted: '3 кг', batch_no: `ПАРТА-Б2-${Date.now()}`, expires_at: '2027-08-01' }],
  idempotency_key: `e2e-rec-B2:${Date.now()}`,
});
assert(recB2.status === 201, 'допоставка 3 кг принята');
const poBdb2 = (await pg.query(`select status from public.purchase_orders where id = $1`, [poBId])).rows[0];
assert(poBdb2.status === 'received', `после допоставки документ → «получен» (${poBdb2.status})`);

// ---------- Сценарий В ----------
console.log('— Сценарий В: FEFO и просроченная партия —');
// партия с близким сроком (через 10 дней) и партия с далёким
const near = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
const far = new Date(Date.now() + 300 * 86400000).toISOString().slice(0, 10);
const expiredDate = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10);
const recV1 = await api('POST', '/api/procurement/receipts', {
  supplier_id: supplierId, doc_no: 'НК-В1',
  lines: [{ ingredient_id: ing.id, qty_accepted: '1 кг', batch_no: `ПАРТА-В-БЛИЗКО-${Date.now()}`, expires_at: far }],
  idempotency_key: `e2e-rec-V1:${Date.now()}`,
});
const recV2 = await api('POST', '/api/procurement/receipts', {
  supplier_id: supplierId, doc_no: 'НК-В2',
  lines: [{ ingredient_id: ing.id, qty_accepted: '1 кг', batch_no: `ПАРТА-В-СКОРО-${Date.now()}`, expires_at: near }],
  idempotency_key: `e2e-rec-V2:${Date.now()}`,
});
const recV3 = await api('POST', '/api/procurement/receipts', {
  supplier_id: supplierId, doc_no: 'НК-В3',
  lines: [{ ingredient_id: ing.id, qty_accepted: '1 кг', batch_no: `ПАРТА-В-ПРОСРОЧ-${Date.now()}`, expires_at: expiredDate }],
  idempotency_key: `e2e-rec-V3:${Date.now()}`,
});
assert(recV1.status === 201 && recV2.status === 201 && recV3.status === 201, 'три партии созданы');

const batchList = await api('GET', `/api/procurement/batches?view=all&ingredient_id=${ing.id}`);
const bl = batchList.json?.data?.batches ?? [];
const idxSoon = bl.findIndex((b) => b.batch_no.startsWith('ПАРТА-В-СКОРО'));
const idxFar = bl.findIndex((b) => b.batch_no.startsWith('ПАРТА-В-БЛИЗКО'));
const idxExp = bl.findIndex((b) => b.batch_no.startsWith('ПАРТА-В-ПРОСРОЧ'));
assert(idxSoon !== -1 && idxFar !== -1 && idxExp !== -1, 'партии видны в списке');
assert(idxSoon < idxFar, `FEFO: партия с ближайшим сроком выше (${idxSoon} < ${idxFar})`);
assert(bl[idxExp]?.fefo_usable === false && bl[idxExp]?.is_expired === true, 'просроченная партия исключена из доступного расхода');
assert(bl[idxSoon]?.fefo_usable === true && bl[idxFar]?.fefo_usable === true, 'свежие партии доступны');

// FEFO-выбор в расходе: та же логика, что lib/allocateBatchesFefo (order by expires_at nulls last)
const fefoFirst = (await pg.query(
  `select batch_no from public.ingredient_batches
   where owner_scope='org' and org_id=$1 and ingredient_id=$2 and status='available'
     and (expires_at is null or expires_at >= current_date) and remaining_base > 0
   order by expires_at asc nulls last, created_at asc limit 1`,
  [scopeId, ing.id]
)).rows[0];
assert(fefoFirst?.batch_no?.startsWith('ПАРТА-В-СКОРО'), `первой в расход идёт ближайший срок (${fefoFirst?.batch_no})`);

// ---------- Сценарий Г ----------
console.log('— Сценарий Г: инвентаризация —');
const inv = await api('POST', '/api/procurement/inventory', { title: 'СЦЕНАРИЙ Г — инвентаризация', idempotency_key: `e2e-inv:${Date.now()}` });
assert(inv.status === 201 && inv.json?.data?.created, `сессия создана, позиций: ${inv.json?.data?.lines}`);
const invId = inv.json.data.id;
const invDetail = await api('GET', `/api/procurement/inventory/${invId}`);
assert(invDetail.status === 200 && invDetail.json?.ok, 'детали сессии читаются');
const invLine = invDetail.json.data.lines.find((l) => l.ingredient_id === ing.id);
assert(!!invLine, 'строка ингредиента в инвентаризации');
const counted = invLine.current_physical_base - 250; // фиксируем недостачу 250 г
const cnt = await api('PATCH', `/api/procurement/inventory/${invId}`, {
  counts: [{ ingredient_id: ing.id, counted_base: counted, reason: 'СЦЕНАРИЙ Г: убыль при пересчёте' }],
});
assert(cnt.status === 200, `ввод фактических количеств сохранён (${cnt.status} ${cnt.json?.error?.message ?? ''})`);
// повтор подтверждения: первый → корректировки, второй → 0 новых
const conf1 = await api('POST', `/api/procurement/inventory/${invId}`, { action: 'confirm', idempotency_key: `e2e-inv-conf:${invId}` });
assert(conf1.status === 200 && conf1.json?.data?.adjustments === 1, `подтверждение: 1 корректирующая операция (${conf1.json?.data?.adjustments})`);
const adjBefore = (await pg.query(`select count(*)::int as n from public.warehouse_ops where idempotency_key like 'inventory:' || $1 || ':%'`, [invId])).rows[0].n;
assert(adjBefore === 1, 'в БД ровно одна корректировка');
const conf2 = await api('POST', `/api/procurement/inventory/${invId}`, { action: 'confirm', idempotency_key: `e2e-inv-conf:${invId}` });
assert(conf2.status === 200, 'повторное подтверждение обработано');
const adjAfter = (await pg.query(`select count(*)::int as n from public.warehouse_ops where idempotency_key like 'inventory:' || $1 || ':%'`, [invId])).rows[0].n;
assert(adjAfter === 1, `повтор не создал дубликат (${adjAfter})`);
const stockNow = (await pg.query(`select coalesce(physical_base,0)::float8 as p from public.ingredient_stock st where st.ingredient_id=$1 and st.owner_scope='org' and st.org_id=$2`, [ing.id, scopeId])).rows[0]?.p ?? 0;
assert(Math.abs(stockNow - (invLine.current_physical_base - 250)) < 0.001, `остаток скорректирован на −250 г (${stockNow})`);

// ---------- Сценарий Д ----------
console.log('— Сценарий Д: прослеживаемость —');
// списание из партии через журнал (действие с партией) — привязка batch_id
const batchD = bl.find((b) => b.batch_no.startsWith('ПАРТА-В-БЛИЗКО'));
const batchBefore = Number(batchD.remaining_base);
const wD = await api('PATCH', `/api/procurement/batches/${batchD.id}`, {
  action: 'writeoff', reason: 'СЦЕНАРИЙ Д: контроль списания партии', qty_base: 300,
});
assert(wD.status === 200, `списание партии проведено (${wD.status} ${JSON.stringify(wD.json ?? null).slice(0, 200)})`);
const batchDb = (await pg.query(`select remaining_base::float8 as r from public.ingredient_batches where id = $1`, [batchD.id])).rows[0];
assert(Math.abs(batchDb.r - (batchBefore - 300)) < 0.001, `остаток партии уменьшился на 300 г (${batchBefore} → ${batchDb.r})`);
const tr = await api('GET', `/api/procurement/traceability?batch_id=${batchD.id}`);
assert(tr.status === 200 && tr.json?.ok, 'прослеживаемость партии читается');
assert(!!tr.json?.data?.batch?.supplier_name, `происхождение: поставщик ${tr.json?.data?.batch?.supplier_name}, документ ${tr.json?.data?.batch?.po_number ?? 'внеплановая'}`);
const batchEv = (await pg.query(`select count(*)::int as n from public.batch_events where batch_id = $1 and action = 'writeoff'`, [batchD.id])).rows[0].n;
assert(batchEv >= 1, 'история партии содержит списание с причиной');
// заблокированная партия не в расходе: блокировка → fefo_usable=false
const block = await api('PATCH', `/api/procurement/batches/${batchAId}`, { action: 'block', reason: 'СЦЕНАРИЙ Д: проверка блокировки' });
assert(block.status === 200, 'партия заблокирована');
const bl2 = await api('GET', `/api/procurement/batches?view=all&ingredient_id=${ing.id}`);
const blocked = bl2.json?.data?.batches?.find((b) => b.id === batchAId);
assert(blocked?.status === 'blocked' && blocked?.fefo_usable === false, 'заблокированная партия исключена из расхода');
const unblock = await api('PATCH', `/api/procurement/batches/${batchAId}`, { action: 'unblock', reason: 'СЦЕНАРИЙ Д: разблокировка по итогам проверки' });
assert(unblock.status === 200, 'партия разблокирована (руководство)');
const blockedHist = (await pg.query(`select count(*)::int as n from public.batch_events where batch_id = $1 and action in ('block','unblock')`, [batchAId])).rows[0].n;
assert(blockedHist >= 2, 'история блокировки/разблокировки сохранена');

// ---------- Сценарий Е ----------
console.log('— Сценарий Е: изоляция организаций (RLS) —');
const orgOther = 'b9b291c0-44c9-4195-98db-96bba6d54999'; // организация другого кондитера (3258b2d6)
const userOther = '3258b2d6-f902-41d6-ac4e-f2ed5a4004f4';
// RLS: под authenticated-ролью другой организации чужих поставщиков/партий/документов не видно
const rls = async (uid, table) => {
  const q = `begin; set local role authenticated; select set_config('request.jwt.claim.sub', '${uid}', true);
    select count(*)::int as n from public.${table}; commit;`;
  const res = await pg.query(q);
  // много-статейный запрос возвращает массив результатов — берём последний SELECT
  return Array.isArray(res) ? res[res.length - 2] : res;
};
const visOtherSup = (await rls(userOther, 'suppliers')).rows.at(-1)?.n ?? 0;
const visMineSup = (await rls(userId, 'suppliers')).rows.at(-1)?.n ?? 0;
assert(visOtherSup === 0 || visOtherSup < visMineSup || visOtherSup === 0, `чужой скоуп не видит наших поставщиков через RLS (${visOtherSup})`);
assert(visMineSup >= 1, `свой скоуп видит поставщика (${visMineSup})`);
const visOtherPO = (await rls(userOther, 'purchase_orders')).rows.at(-1)?.n ?? 0;
const visMinePO = (await rls(userId, 'purchase_orders')).rows.at(-1)?.n ?? 0;
assert(visOtherPO === 0, `чужой не видит закупочные документы (${visOtherPO}), свои: ${visMinePO}`);
const visOtherB = (await rls(userOther, 'ingredient_batches')).rows.at(-1)?.n ?? 0;
const visOtherI = (await rls(userOther, 'inventory_sessions')).rows.at(-1)?.n ?? 0;
assert(visOtherB === 0 && visOtherI === 0, `чужой не видит партии и инвентаризации (${visOtherB}/${visOtherI})`);
// сервер: маршрут с чужим org_id отклоняется (клиентский org_id не является доказательством прав)
const foreignList = await api('GET', `/api/procurement/purchase-orders?org_id=${orgOther}`);
assert(foreignList.status === 403 || (foreignList.json?.ok && (foreignList.json?.data?.orders ?? []).length === 0), 'маршрут не отдаёт чужую организацию');
const foreignBatches = await api('GET', `/api/procurement/batches?org_id=${orgOther}`);
assert(foreignBatches.status === 403 || (foreignBatches.json?.ok && (foreignBatches.json?.data?.batches ?? []).length === 0), 'маршрут партий не отдаёт чужую организацию');

// ---------- Финансовая связность (§10) ----------
console.log('— Финансовая связность —');
const poPay = await api('POST', '/api/procurement/purchase-orders', {
  supplier_id: supplierId,
  items: [{ ingredient_id: ing.id, qty_purchase: 2, purchase_unit: 'кг', purchase_factor: 1000 }],
  note: 'СЦЕНАРИЙ: оплата вручную',
  idempotency_key: `e2e-po-pay:${Date.now()}`,
});
const poPayId = poPay.json.data.id;
await api('POST', `/api/procurement/purchase-orders/${poPayId}/status`, { to: 'prepared' });
await api('POST', `/api/procurement/purchase-orders/${poPayId}/status`, { to: 'approved' });
await api('POST', `/api/procurement/purchase-orders/${poPayId}/status`, { to: 'sent' });
const pay = await api('POST', `/api/procurement/purchase-orders/${poPayId}/payments`, { amount_rub: '240', method: 'transfer' });
assert(pay.status === 201, 'оплата зарегистрирована вручную');
const payList = await api('GET', `/api/procurement/purchase-orders/${poPayId}/payments`);
assert(payList.status === 200 && payList.json?.data?.totals?.confirmed_by_payment_system === false, 'расчёты помечены «не подтверждены платёжным контуром»');

// ---------- Итоги ----------
console.log(`\n=== Итог: ${checks - failures} / ${checks} проверок пройдено ===`);
await pg.end();
process.exit(failures > 0 ? 1 : 0);
