// E2E безопасность и целостность (Этапы B/D программы оздоровления):
// эскалация прав, подмена JWT, ownership, гонки идемпотентности, конкурентное подтверждение оплаты,
// целочисленные деньги (негативные суммы), RLS-границы, двойные бонусы.
const { chromium } = require('playwright');
const { Client } = require('pg');

const BASE = process.env.BASE || 'http://127.0.0.1:3000';
// Множитель лимитов берём из .env.local сервера (dev/CI) или окружения — иначе тест не
// переполнит окно лимита и не увидит честный 429 (см. CONDITERA_RATE_LIMIT_MULTIPLIER в http.ts).
function envLocalOf(name) {
  if (process.env[name]) return process.env[name];
  try {
    const { readFileSync } = require('node:fs');
    const m = readFileSync(require('node:path').resolve(__dirname, '..', '.env.local'), 'utf8').match(new RegExp(`^${name}=(.*)$`, 'm'));
    return m ? m[1].trim() : undefined;
  } catch { return undefined; }
}
const OUT = '/tmp/e2e-security';
require('fs').mkdirSync(OUT, { recursive: true });
let failures = 0;
const ok = (m) => console.log(`  ✓ ${m}`);
const fail = (m) => { console.error(`  ✗ ${m}`); failures += 1; };
const check = (c, m) => (c ? ok(m) : fail(m));

async function register(page, email, name) {
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Войти', exact: true }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.waitFor({ state: 'visible', timeout: 8000 });
  await dlg.getByRole('tab', { name: 'Регистрация' }).click();
  await dlg.locator('#auth-name').fill(name);
  await dlg.locator('#auth-reg-email').fill(email);
  await dlg.locator('#auth-reg-password').fill('SecTest2026!');
  await dlg.getByRole('button', { name: 'Зарегистрироваться' }).click();
  await page.waitForURL('**/cabinet', { timeout: 15000 });
  const csrf = await page.evaluate(() => decodeURIComponent(document.cookie.split('; ').find((c) => c.startsWith('conditera-csrf='))?.split('=')[1] ?? ''));
  console.log('[debug] csrf len:', csrf.length, '| cookies:', (await page.context().cookies()).map((c) => `${c.name}${c.httpOnly ? '(H)' : ''}`).join(', '));
  return page.context().cookies().then((cs) => ({
    access: cs.find((c) => c.name === 'conditera-access')?.value,
    csrf,
  }));
}


// API-запрос с полным контролем кук (двойной submit: header = cookie)
async function apiReq(tokens, method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      cookie: `conditera-access=${tokens.access}; conditera-csrf=${tokens.csrf}`,
      'x-csrf-token': tokens.csrf,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: async () => res.json(), text: async () => res.text() };
}

async function main() {
  await cleanup();
  const browser = await chromium.launch();
  const ctxA = await browser.newContext();
  const pageA = await ctxA.newPage();
  const tokensA = await register(pageA, 'sec-client-a@conditera.ru', 'Аня Безопасная');
  ok('пользователь A зарегистрирован (клиент)');

  const ctxB = await browser.newContext();
  const pageB = await ctxB.newPage();
  const tokensB = await register(pageB, 'sec-client-b@conditera.ru', 'Борис Посторонний');
  ok('пользователь B зарегистрирован (клиент)');

  console.log('--- 1. Эскалация прав через клиентские запросы ---');
  const pg = new Client({ connectionString: (`postgresql://postgres:${process.env.PGPASSWORD || 'postgres'}@${process.env.PGHOST || '127.0.0.1'}:${process.env.PGPORT || 5432}/${process.env.PGDATABASE || 'conditera'}`) });
  await pg.connect();
  const adminId = (await pg.query(`select id from public.profiles where display_name = 'Администратор платформы'`)).rows[0].id;
  const meA = await pageA.evaluate(async () => (await (await fetch('/api/auth/me', { credentials: 'same-origin' })).json()));
  const userIdA = meA.data.user.id;
  // A пытается выдать себе админа
  const esc = await apiReq(tokensA, 'POST', '/api/admin/users', { action: 'grant', user_id: userIdA, role: 'super_admin' });
  check(esc.status === 403, `выдача super_admin под клиентом → 403 (получено ${esc.status})`);
  const rolesA = await pg.query(`select count(*)::int as n from public.user_roles ur join public.roles r on r.id = ur.role_id where ur.user_id = $1 and r.slug in ('super_admin','admin')`, [userIdA]);
  check(rolesA.rows[0].n === 0, 'роль super_admin НЕ назначена в БД');

  console.log('--- 2. Подмена JWT-сессии ---');
  const tampered = tokensA.access.replace(/.$/, (ch) => (ch === 'a' ? 'b' : 'a'));
  // /api/auth/me возвращает ok:true,user:null по дизайну; границу проверяем защищённым маршрутом
  const meTampered = await apiReq({ access: tampered, csrf: tokensA.csrf }, 'POST', '/api/orders', { items: [{ productId: '00000000-0000-0000-0000-000000000000', qty: 1 }], delivery_method: 'pickup', contact_name: 'X', contact_phone: '+7 900', payment_method_hint: 'cash' });
  check(meTampered.status === 401, `защищённый маршрут с испорченным токеном → 401 (получено ${meTampered.status})`);

  console.log('--- 2b. Мутация без CSRF-токена и с подменённым Origin ---');
  // E6: мутирующий запрос без x-csrf-token отклоняется (double-submit)
  const noCsrf = await fetch(`${BASE}/api/wish/match`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: `conditera-access=${tokensA.access}; conditera-csrf=${tokensA.csrf}` },
    body: JSON.stringify({ text: 'проверка мутации без csrf-токена' }),
  });
  check([403, 401].includes(noCsrf.status), `мутация без CSRF-токена → 401/403 (получено ${noCsrf.status})`);
  // E6b: Origin чужого сайта — отклоняется same-origin сверкой
  const foreignOrigin = await fetch(`${BASE}/api/wish/match`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      cookie: `conditera-access=${tokensA.access}; conditera-csrf=${tokensA.csrf}`,
      'x-csrf-token': tokensA.csrf,
      origin: 'https://evil.example',
    },
    body: JSON.stringify({ text: 'проверка мутации с чужим origin' }),
  });
  check([403, 401].includes(foreignOrigin.status), `мутация с чужим Origin → 401/403 (получено ${foreignOrigin.status})`);

  console.log('--- 3. Ownership: чужие заказы и проекты ---');
  const prod = (await pg.query(`select p.id, p.price_minor, p.conditer_id from public.products p join public.profiles pr on pr.id = p.conditer_id where p.is_active and p.moderation_state = 'approved' and pr.display_name like 'Анна%' limit 1`)).rows[0];
  const createOrder = (tokens, key) => apiReq(tokens, 'POST', '/api/orders', {
    items: [{ productId: prod.id, qty: 1 }],
    delivery_method: 'pickup',
    contact_name: 'Аня Безопасная',
    contact_phone: '+7 900 000-00-01',
    payment_method_hint: 'cash',
    idempotency_key: key,
  });
  const ordA = await createOrder(tokensA, 'sec-idem-order-1');
  if (ordA.status !== 201) console.log('[debug] create order:', (await ordA.text()).slice(0, 250));
  check(ordA.status === 201, `заказ A создан (${ordA.status})`);
  const ordAData = await ordA.json();
  const orderId = ordAData.data.order_id;
  // B читает чужой заказ
  const foreignGet = await apiReq(tokensB, 'GET', `/api/orders/${orderId}/status`);
  check([403, 404].includes(foreignGet.status), `чужой заказ не читается → 403/404 (получено ${foreignGet.status})`);
  const foreignPatch = await apiReq(tokensB, 'POST', `/api/orders/${orderId}/status`, { status: 'ready' });
  check([403, 404].includes(foreignPatch.status), `чужой заказ не изменяется → 403/404 (получено ${foreignPatch.status})`);

  console.log('--- 4. Гонка идемпотентности: 10 параллельных одинаковых заказов ---');
  const results = await Promise.all(Array.from({ length: 10 }, () => createOrder(tokensA, 'sec-idem-race')));
  const created = results.filter((r) => r.status === 201).length;
  const dup = results.filter((r) => r.status === 200).length;
  const errs = results.length - created - dup;
  for (const r of results) {
    if (![201, 200].includes(r.status)) console.log('[debug] race', r.status, (await r.text()).slice(0, 160));
  }
  const ordersCount = await pg.query(`select count(*)::int as n from public.orders where idempotency_key = 'sec-idem-race'`);
  check(ordersCount.rows[0].n === 1, `в БД ровно один заказ с ключом гонки (${ordersCount.rows[0].n})`);
  check(created === 1 && dup === 9 && errs === 0, `10 параллельных: 1 created + 9 duplicated, ошибок 0 (${created}/${dup}/${errs})`);

  console.log('--- 5. Конкурентное подтверждение оплаты: один переход, один бонус ---');
  // Заказ → принят кондитером → заявление о переводе → 2 параллельных confirm
  const annaTokens = await loginViaApi('anna@conditera.ru', 'Demo1234!');
  const accepted = await apiReq(annaTokens, 'POST', `/api/orders/${orderId}/status`, { status: 'awaiting_payment' });
  check(accepted.status === 200, `кондитер принял заказ (${accepted.status})`);
  const reported = await apiReq(tokensA, 'POST', `/api/orders/${orderId}/payment/report`, { payment_method_hint: 'sbp', comment: 'перевёл' });
  check(reported.status === 200, `покупатель заявил о переводе (${reported.status})`);
  const conf = await Promise.all([
    apiReq(annaTokens, 'POST', `/api/orders/${orderId}/payment/confirm`, {}),
    apiReq(annaTokens, 'POST', `/api/orders/${orderId}/payment/confirm`, {}),
  ]);
  const codes = conf.map((r) => r.status).sort();
  check(codes[0] === 200 && codes[1] === 409, `два параллельных confirm → 200 + 409 (${codes.join(', ')})`);
  const bonuses = await pg.query(`select count(*)::int as n from public.loyalty_transactions where idempotency_key = $1`, [`order-bonus:${orderId}`]);
  check(bonuses.rows[0].n === 1, `бонусных начислений ровно 1 (${bonuses.rows[0].n})`);

  console.log('--- 6. Целочисленные деньги: негативные суммы ---');
  // Проект конструктора с некорректным бюджетом
  const badBudget = await apiReq(tokensA, 'POST', '/api/builder/projects', { product_type: 'Торт', budget_min: '12,5.abc', decorations: [] });
  check(badBudget.status === 400, `некорректный бюджет → 400 (${badBudget.status})`);
  const goodBudget = await apiReq(tokensA, 'POST', '/api/builder/projects', { product_type: 'Торт', budget_min: '3 500,50', budget_max: '12 000', decorations: [] });
  check(goodBudget.status === 201, `бюджет «3 500,50» принимается (${goodBudget.status})`);
  const bg = await goodBudget.json();
  const budgetCheck = await pg.query(`select budget_min_minor, budget_max_minor from public.cake_projects where id = $1`, [bg.data.project_id]);
  check(budgetCheck.rows[0].budget_min_minor === 350050, `350050 коп. (целочисленный парсинг, получено ${budgetCheck.rows[0].budget_min_minor})`);
  const foreignProject = await apiReq(tokensB, 'GET', `/api/builder/projects/${bg.data.project_id}`);
  check(foreignProject.status === 403, `чужой проект конструктора → 403 (${foreignProject.status})`);

  console.log('--- 7. RLS-границы (прямой доступ под ролями БД) ---');
  const appConn = new Client({ connectionString: (`postgresql://conditera_app:${process.env.PGPASSWORD || ''}@${process.env.PGHOST || '127.0.0.1'}:${process.env.PGPORT || 5432}/${process.env.PGDATABASE || 'conditera'}`) });
  await appConn.connect();
  try { await appConn.query('create table zz_hack(x int)'); fail('DDL под conditera_app разрешён'); } catch { ok('DDL под conditera_app запрещён'); }
  try { await appConn.query('grant conditera_migrator to conditera_app'); fail('эскалация роли разрешена'); } catch { ok('эскалация роли запрещена'); }
  try { await appConn.query('select aud from auth.users limit 1'); fail('системная колонка auth.users доступна'); } catch { ok('системные колонки auth.users недоступны'); }
  await appConn.end();
  // authenticated-эмуляция: пользователь без JWT-контекста не видит чужих заказов
  const authEmul = new Client({ connectionString: (`postgresql://postgres:${process.env.PGPASSWORD || 'postgres'}@${process.env.PGHOST || '127.0.0.1'}:${process.env.PGPORT || 5432}/${process.env.PGDATABASE || 'conditera'}`) });
  await authEmul.connect();
  await authEmul.query('set role authenticated');
  const emulRes = await authEmul.query('select count(*)::int as n from public.orders');
  check(emulRes.rows[0].n === 0, `authenticated без контекста пользователя не видит заказов (${emulRes.rows[0].n})`);
  await authEmul.query('reset role');
  await authEmul.end();

  console.log('--- 8. Rate limiting регистрации ---');
  const rl = [];
  const csrf0 = await fetch(`${BASE}/api/csrf`);
  const t0 = /conditera-csrf=([^;]+)/.exec(csrf0.headers.get('set-cookie') ?? '')?.[1] ?? '';
  // Число попыток учитывает CONDITERA_RATE_LIMIT_MULTIPLIER (dev/CI поднимает лимиты ×N):
  // тест обязан переполнить окно лимита и увидеть честный 429 в любой конфигурации.
  const rlMultiplier = Math.max(1, Number(envLocalOf('CONDITERA_RATE_LIMIT_MULTIPLIER')) || 1);
  for (let i = 0; i < 12 * rlMultiplier + 5; i++) {
    const r = await fetch(`${BASE}/api/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: `conditera-csrf=${t0}`, 'x-csrf-token': t0 }, body: JSON.stringify({ email: `rl-${i}@x.ru`, password: 'RateLimit123!', display_name: 'RL' }) });
    rl.push(r.status);
  }
  check(rl.includes(429), `регистрация ограничена по частоте (429 присутствует: ${rl.filter((c) => c === 429).length}/${rl.length})`);

  await pg.end();
  await browser.close();
  await cleanup(); // не оставляем тестовых пользователей после прогона
  console.log(failures ? `[e2e-security] ЕСТЬ ОШИБКИ: ${failures}` : '[e2e-security] всё ок');
  process.exit(failures ? 1 : 0);
}

async function loginViaApi(email, password) {
  const res = await fetch(`${BASE}/api/csrf`);
  const setCookies = res.headers.get('set-cookie') ?? '';
  const csrf = /conditera-csrf=([^;]+)/.exec(setCookies ?? '')?.[1] ?? '';
  const login = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: `conditera-csrf=${csrf}`, 'x-csrf-token': csrf }, body: JSON.stringify({ email, password }) });
  const body = await login.json();
  if (!body.ok) throw new Error(`login ${email}: ${body.error?.message}`);
  const set2 = login.headers.get('set-cookie') ?? '';
  return {
    csrf,
    access: /conditera-access=([^;]+)/.exec(set2)?.[1] ?? '',
  };
}

async function cleanup() {
  const pg = new Client({ connectionString: (`postgresql://postgres:${process.env.PGPASSWORD || 'postgres'}@${process.env.PGHOST || '127.0.0.1'}:${process.env.PGPORT || 5432}/${process.env.PGDATABASE || 'conditera'}`) });
  await pg.connect();
  // rl-* — пользователи из теста rate-limit регистраций
  await pg.query(`delete from public.audit_log where actor_user_id in (select id from auth.users where email like 'rl-%@x.ru')`);
  await pg.query(`delete from public.notification_deliveries where recipient_user_id in (select id from auth.users where email like 'rl-%@x.ru')`);
  await pg.query(`delete from public.in_app_notifications where user_id in (select id from auth.users where email like 'rl-%@x.ru')`);
  await pg.query(`delete from public.notification_deliveries where recipient_user_id in (select id from auth.users where email like 'rl-%@x.ru')`);
  await pg.query(`delete from public.user_roles where user_id in (select id from auth.users where email like 'rl-%@x.ru')`);
  await pg.query(`delete from auth.users where email like 'rl-%@x.ru'`);
  for (const email of ['sec-client-a@conditera.ru', 'sec-client-b@conditera.ru']) {
    const uid = (await pg.query(`select id from auth.users where email = $1`, [email])).rows[0]?.id;
    if (uid) {
      await pg.query(`delete from public.loyalty_transactions where account_id in (select id from public.loyalty_accounts where user_id = $1)`, [uid]);
      await pg.query(`delete from public.loyalty_accounts where user_id = $1`, [uid]);
      await pg.query(`delete from public.cake_projects where user_id = $1`, [uid]);
      await pg.query(`delete from public.order_items where order_id in (select id from public.orders where client_id = $1)`, [uid]);
      await pg.query(`delete from public.order_status_history where order_id in (select id from public.orders where client_id = $1)`, [uid]);
      await pg.query(`delete from public.direct_settlements where order_id in (select id from public.orders where client_id = $1)`, [uid]);
      await pg.query(`delete from public.orders where client_id = $1`, [uid]);
      await pg.query(`delete from public.notification_deliveries where recipient_user_id = $1`, [uid]);
      await pg.query(`delete from public.in_app_notifications where user_id = $1`, [uid]);
      await pg.query(`delete from public.audit_log where actor_user_id = $1`, [uid]);
      await pg.query(`delete from auth.users where id = $1`, [uid]);
    }
  }
  await pg.end();
}

main().catch((e) => { console.error('[FAIL] crash:', e.message); process.exit(1); });
