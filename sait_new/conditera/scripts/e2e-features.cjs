// E2E новых функций: выбор города, споры, Personal Moments, организации.
// Проверка честных серверных ответов и границ доступа (ТЗ §22 приёмка).
const { Client } = require('pg');

const BASE = process.env.BASE || 'http://127.0.0.1:3000';
let failures = 0;
const ok = (m) => console.log(`  ✓ ${m}`);
const fail = (m) => { console.error(`  ✗ ${m}`); failures += 1; };
const check = (c, m) => (c ? ok(m) : fail(m));

async function getCsrf() {
  const res = await fetch(`${BASE}/api/csrf`);
  return /conditera-csrf=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')?.[1] ?? '';
}

async function registerApi(email, name) {
  const csrf = await getCsrf();
  const res = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: `conditera-csrf=${csrf}`, 'x-csrf-token': csrf },
    body: JSON.stringify({ email, password: 'FeatTest2026!', display_name: name, role: 'client' }),
  });
  const body = await res.json();
  if (!body.ok) throw new Error(`register ${email}: ${body.error?.message}`);
  const setCookie = res.headers.get('set-cookie') ?? '';
  return { email, name, csrf, access: /conditera-access=([^;]+)/.exec(setCookie)?.[1] ?? '' };
}

function api(t, method, path, body) {
  return fetch(`${BASE}${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie: `conditera-access=${t.access}; conditera-csrf=${t.csrf}`, 'x-csrf-token': t.csrf },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function loginApi(email, password) {
  const csrf = await getCsrf();
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: `conditera-csrf=${csrf}`, 'x-csrf-token': csrf },
    body: JSON.stringify({ email, password }),
  });
  const body = await res.json();
  if (!body.ok) throw new Error(`login ${email}: ${body.error?.message}`);
  return { email, name: nameOf(email), csrf, access: /conditera-access=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')?.[1] ?? '' };
}

const NAMES = {};
function nameOf(email) { return NAMES[email] ?? email; }

async function adminT() {
  const t = await loginApi('admin@conditera.ru', 'Demo1234!');
  return t;
}

async function cleanup() {
  const pg = new Client({ connectionString: (`postgresql://postgres:${process.env.PGPASSWORD || 'postgres'}@${process.env.PGHOST || '127.0.0.1'}:${process.env.PGPORT || 5432}/${process.env.PGDATABASE || 'conditera'}`) });
  await pg.connect();
  for (const email of ['feat-a@conditera.ru', 'feat-b@conditera.ru']) {
    const uid = (await pg.query(`select id from auth.users where email = $1`, [email])).rows[0]?.id;
    if (uid) {
      await pg.query(`delete from public.order_disputes where order_id in (select id from public.orders where client_id = $1)`, [uid]);
      await pg.query(`delete from public.event_plan_items where plan_id in (select id from public.event_plans where user_id = $1)`, [uid]);
      await pg.query(`delete from public.event_plans where user_id = $1`, [uid]);
      await pg.query(`delete from public.organization_members where organization_id in (select id from public.organizations where owner_user_id = $1) or user_id = $1`, [uid]);
      await pg.query(`delete from public.organizations where owner_user_id = $1`, [uid]);
      await pg.query(`delete from public.loyalty_transactions where account_id in (select id from public.loyalty_accounts where user_id = $1)`, [uid]);
      await pg.query(`delete from public.loyalty_accounts where user_id = $1`, [uid]);
      await pg.query(`delete from public.order_items where order_id in (select id from public.orders where client_id = $1)`, [uid]);
      await pg.query(`delete from public.order_status_history where order_id in (select id from public.orders where client_id = $1)`, [uid]);
      await pg.query(`delete from public.direct_settlements where order_id in (select id from public.orders where client_id = $1)`, [uid]);
      await pg.query(`delete from public.orders where client_id = $1`, [uid]);
      await pg.query(`delete from public.notification_deliveries where recipient_user_id = $1`, [uid]);
      await pg.query(`delete from public.notification_preferences where user_id = $1`, [uid]);
      await pg.query(`delete from public.in_app_notifications where user_id = $1`, [uid]);
      await pg.query(`delete from public.ai_tool_calls where conversation_id in (select id from public.ai_conversations where user_id = $1)`, [uid]);
      await pg.query(`delete from public.ai_conversations where owner_user_id = $1`, [uid]);
      await pg.query(`delete from public.chat_messages where thread_id in (select id from public.chat_threads where created_by_user_id = $1 or assigned_support_id = $1)`, [uid]);
      await pg.query(`delete from public.chat_threads where created_by_user_id = $1 or assigned_support_id = $1`, [uid]);
      await pg.query(`delete from public.audit_log where actor_user_id = $1`, [uid]);
      await pg.query(`delete from auth.users where id = $1`, [uid]);
    }
  }
  // товары, созданные тестами от имени тестовых кондитеров
  await pg.query(`delete from public.products where conditer_id in (select id from auth.users where email like 'feat-%@conditera.ru')`);
  await pg.end();
}

async function main() {
  await cleanup();
  const pg = new Client({ connectionString: (`postgresql://postgres:${process.env.PGPASSWORD || 'postgres'}@${process.env.PGHOST || '127.0.0.1'}:${process.env.PGPORT || 5432}/${process.env.PGDATABASE || 'conditera'}`) });
  await pg.connect();

  console.log('--- 1. Выбор города ---');
  const citiesRes = await fetch(`${BASE}/api/cities`);
  const citiesBody = await citiesRes.json();
  check(citiesBody.ok && citiesBody.data.cities.length >= 5, `справочник городов отдаёт ${citiesBody.data.cities.length} городов`);
  const tulaHtml = await (await fetch(`${BASE}/catalog?city=tula`)).text();
  const moscowHtml = await (await fetch(`${BASE}/catalog?city=moscow`)).text();
  const annaProducts = (await pg.query(`select count(*)::int as n from public.products p join public.profiles pr on pr.id = p.conditer_id where pr.city = 'Тула' and p.is_active and p.moderation_state = 'approved'`)).rows[0].n;
  check(annaProducts > 0, `в Туле есть изделия (${annaProducts})`);
  check(tulaHtml.includes('Уездный') || tulaHtml.includes('Медовик'), 'каталог city=tula показывает изделия тульских исполнителей');
  check(moscowHtml.includes('ничего не найдено') || moscowHtml.includes('Ничего не найдено') || !moscowHtml.includes('Медовик'), 'каталог city=moscow честно пуст (изделий в Москве нет)');
  const conditersMoscow = await (await fetch(`${BASE}/conditers?city=moscow`)).text();
  check(!conditersMoscow.includes('Анна «Уездный кондитер»'), 'список кондитеров отфильтрован по городу');

  console.log('--- 2. Полный цикл заказа до спора ---');
  const userA = await registerApi('feat-a@conditera.ru', 'Аня Фичовая');
  NAMES['feat-a@conditera.ru'] = 'Аня Фичовая';
  const anna = await loginApi('anna@conditera.ru', 'Demo1234!');
  NAMES['anna@conditera.ru'] = 'Анна';
  const prod = (await pg.query(`select p.id, p.price_minor from public.products p join public.profiles pr on pr.id = p.conditer_id where pr.display_name like 'Анна%' and p.is_active and p.moderation_state = 'approved' limit 1`)).rows[0];
  const ordRes = await api(userA, 'POST', '/api/orders', { items: [{ productId: prod.id, qty: 1 }], delivery_method: 'pickup', contact_name: 'Аня', contact_phone: '+7 900 000-00-05', payment_method_hint: 'sbp', idempotency_key: 'feat-dispute-1' });
  check(ordRes.status === 201, `заказ создан (${ordRes.status})`);
  const orderId = (await ordRes.json()).data.order_id;
  check((await api(anna, 'POST', `/api/orders/${orderId}/status`, { status: 'awaiting_payment' })).status === 200, 'кондитер принял');
  check((await api(userA, 'POST', `/api/orders/${orderId}/payment/report`, { payment_method_hint: 'sbp', comment: 'перевёл' })).status === 200, 'клиент заявил оплату');
  check((await api(anna, 'POST', `/api/orders/${orderId}/payment/confirm`, {})).status === 200, 'кондитер подтвердил оплату');

  console.log('--- 3. Споры ---');
  const disputeRes = await api(userA, 'POST', `/api/orders/${orderId}/dispute`, { category: 'quality', reason: 'Изделие отличается от описания на карточке товара' });
  check(disputeRes.status === 201, `спор открыт (${disputeRes.status})`);
  const disputeId = (await disputeRes.json()).data.dispute_id;
  const disputeAgain = await api(userA, 'POST', `/api/orders/${orderId}/dispute`, { category: 'other', reason: 'Повторный спор по тому же заказу недопустим' });
  check(disputeAgain.status === 409, `повторный спор → 409 (${disputeAgain.status})`);
  const foreignDispute = await registerApi('feat-b@conditera.ru', 'Борис Посторонний');
  NAMES['feat-b@conditera.ru'] = 'Борис';
  const fd = await api(foreignDispute, 'POST', `/api/orders/${orderId}/dispute`, { category: 'other', reason: 'Чужой заказ не может открыть спор здесь' });
  check([403, 404].includes(fd.status), `чужой спор → 403/404 (${fd.status})`);
  const orderStatus = (await pg.query(`select status from public.orders where id = $1`, [orderId])).rows[0].status;
  check(orderStatus === 'disputed', `заказ переведён в disputed (${orderStatus})`);
  const admin = await adminT();
  const listRes = await api(admin, 'GET', '/api/admin/disputes?status=open');
  const listBody = await listRes.json();
  check(listBody.ok && listBody.data.disputes.some((d) => d.id === disputeId), 'админ видит открытый спор в списке');
  const resolveRes = await api(admin, 'POST', `/api/admin/disputes/${disputeId}/resolve`, { action: 'favor_client', resolution: 'Подтверждено по фото: изделие бракованное, заказ отменяется' });
  check(resolveRes.status === 200, `спор решён в пользу покупателя (${resolveRes.status})`);
  const orderStatus2 = (await pg.query(`select status from public.orders where id = $1`, [orderId])).rows[0].status;
  check(orderStatus2 === 'cancelled', `заказ после решения — cancelled (${orderStatus2})`);
  const reResolve = await api(admin, 'POST', `/api/admin/disputes/${disputeId}/resolve`, { action: 'resume', resolution: 'Повторное решение недопустимо' });
  check(reResolve.status === 409, `повторное решение → 409 (${reResolve.status})`);
  const nonAdminResolve = await api(userA, 'POST', `/api/admin/disputes/${disputeId}/resolve`, { action: 'resume', resolution: 'Попытка решения не админом' });
  check(nonAdminResolve.status === 403, `решение спора не-админом → 403 (${nonAdminResolve.status})`);

  console.log('--- 4. Personal Moments ---');
  const planRes = await api(userA, 'POST', '/api/moments/plans', { title: 'День рождения мамы', event_date: '2027-01-15', guests: 12 });
  check(planRes.status === 201, `план создан (${planRes.status})`);
  const planId = (await planRes.json()).data.plan_id;
  const itemTask = await api(userA, 'POST', `/api/moments/plans/${planId}/items`, { kind: 'task', title: 'Выбрать кондитера' });
  check(itemTask.status === 201, `задача добавлена (${itemTask.status})`);
  const itemProduct = await api(userA, 'POST', `/api/moments/plans/${planId}/items`, { kind: 'product', title: 'Медовик уездный', catalog_product_id: prod.id });
  check(itemProduct.status === 201, `позиция с изделием добавлена (${itemProduct.status})`);
  const itemBadProduct = await api(userA, 'POST', `/api/moments/plans/${planId}/items`, { kind: 'product', title: 'Несуществующий', catalog_product_id: '00000000-0000-0000-0000-000000000000' });
  check(itemBadProduct.status === 400, `привязка несуществующего изделия → 400 (${itemBadProduct.status})`);
  const itemId = (await itemProduct.json()).data.item_id;
  const toggle = await api(userA, 'PATCH', `/api/moments/plans/${planId}/items`, { item_id: itemId, done: true });
  check(toggle.status === 200, `позиция отмечена выполненной (${toggle.status})`);
  const foreignPlan = await api(foreignDispute, 'PATCH', `/api/moments/plans/${planId}`, { status: 'cancelled' });
  check([403, 404].includes(foreignPlan.status), `чужой план не изменяется → 403/404 (${foreignPlan.status})`);
  const foreignItem = await api(foreignDispute, 'POST', `/api/moments/plans/${planId}/items`, { kind: 'task', title: 'Чужой элемент плана здесь' });
  check([403, 404].includes(foreignItem.status), `в чужой план нельзя добавить позицию → 403/404 (${foreignItem.status})`);
  const plansList = await api(userA, 'GET', '/api/moments/plans');
  const plansBody = await plansList.json();
  const myPlan = plansBody.data.plans.find((p) => p.id === planId);
  check(myPlan && myPlan.items.length === 2, `список планов: план с ${myPlan?.items.length} позициями`);
  check(myPlan.items.find((i) => i.id === itemId)?.done === true, 'выполненность позиции сохранена');

  console.log('--- 5. Организации ---');
  const orgRes = await api(userA, 'POST', '/api/organizations', { display_name: 'Кондитерская «Фича»', org_type: 'studio' });
  check(orgRes.status === 201, `организация создана (${orgRes.status})`);
  const orgId = (await orgRes.json()).data.organization_id;
  const orgsList = await api(userA, 'GET', '/api/organizations');
  const orgsBody = await orgsList.json();
  check(orgsBody.data.organizations.some((o) => o.id === orgId && o.is_owner), 'организация в списке владельца');
  const inviteRes = await api(userA, 'PUT', '/api/organizations', { organization_id: orgId, email: 'feat-b@conditera.ru' });
  check(inviteRes.status === 201, `сотрудник приглашён (${inviteRes.status})`);
  const inviteUnknown = await api(userA, 'PUT', '/api/organizations', { organization_id: orgId, email: 'nobody@x.ru' });
  check(inviteUnknown.status === 400, `приглашение не зарегистрированного → 400 (${inviteUnknown.status})`);
  const inviteByNonOwner = await api(foreignDispute, 'PUT', '/api/organizations', { organization_id: orgId, email: 'feat-b@conditera.ru' });
  check(inviteByNonOwner.status === 403, `приглашение не владельцем → 403 (${inviteByNonOwner.status})`);
  // §2: членство активирует приглашённый — до принятия участник в статусе invited
  const invitedCount = (await pg.query(`select count(*)::int as n from public.organization_members where organization_id = $1 and status = 'invited'`, [orgId])).rows[0].n;
  check(invitedCount === 1, `приглашённый в статусе invited (${invitedCount})`);
  const acceptRes = await api(foreignDispute, 'POST', '/api/organizations/accept', { organization_id: orgId });
  check(acceptRes.status === 200, `приглашение принято участником (${acceptRes.status})`);
  const memberCount = (await pg.query(`select count(*)::int as n from public.organization_members where organization_id = $1 and status = 'active'`, [orgId])).rows[0].n;
  check(memberCount === 2, `в организации ${memberCount} активных участников`);

  await pg.end();
  await cleanup(); // не оставляем тестовых пользователей после прогона
  console.log(failures ? `[e2e-features] ЕСТЬ ОШИБКИ: ${failures}` : '[e2e-features] всё ок');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error('[FAIL] crash:', e.message); process.exit(1); });
