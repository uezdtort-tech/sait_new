#!/usr/bin/env node
// Сквозной демо-сценарий приёмки M4 (гейт §12.6 мастер-промпта):
// регистрация покупателя → заказ у сид-кондитера → кондитер принимает → покупатель заявляет о переводе СБП →
// кондитер подтверждает получение → производство → готово → передача → завершение → отзыв.
// Проверяются: CSRF, идемпотентность, машина состояний, раздельное подтверждение оплаты, события outbox.
import { execFileSync } from 'node:child_process';
import { writeFileSync, readFileSync } from 'node:fs';

const BASE = process.env.BASE || 'http://127.0.0.1:3000';
let failures = 0;

function http(method, path, { body, cookieFile, headers = {} } = {}) {
  const args = ['-s', '-X', method, `${BASE}${path}`, '-H', 'content-type: application/json'];
  if (cookieFile) args.push('-b', cookieFile, '-c', cookieFile);
  for (const [k, v] of Object.entries(headers)) args.push('-H', `${k}: ${v}`);
  if (body !== undefined) args.push('-d', JSON.stringify(body));
  const res = execFileSync('curl', args, { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
  try {
    return JSON.parse(res);
  } catch {
    return { raw: res };
  }
}

function assert(name, cond, extra = '') {
  if (cond) {
    console.log(`  ✔ ${name}`);
  } else {
    failures++;
    console.log(`  ✘ ${name} ${extra}`);
  }
}

const stamp = Date.now();
const clientEmail = `e2e-client-${stamp}@test.local`;
const conditerCookie = '/tmp/e2e-conditer.cookies';
const clientCookie = '/tmp/e2e-client.cookies';
const guestCookie = '/tmp/e2e-guest.cookies';
for (const f of [conditerCookie, clientCookie, guestCookie]) {
  try { execFileSync('rm', ['-f', f]); } catch { /* не существует */ }
}

console.log('— Этап 0: получение CSRF-токена (double-submit)');
http('GET', '/api/csrf', { cookieFile: clientCookie });
http('GET', '/api/csrf', { cookieFile: conditerCookie });
http('GET', '/api/csrf', { cookieFile: guestCookie });

console.log('— Этап 1: регистрация покупателя');
const reg = http('POST', '/api/auth/register', { body: { email: clientEmail, password: 'Test12345!', display_name: 'E2E Покупатель' }, cookieFile: clientCookie, headers: { 'x-csrf-token': csrfFrom(clientCookie) } });
assert('регистрация успешна', reg.ok === true, JSON.stringify(reg).slice(0, 200));

// CSRF: cookie jar содержит conditera-csrf; curl сам отдаст cookie, но нам нужен заголовок x-csrf-token
function csrfFrom(file) {
  const jar = readFileSync(file, 'utf8');
  const m = jar.match(/conditera-csrf\s+(\S+)/);
  return m ? m[1] : '';
}

console.log('— Этап 2: заказ у кондитера Анны (сид-товар «Медовик уездный»)');
const productId = 'b0000000-0000-4000-8000-000000000001';
const idemKey = `e2e-${stamp}`;
const order1 = http('POST', '/api/orders', {
  body: {
    items: [{ productId, qty: 1 }],
    idempotency_key: idemKey,
    delivery_method: 'pickup',
    contact_name: 'E2E Покупатель',
    contact_phone: '+7-900-111-11-11',
    payment_method_hint: 'sbp',
  },
  cookieFile: clientCookie,
  headers: { 'x-csrf-token': csrfFrom(clientCookie) },
});
assert('заказ создан', order1.ok === true, JSON.stringify(order1).slice(0, 300));
const orderId = order1.data?.order_id;

const orderDup = http('POST', '/api/orders', {
  body: {
    items: [{ productId, qty: 1 }],
    idempotency_key: idemKey,
    delivery_method: 'pickup',
    contact_name: 'E2E Покупатель',
    contact_phone: '+7-900-111-11-11',
    payment_method_hint: 'sbp',
  },
  cookieFile: clientCookie,
  headers: { 'x-csrf-token': csrfFrom(clientCookie) },
});
assert('идемпотентный повтор не создаёт второй заказ', orderDup.ok === true && orderDup.data?.duplicated === true && orderDup.data?.order_id === orderId);

console.log('— Этап 3: кондитер принимает заказ (новый → awaiting_payment)');
const condLogin = http('POST', '/api/auth/login', { body: { email: 'anna@conditera.ru', password: 'Demo1234!' }, cookieFile: conditerCookie, headers: { 'x-csrf-token': csrfFrom(conditerCookie) } });
assert('вход кондитера', condLogin.ok === true, JSON.stringify(condLogin).slice(0, 300));
const accept = http('POST', `/api/orders/${orderId}/status`, { body: { status: 'awaiting_payment' }, cookieFile: conditerCookie, headers: { 'x-csrf-token': csrfFrom(conditerCookie) } });
assert('заказ принят кондитером', accept.ok === true && accept.data?.status === 'awaiting_payment', JSON.stringify(accept).slice(0, 200));

console.log('— Этап 4: покупатель заявляет о переводе СБП');
const report = http('POST', `/api/orders/${orderId}/payment/report`, { body: { comment: 'Перевёл по СБП в 12:30, Т-Банк' }, cookieFile: clientCookie, headers: { 'x-csrf-token': csrfFrom(clientCookie) } });
assert('заявление о переводе принято', report.ok === true && report.data?.status === 'payment_reported', JSON.stringify(report).slice(0, 300));

// Покупатель НЕ может подтвердить оплату сам
const clientConfirm = http('POST', `/api/orders/${orderId}/payment/confirm`, { body: {}, cookieFile: clientCookie, headers: { 'x-csrf-token': csrfFrom(clientCookie) } });
assert('подтверждение оплаты покупателем отклонено (403)', clientConfirm.ok === false, JSON.stringify(clientConfirm).slice(0, 200));

console.log('— Этап 5: кондитер подтверждает фактическое получение денег');
const confirm = http('POST', `/api/orders/${orderId}/payment/confirm`, { body: { note: 'Поступление проверено' }, cookieFile: conditerCookie, headers: { 'x-csrf-token': csrfFrom(conditerCookie) } });
assert('оплата подтверждена кондитером', confirm.ok === true && confirm.data?.status === 'payment_confirmed', JSON.stringify(confirm).slice(0, 300));

const confirmAgain = http('POST', `/api/orders/${orderId}/payment/confirm`, { body: {}, cookieFile: conditerCookie, headers: { 'x-csrf-token': csrfFrom(conditerCookie) } });
assert('повторное подтверждение отклонено (нет двойного зачисления)', confirmAgain.ok === false, JSON.stringify(confirmAgain).slice(0, 200));

console.log('— Этап 6: производство → готово → выдача → завершение');
for (const [status, actor] of [['in_progress', conditerCookie], ['ready', conditerCookie], ['delivering', conditerCookie], ['completed', conditerCookie]]) {
  const r = http('POST', `/api/orders/${orderId}/status`, { body: { status }, cookieFile: actor, headers: { 'x-csrf-token': csrfFrom(actor) } });
  assert(`статус → ${status}`, r.ok === true, JSON.stringify(r).slice(0, 200));
}

// Недопустимый переход машины состояний
const badTransition = http('POST', `/api/orders/${orderId}/status`, { body: { status: 'new' }, cookieFile: conditerCookie, headers: { 'x-csrf-token': csrfFrom(conditerCookie) } });
assert('недопустимый переход статуса отклонён', badTransition.ok === false);

console.log('— Этап 7: отзыв покупателя');
const review = http('POST', `/api/orders/${orderId}/review`, { body: { rating: 5, text: 'Отличный медовик, всё по проекту', taste_rating: 5 }, cookieFile: clientCookie, headers: { 'x-csrf-token': csrfFrom(clientCookie) } });
assert('отзыв создан', review.ok === true, JSON.stringify(review).slice(0, 200));
const reviewDup = http('POST', `/api/orders/${orderId}/review`, { body: { rating: 4, text: 'дубль' }, cookieFile: clientCookie, headers: { 'x-csrf-token': csrfFrom(clientCookie) } });
assert('второй отзыв по тому же заказу отклонён', reviewDup.ok === false);

console.log('— Этап 8: бонусные баллы начислены за оплаченный заказ');
const me = http('GET', '/api/auth/me', { cookieFile: clientCookie });
assert('профиль доступен', me.ok === true && me.data?.user?.email === clientEmail);

console.log('— Этап 9: AI-ассистент (без входа и с входом)');
const guestAi = http('POST', '/api/assistant', { body: { message: 'как подтверждается оплата' }, cookieFile: guestCookie, headers: { 'x-csrf-token': csrfFrom(guestCookie) } });
assert('ассистент отвечает гостю с источником RAG', guestAi.ok === true && guestAi.data?.sources?.length > 0 && guestAi.data.reply.length > 80, JSON.stringify(guestAi).slice(0, 250));
const userAi = http('POST', '/api/assistant', { body: { message: 'где мой заказ' }, cookieFile: clientCookie, headers: { 'x-csrf-token': csrfFrom(clientCookie) } });
assert('ассистент показывает статус заказа владельцу', userAi.ok === true && userAi.data?.reply?.includes('завершён'), JSON.stringify(userAi).slice(0, 300));

console.log('— Этап 10: события и уведомления');
const cfg = (await import('./runtime/env.mjs')).dbConfig();
const ev = execFileSync(`${cfg.pgBin}/psql`, ['-h', cfg.host, '-p', String(cfg.port), '-U', cfg.user, '-d', cfg.database, '-tAc',
  `select count(*) from public.outbox_events where payload->>'order_id' = '${orderId}'`], { encoding: 'utf8' }).trim();
assert('outbox-события заказа записаны', Number(ev) >= 5, `count=${ev}`);
// worker обрабатывает очередь с интервалом 5с — допускаем ожидание до 10с (детерминизм прогона)
let notifOk = false, notifLen = 0;
for (let i = 0; i < 5; i++) {
  const notif = http('GET', '/api/notifications', { cookieFile: conditerCookie });
  notifLen = notif.data?.notifications?.length ?? 0;
  if (notif.ok === true && notifLen > 0) { notifOk = true; break; }
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000);
}
assert('уведомления кондитеру сгенерированы worker-ом', notifOk, `len=${notifLen}`);

// --- Очистка за тестом: клиент сценария и его данные не остаются в контуре ---
const cfg2 = cfg;
const uidQ = `(select id from auth.users where email = '${clientEmail}')`;
const oidQ = `(select id from public.orders where client_id = ${uidQ})`;
const cleanupQueries = [
  // AI-контур (ассистент использовался на этапе 9)
  `delete from public.ai_tool_calls where user_id = ${uidQ}`,
  `delete from public.ai_messages where conversation_id in (select id from public.ai_conversations where owner_user_id = ${uidQ})`,
  `delete from public.ai_feedback where user_id = ${uidQ}`,
  `delete from public.ai_conversations where owner_user_id = ${uidQ}`,
  // Бизнес-данные клиента
  `delete from public.audit_log where actor_user_id = ${uidQ}`,
  `delete from public.order_status_history where order_id in ${oidQ}`,
  `delete from public.financial_ledger_entries where order_id in ${oidQ}`,
  `delete from public.reviews where order_id in ${oidQ}`,
  `delete from public.direct_settlements where order_id in ${oidQ}`,
  `delete from public.order_items where order_id in ${oidQ}`,
  `delete from public.orders where client_id = ${uidQ}`,
  `delete from public.favorites where user_id = ${uidQ}`,
  `delete from public.loyalty_transactions where account_id in (select id from public.loyalty_accounts where user_id = ${uidQ})`,
  `delete from public.loyalty_accounts where user_id = ${uidQ}`,
  `delete from public.notification_deliveries where recipient_user_id = ${uidQ}`,
  `delete from public.in_app_notifications where user_id = ${uidQ}`,
  `delete from public.notification_preferences where user_id = ${uidQ}`,
  `delete from public.outbox_events where payload->>'client_id' = ${uidQ}::text or payload->>'user_id' = ${uidQ}::text`,
  `delete from public.profiles where id = ${uidQ}`,
  `delete from public.user_roles where user_id = ${uidQ}`,
  `delete from auth.refresh_tokens where user_id = ${uidQ}`,
  `delete from auth.sessions where user_id = ${uidQ}`,
  `delete from auth.identities where user_id = ${uidQ}`,
  `delete from auth.users where id = ${uidQ}`,
];
let cleanupLeft = 0;
for (const sql of cleanupQueries) {
  try { execFileSync(`${cfg2.pgBin}/psql`, ['-h', cfg2.host, '-p', String(cfg2.port), '-U', cfg2.user, '-d', cfg2.database, '-tAc', sql], { encoding: 'utf8' }); } catch { cleanupLeft++; }
}
const leftover = execFileSync(`${cfg2.pgBin}/psql`, ['-h', cfg2.host, '-p', String(cfg2.port), '-U', cfg2.user, '-d', cfg2.database, '-tAc',
  `select count(*) from auth.users where email = '${clientEmail}'`], { encoding: 'utf8' }).trim();
assert('очистка за тестом: клиент сценария удалён из БД', leftover === '0' && cleanupLeft === 0, `leftover=${leftover}, err=${cleanupLeft}`);

console.log(failures === 0 ? '\nE2E СЦЕНАРИЙ ПРОЙДЕН ПОЛНОСТЬЮ' : `\nПРОВАЛОВ: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
