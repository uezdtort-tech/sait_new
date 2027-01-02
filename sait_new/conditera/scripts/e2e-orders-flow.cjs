// Минимальный производственный сценарий Conditera (Этап 3) — реальный e2e двух ролей:
// покупатель: каталог → корзина → оформление заказа (new);
// кондитер: принятие (awaiting_payment); покупатель: заявление о переводе (payment_reported —
// заявление, платформа деньги не проверяет и не хранит); кондитер: подтверждение получения
// оплаты (payment_confirmed) → производство (in_progress) → Готов с фотографией изделия
// (fulfilment_photos) → передача (delivering) → завершение (completed); покупатель: отзыв.
// Проверяется фактическая БД: статусы, fulfilment_photos, review. Cleanup после прогона.
const { chromium } = require('playwright');
const { Client } = require('pg');

const BASE = process.env.BASE || 'http://127.0.0.1:3000';
const OUT = '/tmp/e2e-orders-flow';
require('fs').mkdirSync(OUT, { recursive: true });
let failures = 0;
const check = (c, m) => (c ? console.log(`  ✓ ${m}`) : (console.error(`  ✗ ${m}`), failures += 1));

const env = {};
for (const line of require('fs').readFileSync(require('path').resolve(__dirname, '..', '.env.local'), 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m) env[m[1]] = m[2];
}
for (const [k, v] of Object.entries(process.env)) { if (/^[A-Z0-9_]+$/.test(k) && v) env[k] = v; } // process env старше .env.local (staging/CI-направление)
const pg = (sql, args) => {
  const c = new Client({ connectionString: `postgresql://${env.PGSUPERUSER || 'postgres'}@${env.PGHOST || '127.0.0.1'}:${env.PGPORT || 5432}/${env.PGDATABASE || 'conditera'}` });
  return c.connect().then(() => c.query(sql, args)).finally(() => c.end());
};

async function login(page, email) {
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Войти', exact: true }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.waitFor({ state: 'visible', timeout: 8000 });
  await dlg.locator('#auth-email').fill(email);
  await dlg.locator('#auth-password').fill('Demo1234!');
  await dlg.getByRole('button', { name: 'Войти', exact: true }).click();
  await page.waitForURL(/\/cabinet/, { timeout: 15000 });
}

async function main() {
  // Чистим следы прошлых прогонов сценария (идемпотентность)
  await pg(`delete from public.reviews where order_id in (select id from public.orders where comment like '%e2e-flow%')`);
  await pg(`delete from public.financial_ledger_entries where order_id in (select id from public.orders where comment like '%e2e-flow%')`);
  await pg(`delete from public.in_app_notifications where link like '%/orders/%' and link in (select '/orders/'||id::text from public.orders where comment like '%e2e-flow%')`);
  await pg(`delete from public.order_status_history where order_id in (select id from public.orders where comment like '%e2e-flow%')`);
  await pg(`delete from public.order_items where order_id in (select id from public.orders where comment like '%e2e-flow%')`);
  await pg(`delete from public.outbox_events where event_type='order.status_changed' and payload->>'order_id' in (select id::text from public.orders where comment like '%e2e-flow%')`);
  await pg(`delete from public.orders where comment like '%e2e-flow%'`);

  // Товар кондитера anna (kind='good', одобрен, активен)
  const product = (await pg(
    `select p.id, p.slug, p.title from public.products p join public.profiles pr on pr.id = p.conditer_id
     join auth.users u on u.id = pr.id where u.email = 'anna@conditera.ru' and p.kind = 'good' and p.is_active and p.moderation_state = 'approved' limit 1`
  )).rows[0];
  if (!product) { console.error('  ✗ нет одобренного товара кондитера anna'); process.exit(1); }

  const browser = await chromium.launch();
  const clientCtx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const condCtx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const client = await clientCtx.newPage();
  const cond = await condCtx.newPage();

  console.log('--- 1. Покупатель: каталог → карточка → корзина → оформление заказа ---');
  await login(client, 'client@conditera.ru');
  await client.goto(`${BASE}/product/${encodeURIComponent(product.slug)}`, { waitUntil: 'domcontentloaded' });
  await client.getByRole('button', { name: /В корзину/ }).first().click();
  await client.waitForTimeout(600);
  await client.goto(`${BASE}/checkout`, { waitUntil: 'domcontentloaded' });
  check(await client.getByRole('button', { name: 'Оформить заказ' }).isVisible().catch(() => false), 'checkout открыт с товаром в корзине');
  await client.locator('#cn').fill('Мария Петрова');
  await client.locator('#cp').fill('+7 900 000-00-01');
  await client.locator('#cc').fill('Торт на юбилей мамы,decorate аккуратно. e2e-flow-marker');
  await client.getByRole('button', { name: 'Оформить заказ' }).click();
  await client.waitForURL(/\/cabinet/, { timeout: 20000 });
  await client.waitForTimeout(1200);
  const dbOrder = (await pg(`select id, status from public.orders where comment like '%e2e-flow%' order by created_at desc limit 1`)).rows[0];
  check(!!dbOrder?.id && dbOrder.status === 'new', `заказ создан в БД (status=${dbOrder?.status})`);
  await client.screenshot({ path: `${OUT}/01-order-new-client.png`, fullPage: true });

  console.log('--- 2. Кондитер: принимает заказ (awaiting_payment) ---');
  await login(cond, 'anna@conditera.ru');
  await cond.goto(`${BASE}/cabinet`, { waitUntil: 'domcontentloaded' });
  await cond.getByText(dbOrder.id.slice(0, 8)).first().waitFor({ timeout: 15000 });
  const condCard = cond.locator('article', { hasText: dbOrder.id.slice(0, 8) });
  await condCard.getByRole('button', { name: /Принять заказ/ }).click();
  await cond.waitForTimeout(1500);
  const st2 = (await pg(`select status from public.orders where id = $1`, [dbOrder.id])).rows[0].status;
  check(st2 === 'awaiting_payment', `кондитер принял заказ (status=${st2})`);

  console.log('--- 3. Покупатель: заявление о переводе (payment_reported) ---');
  await client.goto(`${BASE}/cabinet`, { waitUntil: 'domcontentloaded' });
  const clientCard = client.locator('article', { hasText: dbOrder.id.slice(0, 8) });
  await clientCard.getByLabel('Комментарий к переводу').fill('Перевела по СБП в 14:05, сумма совпадает');
  await clientCard.getByRole('button', { name: /Я оплатил/ }).click();
  await client.waitForTimeout(1500);
  const st3 = (await pg(`select status from public.orders where id = $1`, [dbOrder.id])).rows[0].status;
  check(st3 === 'payment_reported', `покупатель заявил перевод (status=${st3})`);

  console.log('--- 4. Кондитер: подтверждение оплаты → производство ---');
  await cond.goto(`${BASE}/cabinet`, { waitUntil: 'domcontentloaded' });
  const condCard2 = cond.locator('article', { hasText: dbOrder.id.slice(0, 8) });
  await condCard2.getByRole('button', { name: /Подтверждаю получение оплаты/ }).click();
  await cond.waitForTimeout(1500);
  const st4a = (await pg(`select status from public.orders where id = $1`, [dbOrder.id])).rows[0].status;
  check(st4a === 'payment_confirmed', `оплата подтверждена кондитером (status=${st4a})`);
  await cond.reload({ waitUntil: 'domcontentloaded' });
  const condCard2b = cond.locator('article', { hasText: dbOrder.id.slice(0, 8) });
  await condCard2b.getByRole('button', { name: /Начать производство/ }).click();
  await cond.waitForTimeout(1500);
  const st4 = (await pg(`select status from public.orders where id = $1`, [dbOrder.id])).rows[0].status;
  check(st4 === 'in_progress', `производство начато (status=${st4})`);

  console.log('--- 5. Кондитер: готово + фотография изделия ---');
  await cond.goto(`${BASE}/cabinet`, { waitUntil: 'domcontentloaded' });
  const condCard3 = cond.locator('article', { hasText: dbOrder.id.slice(0, 8) });
  const fpInput = condCard3.locator(`#fp-${dbOrder.id}`);
  const photoPath = '/tmp/cake-result.png';
  if (!require('fs').existsSync(photoPath)) {
    require('fs').copyFileSync(require('path').resolve(__dirname, '..', 'public', 'images', 'p-mk.jpg'), photoPath);
  }
  await fpInput.setInputFiles(photoPath);
  await cond.waitForTimeout(1500);
  const ph = (await pg(`select fulfilment_photos from public.orders where id = $1`, [dbOrder.id])).rows[0];
  check((ph?.fulfilment_photos ?? []).length === 0, 'фото пока в локальном состоянии (в БД на переходе «Готов»)');
  await condCard3.getByRole('button', { name: /Изделие готово/ }).click();
  await cond.waitForTimeout(1500);
  const st5 = (await pg(`select status, fulfilment_photos from public.orders where id = $1`, [dbOrder.id])).rows[0];
  check(st5.status === 'ready' && (st5.fulfilment_photos ?? []).length > 0, `заказ «Готов» с фото (${(st5.fulfilment_photos ?? []).length} шт.)`);
  await cond.screenshot({ path: `${OUT}/02-ready-conditer.png`, fullPage: true });

  console.log('--- 6. Покупатель видит фото готового изделия ---');
  await client.goto(`${BASE}/cabinet`, { waitUntil: 'domcontentloaded' });
  const clientCard2 = client.locator('article', { hasText: dbOrder.id.slice(0, 8) });
  const photoVisible = await clientCard2.getByText('Фото готового изделия от кондитера').isVisible().catch(() => false);
  check(photoVisible, 'блок «Фото готового изделия» виден покупателю');
  await client.screenshot({ path: `${OUT}/03-ready-client-photos.png`, fullPage: true });

  console.log('--- 7. Передача и завершение ---');
  await cond.goto(`${BASE}/cabinet`, { waitUntil: 'domcontentloaded' });
  await cond.locator('article', { hasText: dbOrder.id.slice(0, 8) }).getByRole('button', { name: /Передать в доставку/ }).click();
  await cond.waitForTimeout(1500);
  const st7a = (await pg(`select status from public.orders where id = $1`, [dbOrder.id])).rows[0].status;
  check(st7a === 'delivering', `передача (status=${st7a})`);
  await cond.reload({ waitUntil: 'domcontentloaded' });
  await cond.getByRole('button', { name: /Подтвердить передачу покупателю/ }).click();
  await cond.waitForTimeout(1500);
  const st7 = (await pg(`select status, completed_at from public.orders where id = $1`, [dbOrder.id])).rows[0];
  check(st7.status === 'completed' && !!st7.completed_at, `заказ завершён (completed_at=${!!st7.completed_at})`);

  console.log('--- 8. Покупатель: отзыв после завершения ---');
  await client.goto(`${BASE}/cabinet`, { waitUntil: 'domcontentloaded' });
  await client.locator('article', { hasText: dbOrder.id.slice(0, 8) }).getByRole('button', { name: /Оставить отзыв/ }).click();
  await client.getByRole('radio', { name: 'Оценка 5' }).click();
  await client.getByLabel('Текст отзыва').fill('Торт великолепный, фото готового изделия честно показало результат. e2e-flow');
  await client.getByRole('button', { name: /Опубликовать отзыв/ }).click();
  await client.waitForTimeout(1500);
  const rev = (await pg(`select r.rating, r.moderation_state from public.reviews r where r.order_id = $1`, [dbOrder.id])).rows[0];
  check(!!rev && rev.rating === 5, `отзыв создан (rating=${rev?.rating ?? '—'}, moderation=${rev?.moderation_state ?? '—'})`);
  await client.screenshot({ path: `${OUT}/04-completed-review.png`, fullPage: true });

  // История статусов — полная цепочка производственного сценария
  const hist = (await pg(`select from_status||'→'||to_status as t from public.order_status_history where order_id = $1 order by created_at`, [dbOrder.id])).rows.map((r) => r.t).join(', ');
  check(hist.includes('new→awaiting_payment') && hist.includes('in_progress→ready') && hist.includes('delivering→completed'), `история: ${hist}`);

  await browser.close();

  console.log('--- cleanup ---');
  await pg(`delete from public.reviews where order_id = $1`, [dbOrder.id]);
  await pg(`delete from public.financial_ledger_entries where order_id = $1`, [dbOrder.id]);
  await pg(`delete from public.chat_threads where order_id = $1`, [dbOrder.id]);
  await pg(`delete from public.event_plan_items where order_id = $1`, [dbOrder.id]);
  await pg(`delete from public.warehouse_ops where order_id = $1`, [dbOrder.id]);
  await pg(`delete from public.escrow_holds where order_id = $1`, [dbOrder.id]);
  await pg(`delete from public.in_app_notifications where link like $1`, [`%/orders/${dbOrder.id}%`]);
  await pg(`delete from public.order_status_history where order_id = $1`, [dbOrder.id]);
  await pg(`delete from public.outbox_events where event_type='order.status_changed' and payload->>'order_id' = $1`, [dbOrder.id]);
  await pg(`delete from public.audit_log where target_id = $1`, [dbOrder.id]);
  await pg(`delete from public.order_items where order_id = $1`, [dbOrder.id]);
  await pg(`delete from public.orders where id = $1`, [dbOrder.id]);
  await pg(`delete from public.media where owner_id = (select id from auth.users where email='anna@conditera.ru') and filename = 'cake-result.png'`);
  console.log('  ✓ следы прогона удалены');

  console.log(failures ? `[e2e-orders-flow] ЕСТЬ ОШИБКИ: ${failures}` : '[e2e-orders-flow] ПОЛНЫЙ СЦЕНАРИЙ ПРОЙДЕН');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error('[FAIL] crash:', e?.message ?? e); process.exit(1); });
