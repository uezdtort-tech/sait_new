// Общая библиотека изоляции E2E-данных (ТЗ §3).
// Принципы:
//  - каждый сценарий создаёт СВОЕГО покупателя с уникальным email (маркер запуска = RUN_ID в email);
//  - cleanup удаляет ТОЛЬКО данные пользователей с тестовой маской email —
//    демо-пользователи (client@, client2@, studio@, anna@ …) и их сид-заказы не затрагиваются;
//  - удаление идёт в порядке зависимостей (сначала RESTRICT-дети, потом заказы, потом пользователи);
//  - каскадные дети (profiles, заказы, закупки, склад) снимаются каскадом FK.
// Использование:
//   const { RUN_ID, testEmail, cleanupTestUsers, cleanupStale } = require('./e2e-lib.cjs');
//   ... registerBuyer / login по маске testEmail('order-client') ...
//   в конце: await cleanupTestUsers(`e2e-order-client-${RUN_ID}%`)
//   в начале: await cleanupStale('e2e-order-client-')  // данные прерванных прошлых прогонов
const { Client } = require('pg');

const RUN_ID = Date.now().toString(36);

let client = null;
async function pg(sql, params = []) {
  if (!client) {
    client = new Client({
      connectionString:
        process.env.E2E_PG_URL ||
        `postgresql://postgres@${process.env.PGHOST || '127.0.0.1'}:${process.env.PGPORT || 5432}/${process.env.PGDATABASE || 'conditera'}`,
    });
    await client.connect();
  }
  return (await client.query(sql, params)).rows;
}

async function pgClose() {
  if (client) { await client.end().catch(() => {}); client = null; }
}

function testEmail(prefix) {
  return `e2e-${prefix}-${RUN_ID}@conditera.ru`;
}

// Удаление всех строк, связанных с конкретным заказом, включая некаскадные ссылки
// (escrow RESTRICT, ledger/chat/event_plan_items/warehouse SET NULL, уведомления и аудит).
async function deleteOrderCascade(oid) {
  const osid = String(oid);
  await pg(`delete from public.financial_ledger_entries where order_id = $1`, [oid]);
  await pg(`delete from public.chat_threads where order_id = $1`, [oid]);
  await pg(`delete from public.event_plan_items where order_id = $1`, [oid]);
  await pg(`delete from public.warehouse_ops where order_id = $1`, [oid]);
  await pg(`delete from public.escrow_holds where order_id = $1`, [oid]);
  // некаскадные ссылки на заказ из уведомлений/аудита/журнала событий
  await pg(`delete from public.in_app_notifications where link like $1`, [`%/orders/${osid}%`]);
  await pg(`delete from public.outbox_events where payload->>'order_id' = $1`, [osid]);
  await pg(`delete from public.audit_log where target_id = $1`, [osid]);
  await pg(`delete from public.orders where id = $1`, [oid]);
}

// Полное удаление данных тестовых пользователей по маске email.
// Демо-пользователи и их данные не совпадают с маской e2e-* и не затрагиваются.
async function cleanupTestUsers(emailPattern) {
  const users = await pg(`select id from auth.users where email like $1`, [emailPattern]);
  let deletedUsers = 0;
  for (const u of users) {
    const uid = u.id;
    // 1) заказы пользователя как покупателя (RESTRICT на client_id) + дети
    const orders = await pg(`select id from public.orders where client_id = $1`, [uid]);
    for (const o of orders) await deleteOrderCascade(o.id);
    // 2) заказы, где пользователь кондитер/исполнитель (RESTRICT) — у тестовых
    //    продавцов (seller-selfstart) товары и заказы создаются под их же аккаунтом
    const sellerOrders = await pg(`select id from public.orders where conditer_id = $1`, [uid]);
    for (const o of sellerOrders) await deleteOrderCascade(o.id);
    // 3) товары тестового продавца (products RESTRICT) и их рейтинги
    await pg(`delete from public.product_ratings where product_id in (select id from public.products where conditer_id = $1)`, [uid]);
    await pg(`delete from public.product_fillings where product_id in (select id from public.products where conditer_id = $1)`, [uid]);
    await pg(`delete from public.products where conditer_id = $1`, [uid]);
    // 4) выплаты (RESTRICT на payee) и организации (RESTRICT на владельца)
    await pg(`delete from public.payouts where payee_id = $1`, [uid]);
    // организации тестового владельца: ветки/склад/резервы снимает CASCADE, товары отвязываются
    await pg(`delete from public.organizations where owner_user_id = $1`, [uid]);
    // 5) пожелания (user_id SET NULL оставил бы осиротевшие строки) и подписки/уведомления
    await pg(`delete from public.wishes where user_id = $1`, [uid]);
    await pg(`delete from public.notification_deliveries where recipient_user_id = $1`, [uid]);
    await pg(`delete from public.in_app_notifications where user_id = $1`, [uid]);
    // 6) аудит от лица пользователя
    await pg(`delete from public.audit_log where actor_user_id = $1`, [uid]);
    // 7) пользователь: profiles, роли, проекты, офферы, рецепты, закупки, склад каскадом
    await pg(`delete from auth.users where id = $1`, [uid]);
    deletedUsers += 1;
  }
  await pgClose();
  return deletedUsers;
}

// Очистка данных прерванных прошлых прогонов СВОЕГО сценария (маска префикса).
async function cleanupStale(prefix) {
  const n = await cleanupTestUsers(`e2e-${prefix}-%`);
  if (n > 0) console.log(`  [cleanup] удалены данные прерванных прошлых прогонов: ${n} пользоват. (${prefix})`);
  return n;
}

// Уведомления не содержат ссылки на заказ (link пуст, товар упомянут в body), поэтому
// уведомления продавцов о заказах удалённого запуска снимаются по временному окну прогона:
// пользователь-получатель + время создания >= начала прогона + производственный заголовок.
// Сид-уведомления демо-пользователей созданы раньше начала прогона и не затрагиваются.
const LIFECYCLE_TITLE_SQL = `(title like 'Новый заказ%' or title like 'Статус заказа%' or title like '%оплат%')`;
async function cleanupSellerNotifications(sellerEmails, sinceIso) {
  for (const email of sellerEmails) {
    await pg(
      `delete from public.in_app_notifications
        where user_id = (select id from auth.users where email = $1)
          and created_at >= $2::timestamptz and ${LIFECYCLE_TITLE_SQL}`,
      [email, sinceIso],
    );
  }
}

module.exports = { RUN_ID, testEmail, cleanupTestUsers, cleanupStale, cleanupSellerNotifications, pg, pgClose, deleteOrderCascade };
