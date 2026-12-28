// Визуальная и функциональная проверка (§5 задания): реальные страницы, действия, БД.
// Самодостаточна: создаёт своего покупателя и заказ до completed, в конце удаляет за собой.
const { chromium } = require('playwright');
const { Client } = require('pg');

const BASE = process.env.BASE || 'http://127.0.0.1:3000';
const OUT = '/home/z/my-project/download/preview';
const EMAIL = 'vis-eco@conditera.ru';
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
    body: JSON.stringify({ email, password: 'VisEco2026!', display_name: name, role: 'client' }),
  });
  const b = await res.json();
  if (!b.ok) throw new Error(`register ${email}: ${b.error?.message}`);
  return /conditera-access=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')?.[1] ?? '';
}
async function loginApi(email, password) {
  const csrf = await getCsrf();
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: `conditera-csrf=${csrf}`, 'x-csrf-token': csrf },
    body: JSON.stringify({ email, password }),
  });
  const b = await res.json();
  if (!b.ok) throw new Error(`login ${email}: ${b.error?.message}`);
  return /conditera-access=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')?.[1] ?? '';
}
function api(access, csrf, method, path, body) {
  return fetch(`${BASE}${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie: `conditera-access=${access}; conditera-csrf=${csrf}`, 'x-csrf-token': csrf },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
async function cleanup() {
  const pg = new Client({ connectionString: (`postgresql://postgres:${process.env.PGPASSWORD || 'postgres'}@${process.env.PGHOST || '127.0.0.1'}:${process.env.PGPORT || 5432}/${process.env.PGDATABASE || 'conditera'}`) });
  await pg.connect();
  const uid = (await pg.query(`select id from auth.users where email = $1`, [EMAIL])).rows[0]?.id;
  if (uid) {
    const orderIds = (await pg.query(`select id from public.orders where client_id = $1`, [uid])).rows.map((r) => r.id);
    for (const oid of orderIds) {
      await pg.query(`delete from public.eco_events where order_id = $1`, [oid]);
      await pg.query(`delete from public.chat_messages where thread_id in (select id from public.chat_threads where order_id = $1)`, [oid]);
      await pg.query(`delete from public.chat_threads where order_id = $1`, [oid]);
    }
    for (const t of ['order_disputes', 'order_items', 'order_status_history', 'direct_settlements']) {
      await pg.query(`delete from public.${t} where order_id in (select id from public.orders where client_id = $1)`, [uid]);
    }
    await pg.query(`delete from public.orders where client_id = $1`, [uid]);
    await pg.query(`delete from public.notification_deliveries where recipient_user_id = $1`, [uid]);
    await pg.query(`delete from public.notification_preferences where user_id = $1`, [uid]);
    await pg.query(`delete from public.in_app_notifications where user_id = $1`, [uid]);
    await pg.query(`delete from public.loyalty_accounts where user_id = $1`, [uid]);
    await pg.query(`delete from public.audit_log where actor_user_id = $1`, [uid]);
    await pg.query(`delete from public.user_roles where user_id = $1`, [uid]);
    await pg.query(`delete from public.profiles where id = $1`, [uid]);
    await pg.query(`delete from auth.users where id = $1`, [uid]);
  }
  await pg.end();
}

async function loginPage(page, email, password) {
  await page.goto(`${BASE}/login`);
  await page.fill('input[type="email"]', email);
  await page.fill('input[type="password"]', password);
  await page.click('button[type="submit"]');
  await page.waitForLoadState('networkidle');
}

(async () => {
  await cleanup(); // зачистка прошлых прогонов
  // --- подготовка: покупатель + заказ до completed (реальные API, реальные записи БД) ---
  const csrf = await getCsrf();
  const access = await registerApi(EMAIL, 'Визуальная Проверка');
  const anna = await loginApi('anna@conditera.ru', 'Demo1234!');
  const pg = new Client({ connectionString: (`postgresql://postgres:${process.env.PGPASSWORD || 'postgres'}@${process.env.PGHOST || '127.0.0.1'}:${process.env.PGPORT || 5432}/${process.env.PGDATABASE || 'conditera'}`) });
  await pg.connect();
  const prod = (await pg.query(`select p.id from public.products p join public.profiles pr on pr.id = p.conditer_id where pr.display_name like 'Анна%' and p.is_active and p.moderation_state='approved' limit 1`)).rows[0];
  const ord = await api(access, csrf, 'POST', '/api/orders', { items: [{ productId: prod.id, qty: 1 }], delivery_method: 'pickup', contact_name: 'Визуальная', contact_phone: '+7 900 000-00-11', payment_method_hint: 'sbp', idempotency_key: 'vis-1' });
  const orderId = (await ord.json()).data.order_id;
  await api(anna, csrf, 'POST', `/api/orders/${orderId}/status`, { status: 'awaiting_payment' });
  await api(access, csrf, 'POST', `/api/orders/${orderId}/payment/report`, { payment_method_hint: 'sbp', comment: 'перевёл' });
  await api(anna, csrf, 'POST', `/api/orders/${orderId}/payment/confirm`, {});
  await api(anna, csrf, 'POST', `/api/orders/${orderId}/status`, { status: 'in_progress' });
  await api(anna, csrf, 'POST', `/api/orders/${orderId}/status`, { status: 'ready' });
  await api(anna, csrf, 'POST', `/api/orders/${orderId}/status`, { status: 'completed', note: 'выдан' });
  const st = (await pg.query(`select status from public.orders where id = $1`, [orderId])).rows[0].status;
  await pg.end();
  check(st === 'completed', `подготовка: заказ в БД доведён до completed (${st})`);

  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });

  // --- 1. Главная: выбор города «Тула» через CityPicker (реальный клик) ---
  await page.goto(BASE);
  await page.waitForLoadState('networkidle');
  const cityBtn = page.locator('button[title="Выбор города"]');
  await cityBtn.click();
  await page.waitForTimeout(400);
  const tula = page.locator('[role="option"]', { hasText: 'Тула' });
  await tula.click();
  await page.waitForTimeout(900); // router.push асинхронный
  check(page.url().includes('city=tula'), 'CityPicker: выбор «Тула» → ?city=tula в URL');
  await page.screenshot({ path: `${OUT}/21-home-city-picker.png` });

  // --- 2. Каталог с городом: карточки реально отображаются (проверка исправленного фильтра) ---
  await page.goto(`${BASE}/catalog?city=tula`);
  await page.waitForLoadState('networkidle');
  const cards = await page.locator('a[href^="/product/"]').count();
  check(cards >= 10, `каталог с городом «Тула»: ${cards} карточек (было 0 из-за ошибки slug≠название)`);
  // категории новых разделов
  await page.goto(`${BASE}/catalog?cat=ingredients`);
  await page.waitForLoadState('networkidle');
  const ing = await page.locator('a[href^="/product/"]').count();
  check(ing >= 2, `категория «Ингредиенты» (?cat): ${ing} карточки`);
  await page.goto(`${BASE}/catalog?cat=tools`);
  await page.waitForLoadState('networkidle');
  const tools = await page.locator('a[href^="/product/"]').count();
  check(tools >= 2, `категория «Инвентарь»: ${tools} карточки`);
  await page.goto(`${BASE}/catalog?cat=delivery`);
  await page.waitForLoadState('networkidle');
  const dlv = await page.locator('a[href^="/product/"]').count();
  check(dlv >= 1, `категория «Доставка»: ${dlv} услуга`);
  await page.screenshot({ path: `${OUT}/25-catalog-ingredients.png` });

  // --- 3. Конструктор: словарь и все элементы отображаются ---
  await page.goto(`${BASE}/constructor`);
  await page.waitForLoadState('networkidle');
  const bodyText = await page.evaluate(() => document.body.innerText);
  check(bodyText.includes('Основ') && bodyText.includes('Начинк'), 'конструктор: словарь загружен (основа, начинка)');
  check(/Форма/i.test(bodyText), 'конструктор: форма изделия отображается');
  check(/Декоративные элементы/i.test(bodyText), 'конструктор: блок декора отображается');
  // Реальный UI-лимит: кнопка «+ добавить» блокируется после 5 элементов
  const addDecor = page.locator('button:has-text("+ добавить")').first();
  if (await addDecor.count()) {
    for (let i = 0; i < 6; i++) {
      if (await addDecor.isDisabled()) break;
      await addDecor.click();
      await page.waitForTimeout(120);
    }
    const blocked = await addDecor.isDisabled();
    check(blocked, 'конструктор: «+ добавить» заблокирован на 6-м декоре (лимит 5 в UI)');
  } else fail('конструктор: кнопка «+ добавить» не найдена');
  await page.screenshot({ path: `${OUT}/26-builder.png` });

  // --- 4. Карточка товара: сопутствующие и добавление в корзину ---
  await page.goto(`${BASE}/product/tor-medovik-uezdnyy`);
  await page.waitForLoadState('networkidle');
  const related = page.locator('section[aria-label="Сопутствующие товары"]');
  check(await related.count() === 1, `«С этим заказом»: ${(await related.locator('a').count())} позиции`);
  const addBtn = page.locator('button:has-text("В корзину")').first();
  await addBtn.click();
  let toastOk = false;
  try { await page.waitForFunction(() => document.body.innerText.includes('Добавлено в корзину'), null, { timeout: 5000 }); toastOk = true; } catch {}
  check(toastOk, 'добавление в корзину: тост «Добавлено в корзину» показан');
  await page.screenshot({ path: `${OUT}/22-product-related.png` });

  // --- 5. Кабинет: обслуживание и экология у завершённого заказа ---
  await loginPage(page, EMAIL, 'VisEco2026!');
  await page.goto(`${BASE}/cabinet`);
  await page.waitForLoadState('networkidle');
  const ecoBlock = page.locator('div[aria-label="Обслуживание и экология заказа"]');
  if (await ecoBlock.count()) {
    const before = await ecoBlock.locator('li').count();
    await ecoBlock.locator('button[aria-label="Факт: Тара возвращена"]').first().click();
    await page.waitForTimeout(700);
    const after = await ecoBlock.locator('li').count();
    check(after > before, `эко-действие из UI: факт зафиксирован (${before} → ${after} строк журнала)`);
    await ecoBlock.locator('button', { hasText: 'Обращение по заказу' }).first().click();
    check(await ecoBlock.locator('textarea[aria-label="Текст обращения по заказу"]').isVisible(), 'форма обращения по заказу открывается');
    await page.screenshot({ path: `${OUT}/23-cabinet-service-eco.png` });
  } else fail('кабинет: блок «Обслуживание и экология» не найден');

  // --- 6. Мобильный вид 375px: нет переполнения ---
  const mob = await browser.newPage({ viewport: { width: 375, height: 720 } });
  await mob.goto(`${BASE}/product/tor-medovik-uezdnyy`);
  await mob.waitForLoadState('networkidle');
  const overflow = await mob.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(overflow <= 2, `мобильная карточка 375px: переполнение ${overflow}px`);
  await mob.screenshot({ path: `${OUT}/24-product-mobile.png` });
  await mob.goto(`${BASE}/constructor`);
  await mob.waitForLoadState('networkidle');
  const overflowB = await mob.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(overflowB <= 2, `мобильный конструктор 375px: переполнение ${overflowB}px`);

  await browser.close();
  await cleanup(); // удаляем своего пользователя и его заказы
  const pg2 = new Client({ connectionString: (`postgresql://postgres:${process.env.PGPASSWORD || 'postgres'}@${process.env.PGHOST || '127.0.0.1'}:${process.env.PGPORT || 5432}/${process.env.PGDATABASE || 'conditera'}`) });
  await pg2.connect();
  const left = (await pg2.query(`select count(*)::int n from auth.users where email = $1`, [EMAIL])).rows[0].n;
  await pg2.end();
  check(left === 0, 'очистка за визуальной проверкой: пользователь и заказы удалены из БД');
  console.log(failures ? `[visual] ЕСТЬ ОШИБКИ: ${failures}` : '[visual] всё ок');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error('[FAIL] crash:', e.message); process.exit(1); });
