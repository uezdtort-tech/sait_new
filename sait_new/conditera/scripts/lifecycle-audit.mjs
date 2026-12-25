// Аудит полного жизненного цикла заказа (ТЗ «Блок 4», 17 этапов) через реальный API обеих сторон
// с проверкой фактического состояния в PostgreSQL на каждом шаге и уведомлениями через outbox-worker.
// В конце — сводка этапов; следы прогона удаляются (demo-БД остаётся чистой).
// Usage: node scripts/lifecycle-audit.mjs  (BASE_URL из окружения; worker должен быть запущен)
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
let failures = 0;
const rows = [];
const ok = (m) => { rows.push(['✓', m]); };
const bad = (m) => { rows.push(['✗', m]); failures += 1; };
const check = (cond, stage, detail) => (cond ? ok(`${stage}: ${detail}`) : bad(`${stage}: ${detail}`));

const env = {};
for (const line of readFileSync(resolve(import.meta.dirname, '..', '.env.local'), 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m) env[m[1]] = m[2];
}

const pg = async (sql, params = []) => {
  const c = new Client({ connectionString: `postgresql://postgres@${env.PGHOST || '127.0.0.1'}:${env.PGPORT || 5432}/${env.PGDATABASE || 'conditera'}` });
  await c.connect();
  const r = await c.query(sql, params);
  await c.end();
  return r.rows;
};

function jarFrom(setCookies) {
  const jar = new Map();
  for (const s of setCookies) {
    const [pair] = s.split(';');
    const idx = pair.indexOf('=');
    if (idx > 0) jar.set(pair.slice(0, idx), pair.slice(idx + 1));
  }
  return jar;
}

async function login(email) {
  const r = await fetch(`${BASE}/api/csrf`, { headers: { Origin: BASE } });
  const jar = jarFrom(r.headers.getSetCookie?.() ?? []);
  const lr = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; '), origin: BASE, 'x-csrf-token': jar.get('conditera-csrf') },
    body: JSON.stringify({ email, password: 'Demo1234!' }),
  });
  if (!lr.ok) throw new Error(`login ${email} failed: ${lr.status}`);
  for (const s of lr.headers.getSetCookie?.() ?? []) {
    const [pair] = s.split(';');
    const idx = pair.indexOf('=');
    if (idx > 0) jar.set(pair.slice(0, idx), pair.slice(idx + 1));
  }
  return { cookie: [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; '), csrf: jar.get('conditera-csrf') };
}

async function api(s, method, path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie: s.cookie, origin: BASE, 'x-csrf-token': s.csrf },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, body: await r.json().catch(() => null) };
}

async function main() {
  const client = await login('client@conditera.ru');

  // 1. Желание покупателя
  const wish = await api(client, 'POST', '/api/wish/match', { text: 'Мастер-класс по декору торта для компании из 6 человек, нужен кондитер с выездом', budget_rub: '5000' });
  const wishId = wish.body?.data?.wish_id ?? null;
  check(wish.body?.ok === true && Boolean(wishId), '1. Желание', `сохранено в wishes (id=${String(wishId).slice(0, 8)})`);

  // 2. Подбор товаров и услуг
  const products = wish.body?.data?.products ?? [];
  const services = wish.body?.data?.services ?? [];
  check(products.length > 0 || services.length > 0, '2. Подбор', `вариантов: изделий ${products.length}, услуг ${services.length}`);

  // 3. Выбор исполнителя: берём УСЛУГУ из подбора (путь согласования — ТЗ §11) и логинимся её владельцем
  const pick = services[0] ?? null;
  const picked = pick ? (await pg("select p.id, p.title, p.kind, u.id conditer_id, u.email conditer_email from public.products p join public.profiles pr on pr.id = p.conditer_id join auth.users u on u.id = pr.id where p.id = $1", [pick.id]))[0] : null;
  check(Boolean(picked?.conditer_id) && picked?.kind === 'service', '3. Исполнитель', pick ? `услуга «${picked?.title}» → исполнитель ${picked?.conditer_email}` : 'нет услуги в подборе — подберём из каталога');

  // — заявка на услугу (основа цикла согласования) —
  let servicePick = picked;
  if (!servicePick || servicePick.kind !== 'service') {
    servicePick = (await pg("select p.id, p.title, u.id conditer_id, u.email conditer_email from public.products p join public.profiles pr on pr.id = p.conditer_id join auth.users u on u.id = pr.id where p.kind='service' and p.is_active and p.moderation_state='approved' limit 1"))[0];
    check(Boolean(servicePick), '2-3. Фолбэк подбора', servicePick ? `услуга «${servicePick.title}»` : 'услуг нет в каталоге');
  }
  const conditer = await login(servicePick.conditer_email);
  const created = await api(client, 'POST', '/api/orders/service', {
    product_id: servicePick.id,
    wish: 'Мастер-класс по декору торта для компании из 6 человек, нужен выезд кондитера',
    contact_name: 'Аудит Lifecycle',
    contact_phone: '+7 000 000-00-00',
    delivery_method: 'pickup',
    idempotency_key: `lifecycle-${crypto.randomUUID()}`,
  });
  if (!created.body?.ok) throw new Error(`service order create failed: ${JSON.stringify(created.body)}`);
  const orderId = created.body.data.order_id;
  const orderRow = (await pg('select status, total_minor, client_id, conditer_id from public.orders where id = $1', [orderId]))[0];
  check(orderRow.status === 'requested', 'Заявка создана', `заказ (kind=service) → ${orderRow.status}`);

  // 4. Предложение исполнителя
  const propose = await api(conditer, 'POST', `/api/orders/${orderId}/negotiate`, {
    price_rub: '4500',
    terms: 'Состав услуги: мастер-класс 2 часа, декор торта, инструменты и ингредиенты включены',
    lead_note: 'Дата: по согласованию, свободные слоты в течение 14 дней',
    message: 'Проведём мастер-класс с выездом, фото работ в профиле.',
  });
  const proposalRow = (await pg("select id, price_minor, terms, lead_note, status from public.order_proposals where order_id = $1 order by created_at desc limit 1", [orderId]))[0];
  check(propose.body?.ok === true && Boolean(proposalRow?.id), '4. Предложение', `order_proposals (status=${proposalRow?.status}, цена=${Number(proposalRow?.price_minor) / 100} ₽)`);

  // 5. Согласование состава
  check(/Состав/.test(proposalRow?.terms ?? ''), '5. Состав', 'термины предложения содержат состав услуги');

  // 6. Согласование стоимости
  check(Number(proposalRow?.price_minor) === 450000, '6. Стоимость', `предложение ${Number(proposalRow?.price_minor) / 100} ₽ зафиксировано`);

  // 7. Согласование срока
  check(Boolean(proposalRow?.lead_note), '7. Срок', `срок: «${proposalRow?.lead_note}»`);

  // 8. Подтверждение заказа покупателем (принять предложение)
  const accept = await api(client, 'POST', `/api/orders/${orderId}/proposal/decision`, { action: 'accept', proposal_id: proposalRow.id });
  const st8 = (await pg('select status, total_minor from public.orders where id = $1', [orderId]))[0];
  check(accept.body?.ok === true && ['confirmed', 'awaiting_payment'].includes(st8.status), '8. Подтверждение заказа', `заказ → ${st8.status}, сумма ${Number(st8.total_minor) / 100} ₽`);

  // 9. Прямой расчёт покупателя с исполнителем (заявление о переводе, платформа деньги не хранит)
  const report = await api(client, 'POST', `/api/orders/${orderId}/payment/report`, { comment: 'СБП перевод исполнителю, аудит-прогон' });
  const settle = (await pg('select status, amount_minor, payer_id, payee_id from public.direct_settlements where order_id = $1', [orderId]))[0];
  check(report.body?.ok === true && settle?.status === 'reported' && settle.payer_id === orderRow.client_id && settle.payee_id === orderRow.conditer_id, '9. Заявление о переводе', `direct_settlements=${settle?.status}, сумма=${Number(settle?.amount_minor) / 100} ₽`);

  // 10. Подтверждение фактического поступления денег исполнителем
  const confirm = await api(conditer, 'POST', `/api/orders/${orderId}/payment/confirm`, { note: 'поступление проверено (аудит)' });
  const st10 = (await pg("select (select status from public.orders where id=$1) os, (select status from public.direct_settlements where order_id=$1) ds", [orderId]))[0];
  check(confirm.body?.ok === true && st10.os === 'payment_confirmed' && st10.ds === 'confirmed', '10. Поступление подтверждено', `заказ=${st10.os}, расчёт=${st10.ds}`);

  // 11. Начало производства
  const inProgress = await api(conditer, 'POST', `/api/orders/${orderId}/status`, { status: 'in_progress', note: 'производство началось' });
  const st11 = (await pg('select status from public.orders where id = $1', [orderId]))[0];
  check(inProgress.body?.ok === true && st11.status === 'in_progress', '11. Производство', `заказ → ${st11.status}`);

  // 12. Производственный статус (готово) + 13. Фотография готового изделия.
  // Фото — только собственные загрузки (POST /api/upload → /api/media/<id>); внешние ссылки
  // сервер отбрасывает — честная защита от подмены фотографий.
  const PNG_1PX = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const form = new FormData();
  form.append('file', new Blob([PNG_1PX], { type: 'image/png' }), 'audit-ready.png');
  const up = await fetch(`${BASE}/api/upload`, {
    method: 'POST',
    headers: { cookie: conditer.cookie, origin: BASE, 'x-csrf-token': conditer.csrf },
    body: form,
  });
  const upBody = await up.json().catch(() => null);
  const photoUrl = upBody?.data?.url ?? null;
  const ready = await api(conditer, 'POST', `/api/orders/${orderId}/status`, {
    status: 'ready',
    note: 'изделие готово',
    fulfilment_photos: photoUrl ? [{ url: photoUrl, alt: 'Готовое изделие (аудит)' }] : [],
  });
  const st13 = (await pg('select status, fulfilment_photos from public.orders where id = $1', [orderId]))[0];
  check(upBody?.ok === true && Boolean(photoUrl) && ready.body?.ok === true && st13.status === 'ready' && (st13.fulfilment_photos ?? []).length > 0, '12-13. Статус готово + фото', `загрузка=${photoUrl ?? 'ОТКАЗ'}, заказ=${st13.status}, фото=${(st13.fulfilment_photos ?? []).length}`);

  // 14. Уведомление покупателя (outbox-worker, in-app)
  await new Promise((r) => setTimeout(r, 8000)); // интервал worker 5 с + запас
  const notif = (await pg(
    "select title, body from public.in_app_notifications where user_id = $1 and (title ilike '%готов%' or body ilike '%готов%' or body ilike '%заказ%') order by created_at desc limit 1",
    [orderRow.client_id]
  ))[0];
  check(Boolean(notif), '14. Уведомление покупателя', notif ? `«${String(notif.title).slice(0, 50)}»` : 'нет уведомления (worker?)');

  // 15. Передача изделия покупателю
  const delivering = await api(conditer, 'POST', `/api/orders/${orderId}/status`, { status: 'delivering', note: 'передано покупателю' });
  check(delivering.body?.ok === true, '15. Передача', `заказ → delivering`);

  // 16. Подтверждение получения покупателем
  const complete = await api(client, 'POST', `/api/orders/${orderId}/status`, { status: 'completed', note: 'получено, всё отлично' });
  const st16 = (await pg('select status, completed_at from public.orders where id = $1', [orderId]))[0];
  check(complete.body?.ok === true && st16.status === 'completed', '16. Получение подтверждено', `заказ → completed`);

  // 17. Отзыв покупателя
  const review = await api(client, 'POST', `/api/orders/${orderId}/review`, { rating: 5, text: 'Аудит: услуга точно как в описании, срок соблюдён.', taste_rating: 5, appearance_rating: 5, communication_rating: 5, delivery_rating: 5 });
  const reviewRow = (await pg('select rating, text from public.reviews where order_id = $1', [orderId]))[0];
  check(review.body?.ok === true && reviewRow?.rating === 5, '17. Отзыв', `reviews (rating=${reviewRow?.rating})`);

  // История переходов — один источник истины по этапам (печатаем ДО cleanup)
  const hist = (await pg('select from_status, to_status from public.order_status_history where order_id = $1 order by created_at', [orderId]))
    .map((h) => `${h.from_status || '∅'}→${h.to_status}`).join(', ');
  ok(`История переходов: ${hist}`);

  // ---- Cleanup: удаляем следы прогона ----
  try {
    await pg('delete from public.reviews where order_id = $1', [orderId]);
    await pg('delete from public.order_proposals where order_id = $1', [orderId]);
    await pg('delete from public.direct_settlements where order_id = $1', [orderId]);
    await pg('delete from public.order_status_history where order_id = $1', [orderId]);
    await pg('delete from public.financial_ledger_entries where order_id = $1', [orderId]);
    await pg('delete from public.loyalty_transactions where order_id = $1', [orderId]);
    await pg('delete from public.orders where id = $1', [orderId]);
    if (wishId) await pg('delete from public.wishes where id = $1', [wishId]);
    const left = (await pg('select count(*)::int n from public.orders where id = $1', [orderId]))[0];
    check(left.n === 0, 'Cleanup', 'следы прогона удалены (заказ, предложение, расчёт, история, отзыв, желание)');
  } catch (e) {
    bad(`Cleanup: ${String(e.message).slice(0, 80)}`);
  }

  console.log('\n=== АУДИТ ЖИЗНЕННОГО ЦИКЛА ЗАКАЗА (17 этапов) ===');
  for (const [mark, text] of rows) console.log(`  ${mark} ${text}`);
  console.log(failures === 0 ? '[lifecycle-audit] ВСЕ ЭТАПЫ ПОДТВЕРЖДЕНЫ' : `[lifecycle-audit] ПРОВАЛОВ: ${failures}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error('[lifecycle-audit] crash:', e.message); process.exit(1); });
