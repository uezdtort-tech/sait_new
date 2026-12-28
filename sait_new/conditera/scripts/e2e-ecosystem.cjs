// E2E экосистемных блоков: сопутствующие товары, обслуживание по заказу (service-треды), эко-события.
const { Client } = require('pg');

const BASE = 'http://127.0.0.1:3000';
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
    body: JSON.stringify({ email, password: 'EcoTest2026!', display_name: name, role: 'client' }),
  });
  const body = await res.json();
  if (!body.ok) throw new Error(`register ${email}: ${body.error?.message}`);
  return { email, name, csrf, access: /conditera-access=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')?.[1] ?? '' };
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
  return { email, csrf, access: /conditera-access=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')?.[1] ?? '' };
}

function api(t, method, path, body) {
  return fetch(`${BASE}${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie: `conditera-access=${t.access}; conditera-csrf=${t.csrf}`, 'x-csrf-token': t.csrf },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function cleanup() {
  const pg = new Client({ connectionString: (`postgresql://postgres:${process.env.PGPASSWORD || 'postgres'}@${process.env.PGHOST || '127.0.0.1'}:${process.env.PGPORT || 5432}/${process.env.PGDATABASE || 'conditera'}`) });
  await pg.connect();
  for (const email of ['eco-a@conditera.ru', 'eco-b@conditera.ru']) {
    const uid = (await pg.query(`select id from auth.users where email = $1`, [email])).rows[0]?.id;
    if (uid) {
      const orderIds = (await pg.query(`select id from public.orders where client_id = $1`, [uid])).rows.map((r) => r.id);
      for (const oid of orderIds) {
        await pg.query(`delete from public.eco_events where order_id = $1`, [oid]);
        await pg.query(`delete from public.chat_messages where thread_id in (select id from public.chat_threads where order_id = $1)`, [oid]);
        await pg.query(`delete from public.chat_threads where order_id = $1`, [oid]);
      }
      await pg.query(`delete from public.order_disputes where order_id in (select id from public.orders where client_id = $1)`, [uid]);
      await pg.query(`delete from public.order_items where order_id in (select id from public.orders where client_id = $1)`, [uid]);
      await pg.query(`delete from public.order_status_history where order_id in (select id from public.orders where client_id = $1)`, [uid]);
      await pg.query(`delete from public.direct_settlements where order_id in (select id from public.orders where client_id = $1)`, [uid]);
      await pg.query(`delete from public.orders where client_id = $1`, [uid]);
      await pg.query(`delete from public.notification_deliveries where recipient_user_id = $1`, [uid]);
      await pg.query(`delete from public.notification_preferences where user_id = $1`, [uid]);
      await pg.query(`delete from public.in_app_notifications where user_id = $1`, [uid]);
      await pg.query(`delete from public.loyalty_transactions where account_id in (select id from public.loyalty_accounts where user_id = $1)`, [uid]);
      await pg.query(`delete from public.loyalty_accounts where user_id = $1`, [uid]);
      await pg.query(`delete from public.audit_log where actor_user_id = $1`, [uid]);
      await pg.query(`delete from public.profiles where id = $1`, [uid]);
      await pg.query(`delete from auth.users where id = $1`, [uid]);
    }
  }
  await pg.end();
}

async function main() {
  await cleanup();
  const pg = new Client({ connectionString: (`postgresql://postgres:${process.env.PGPASSWORD || 'postgres'}@${process.env.PGHOST || '127.0.0.1'}:${process.env.PGPORT || 5432}/${process.env.PGDATABASE || 'conditera'}`) });
  await pg.connect();

  console.log('--- 1. Сопутствующие товары на карточке ---');
  const prodHtml = await (await fetch(`${BASE}/product/tor-medovik-uezdnyy`)).text();
  check(prodHtml.includes('С этим заказом'), 'на карточке торта есть блок «С этим заказом»');
  check(prodHtml.includes('korobka-bento-mnogorazovaya') && prodHtml.includes('nabor-svechey-cifr'), 'блок ссылается на реальные карточки упаковки');
  const packHtml = await (await fetch(`${BASE}/product/korobka-bento-mnogorazovaya`)).text();
  check(packHtml.includes('многоразов'), 'карточка упаковки открыта и отдаёт описание');

  console.log('--- 2. Заказ до завершения ---');
  const user = await registerApi('eco-a@conditera.ru', 'Аня Экологичная');
  const anna = await loginApi('anna@conditera.ru', 'Demo1234!');
  const prod = (await pg.query(`select p.id from public.products p join public.profiles pr on pr.id = p.conditer_id where pr.display_name like 'Анна%' and p.is_active and p.moderation_state = 'approved' limit 1`)).rows[0];
  const ordRes = await api(user, 'POST', '/api/orders', { items: [{ productId: prod.id, qty: 1 }], delivery_method: 'pickup', contact_name: 'Аня', contact_phone: '+7 900 000-00-07', payment_method_hint: 'sbp', idempotency_key: 'eco-1' });
  check(ordRes.status === 201, 'заказ создан');
  const orderId = (await ordRes.json()).data.order_id;
  await api(anna, 'POST', `/api/orders/${orderId}/status`, { status: 'awaiting_payment' });
  await api(user, 'POST', `/api/orders/${orderId}/payment/report`, { payment_method_hint: 'sbp', comment: 'перевёл' });
  await api(anna, 'POST', `/api/orders/${orderId}/payment/confirm`, {});
  await api(anna, 'POST', `/api/orders/${orderId}/status`, { status: 'in_progress' });
  await api(anna, 'POST', `/api/orders/${orderId}/status`, { status: 'ready' });
  await api(anna, 'POST', `/api/orders/${orderId}/status`, { status: 'completed', note: 'выдан лично' });
  const st = (await pg.query(`select status from public.orders where id = $1`, [orderId])).rows[0].status;
  check(st === 'completed', `заказ доведён до completed (${st})`);

  console.log('--- 3. Обслуживание по заказу (service-тред) ---');
  const foreign = await registerApi('eco-b@conditera.ru', 'Борис Посторонний');
  const svcRes = await api(user, 'POST', '/api/chat/threads', { subject: 'Гарантийный вопрос', first_message: 'Топпер повредился при транспортировке, нужен ремонт.', order_id: orderId });
  check(svcRes.status === 201, `service-тред создан (${svcRes.status})`);
  const threadId = (await svcRes.json()).data.thread_id;
  const kind = (await pg.query(`select kind, order_id from public.chat_threads where id = $1`, [threadId])).rows[0];
  check(kind.kind === 'service' && kind.order_id === orderId, `тред привязан к заказу (${kind.kind})`);
  const conditerRead = await api(anna, 'GET', `/api/chat/threads?thread_id=${threadId}`);
  check(conditerRead.status === 200, `исполнитель читает service-тред (${conditerRead.status})`);
  const foreignRead = await api(foreign, 'GET', `/api/chat/threads?thread_id=${threadId}`);
  check(foreignRead.status === 403, `посторонний не читает service-тред (${foreignRead.status})`);
  const foreignThread = await api(foreign, 'POST', '/api/chat/threads', { subject: 'Чужой заказ', first_message: 'Попытка создать обращение по чужому заказу здесь.', order_id: orderId });
  check(foreignThread.status === 403, `чужое обращение по заказу → 403 (${foreignThread.status})`);
  const userThreads = await api(user, 'GET', '/api/chat/threads');
  check((await userThreads.json()).data.threads.some((t) => t.id === threadId && t.kind === 'service'), 'service-тред виден в списке автора');
  const annaThreads = await api(anna, 'GET', '/api/chat/threads');
  check((await annaThreads.json()).data.threads.some((t) => t.id === threadId), 'service-тред виден исполнителю в списке');

  console.log('--- 4. Эко-события ---');
  const ecoOk = await api(user, 'POST', `/api/orders/${orderId}/eco`, { kind: 'reusable_container_return', item_title: 'Коробка-подложка «Бенто»' });
  check(ecoOk.status === 201, `возврат тары зафиксирован (${ecoOk.status})`);
  await api(anna, 'POST', `/api/orders/${orderId}/eco`, { kind: 'packaging_return', item_title: 'Крафт-конверт' });
  const badKind = await api(user, 'POST', `/api/orders/${orderId}/eco`, { kind: 'burn_everything' });
  check(badKind.status === 400, `невалидный вид события → 400 (${badKind.status})`);
  const foreignEco = await api(foreign, 'POST', `/api/orders/${orderId}/eco`, { kind: 'waste_sorted' });
  check(foreignEco.status === 403, `чужое эко-событие → 403 (${foreignEco.status})`);
  const ecoList = await api(anna, 'GET', `/api/orders/${orderId}/eco`);
  const events = (await ecoList.json()).data.events;
  check(events.length === 2, `исполнитель видит ${events.length} эко-события заказа`);
  check(events.some((e) => e.kind_ru === 'Возвратная тара возвращена'), 'человеческое имя события в ответе');
  const foreignList = await api(foreign, 'GET', `/api/orders/${orderId}/eco`);
  check(foreignList.status === 403, `чужой не видит эко-события (${foreignList.status})`);
  const dbEvents = (await pg.query(`select count(*)::int as n from public.eco_events where order_id = $1`, [orderId])).rows[0].n;
  check(dbEvents === 2, `в БД ${dbEvents} записи эко-журнала по заказу`);

  await pg.end();
  await cleanup(); // не оставляем тестовых пользователей после прогона
  console.log(failures ? `[e2e-ecosystem] ЕСТЬ ОШИБКИ: ${failures}` : '[e2e-ecosystem] всё ок');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error('[FAIL] crash:', e.message); process.exit(1); });
