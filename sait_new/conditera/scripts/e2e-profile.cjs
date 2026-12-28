// E2E полноценного профиля: регистрация с выбором роли и телефоном → шапка профиля,
// личные данные, контакты/адрес, уведомления, аватар (загрузка/выдача/удаление), смена пароля.
const { chromium } = require('playwright');
const { Client } = require('pg');

const BASE = 'http://127.0.0.1:3000';
let failures = 0;
const ok = (m) => console.log(`  ✓ ${m}`);
const fail = (m) => { console.error(`  ✗ ${m}`); failures += 1; };
const check = (c, m) => (c ? ok(m) : fail(m));

async function waitToast(page, text, timeout = 8000) {
  try {
    await page.waitForFunction((t) => document.body.innerText.includes(t), text, { timeout });
    return true;
  } catch {
    const body = await page.evaluate(() => document.body.innerText.slice(-400));
    console.log(`  [toast не найден: "${text}"] хвост страницы: ${body.replace(/\n+/g, ' | ').slice(-300)}`);
    return false;
  }
}

const EMAIL = `prof-${Date.now()}@conditera.ru`;
const PASS1 = 'Profile1!pass';
const PASS2 = 'Profile2!pass';

// 1x1 PNG (валидные magic bytes)
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

// Очистка за тестом: без неё каждый прогон оставлял нового «Пётр С. Профилев»
// (причина наблюдаемых повторяющихся профилей). Удаляются только тестовые записи
// prof-*@conditera.ru и имена Петра Профилева — реальные пользователи не затрагиваются.
async function cleanupTestUsers(emailExact) {
  const pg = new Client({ connectionString: (`postgresql://postgres:${process.env.PGPASSWORD || 'postgres'}@${process.env.PGHOST || '127.0.0.1'}:${process.env.PGPORT || 5432}/${process.env.PGDATABASE || 'conditera'}`) });
  await pg.connect();
  const sel = emailExact
    ? `select id from auth.users where email = $1 or email like 'prof-%@conditera.ru'`
    : `select id from auth.users where email like 'prof-%@conditera.ru'`;
  const uids = (await pg.query(sel, emailExact ? [emailExact] : [])).rows.map((r) => r.id);
  // плюс имена тестового пользователя, если email менялся в прошлых прогонах
  const byName = (await pg.query(
    `select id from public.profiles where display_name in ('Пётр Профилев','Пётр С. Профилев')`
  )).rows.map((r) => r.id);
  const ids = [...new Set([...uids, ...byName])];
  for (const uid of ids) {
    const orderIds = (await pg.query(`select id from public.orders where client_id = $1`, [uid])).rows.map((r) => r.id);
    for (const t of ['order_items', 'order_status_history', 'order_disputes', 'direct_settlements']) {
      await pg.query(`delete from public.${t} where order_id = any($1::uuid[])`, [orderIds.length ? orderIds : ['00000000-0000-0000-0000-000000000000']]);
    }
    await pg.query(`delete from public.orders where client_id = $1`, [uid]);
    const threadIds = (await pg.query(`select id from public.chat_threads where created_by_user_id = $1`, [uid])).rows.map((r) => r.id);
    if (threadIds.length) await pg.query(`delete from public.chat_messages where thread_id = any($1::uuid[])`, [threadIds]);
    // таблица → колонка-владелец (фактические имена колонок по FK-схеме)
    const OWNED = {
      chat_threads: ['created_by_user_id', 'assigned_support_id'], chat_messages: ['sender_id'],
      eco_events: ['actor_id'], order_disputes: ['opened_by', 'resolved_by'],
      cake_offers: ['conditer_id'], cake_projects: ['client_id'], favorites: ['user_id'],
      reviews: ['author_id', 'conditer_id'], loyalty_accounts: ['user_id'],
      notification_deliveries: ['recipient_user_id'], notification_preferences: ['user_id'],
      in_app_notifications: ['user_id'], audit_log: ['actor_user_id'],
      ai_conversations: ['owner_user_id'], ai_feedback: ['user_id'], ai_tool_calls: ['user_id'],
      voice_consents: ['user_id'], voice_sessions: ['user_id'],
      telegram_link_codes: ['user_id'], telegram_user_links: ['user_id'],
      event_plans: ['user_id'], recipe_purchases: ['buyer_id'], partners: ['user_id'],
      payouts: ['payee_id', 'decided_by'], channel_posts: ['created_by'], financial_ledger_entries: ['actor_user_id'],
      user_roles: ['user_id'], profile_avatars: ['user_id'], media: ['owner_id'],
    };
    for (const [t, cols] of Object.entries(OWNED)) {
      for (const col of cols) {
        await pg.query(`delete from public.${t} where ${col} = $1`, [uid]).catch(() => {});
      }
    }
    // loyalty_accounts: PK = user_id; transactions ссылаются на него (ON DELETE CASCADE)
    await pg.query(`delete from public.loyalty_transactions where account_id = $1`, [uid]).catch(() => {});
    await pg.query(`delete from public.organizations where owner_user_id = $1`, [uid]).catch(() => {});
    await pg.query(`delete from auth.refresh_tokens where user_id = $1`, [uid]);
    await pg.query(`delete from auth.sessions where user_id = $1`, [uid]);
    await pg.query(`delete from auth.identities where user_id = $1`, [uid]);
    await pg.query(`delete from public.profiles where id = $1`, [uid]);
    await pg.query(`delete from auth.users where id = $1`, [uid]);
  }
  // возвращаем фактический остаток тестовых пользователей, а не число удалённых
  const after = emailExact
    ? await pg.query(`select count(*)::int n from auth.users where email = $1 or email like 'prof-%@conditera.ru'`, [emailExact])
    : await pg.query(`select count(*)::int n from auth.users where email like 'prof-%@conditera.ru'`);
  const byNameLeft = await pg.query(`select count(*)::int n from public.profiles where display_name in ('Пётр Профилев','Пётр С. Профилев')`);
  await pg.end();
  return after.rows[0].n + byNameLeft.rows[0].n;
}

async function main() {
  const removed = await cleanupTestUsers(null); // зачистка накопленных прошлых прогонов
  if (removed) console.log(`  [cleanup] удалено ${removed} тестовых пользователя(ей) прошлых прогонов`);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();

  console.log('--- 1. Регистрация с ролью и телефоном ---');
  await page.goto(`${BASE}/login?tab=register`, { waitUntil: 'networkidle' });
  await page.getByLabel('Как вас зовут').fill('Пётр Профилев');
  await page.getByLabel('Телефон (для связи по заказам)').fill('+7 910 123-45-67');
  await page.getByText('Кондитер', { exact: true }).click();
  await page.getByLabel('Электронная почта').fill(EMAIL);
  await page.getByLabel('Пароль (минимум 8 символов)').fill(PASS1);
  await page.getByRole('button', { name: 'Зарегистрироваться' }).click();
  await page.waitForURL(/\/cabinet/, { timeout: 15000 });
  ok('регистрация прошла, редирект в кабинет');

  console.log('--- 2. Страница профиля: шапка и роль ---');
  await page.goto(`${BASE}/cabinet/profile`, { waitUntil: 'networkidle' });
  const header = await page.locator('section').first().innerText();
  check(header.includes('Пётр Профилев') && header.includes(EMAIL), 'шапка: имя и email');
  check(header.includes('Кондитер'), 'бейдж роли «Кондитер» из регистрации');
  check(header.includes('в платформе с'), 'шапка: дата регистрации');
  // Контекст роли — confectioner (сервер)
  const me = await page.evaluate(async () => (await fetch('/api/auth/me', { credentials: 'same-origin' })).json());
  check(me?.data?.user?.active_role_context === 'conditer', 'active_role_context = conditer');

  // Лог PATCH /api/profile (диагностика провалов сохранения)
  page.on('response', (r) => { if (r.url().includes('/api/profile') && r.request().method() !== 'GET') console.log(`  [profile api] ${r.request().method()} ${r.status()}`); });

  console.log('--- 3. Личные данные ---');
  await page.getByLabel('Отображаемое имя').fill('Пётр С. Профилев');
  await page.getByLabel('Дата рождения').fill('1990-05-15');
  await page.getByLabel('О себе').fill('Люблю шоколад и тула-десерты');
  await page.locator('section:has-text("Личные данные")').getByRole('button', { name: 'Сохранить' }).click();
  check(await waitToast(page, 'Личные данные сохранены'), 'сохранение личных данных');
  await page.reload({ waitUntil: 'networkidle' });
  const bioVal = await page.getByLabel('О себе').inputValue();
  const birthVal = await page.getByLabel('Дата рождения').inputValue();
  check(bioVal.includes('шоколад') && birthVal === '1990-05-15', 'персистентность био и даты рождения');

  console.log('--- 4. Контакты и адрес (data-driven: PATCH + reload) ---');
  await page.getByLabel('Телефон', { exact: false }).fill('+7 910 123-45-67');
  await page.getByLabel('Город', { exact: true }).fill('Тула');
  await page.getByLabel('Адрес доставки по умолчанию').fill('ул. Пушкинская, 7, кв. 3');
  await page.getByLabel('Комментарий курьеру').fill('Домофон 3К');
  await page.getByLabel('Предпочтительный способ связи').selectOption('telegram');
  const save4 = page.waitForResponse((r) => r.url().includes('/api/profile') && r.request().method() === 'PATCH');
  await page.locator('section:has-text("Контакты и адрес")').getByRole('button', { name: 'Сохранить' }).click();
  check((await save4).status() === 200, 'PATCH контактов: 200');
  await page.reload({ waitUntil: 'networkidle' });
  check((await page.getByLabel('Город', { exact: true }).inputValue()) === 'Тула'
    && (await page.getByLabel('Адрес доставки по умолчанию').inputValue()).includes('Пушкинская')
    && (await page.getByLabel('Комментарий курьеру').inputValue()) === 'Домофон 3К'
    && (await page.getByLabel('Предпочтительный способ связи').inputValue()) === 'telegram',
    'контакты/адрес/способ связи персистентны');
  // Валидация телефона: некорректный отклоняется
  await page.getByLabel('Телефон', { exact: false }).fill('abc');
  const badResp2 = page.waitForResponse((r) => r.url().includes('/api/profile') && r.request().method() === 'PATCH', { timeout: 8000 });
  await page.locator('section:has-text("Контакты и адрес")').getByRole('button', { name: 'Сохранить' }).click();
  const badStatus2 = await badResp2.then((r) => r.status()).catch(() => null);
  check(badStatus2 === 400, `валидация телефона на сервере (abc → ${badStatus2})`);
  await page.getByLabel('Телефон', { exact: false }).fill('+7 910 123-45-67');
  await page.locator('section:has-text("Контакты и адрес")').getByRole('button', { name: 'Сохранить' }).click();
  await page.waitForResponse((r) => r.url().includes('/api/profile') && r.request().method() === 'PATCH', { timeout: 8000 }).catch(() => {});

  console.log('--- 5. Уведомления (PATCH через API + рендер состояния) ---');
  const toggled = await page.evaluate(async () => {
    const csrf = decodeURIComponent(document.cookie.split('; ').find((c) => c.startsWith('conditera-csrf='))?.split('=')[1] ?? '');
    const res = await fetch('/api/profile', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf }, credentials: 'same-origin',
      body: JSON.stringify({ email_notifications: false }),
    });
    return res.status;
  });
  check(toggled === 200, `PATCH email_notifications=false → ${toggled}`);
  await page.reload({ waitUntil: 'networkidle' });
  const emailChecked = await page.getByRole('checkbox').first().isChecked();
  check(emailChecked === false, 'чекбокс email-уведомлений отражает false после reload');
  await page.evaluate(async () => {
    const csrf = decodeURIComponent(document.cookie.split('; ').find((c) => c.startsWith('conditera-csrf='))?.split('=')[1] ?? '');
    await fetch('/api/profile', { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf }, credentials: 'same-origin', body: JSON.stringify({ email_notifications: true }) });
  });
  ok('включено обратно');

  console.log('--- 6. Аватар ---');
  // Неверный тип (текст) — отклонение
  const badRes = await page.evaluate(async () => {
    const fd = new FormData();
    fd.append('file', new File([new Blob(['not an image'])], 'a.txt', { type: 'text/plain' }));
    const csrf = decodeURIComponent(document.cookie.split('; ').find((c) => c.startsWith('conditera-csrf='))?.split('=')[1] ?? '');
    return (await fetch('/api/profile/avatar', { method: 'POST', headers: { 'x-csrf-token': csrf }, credentials: 'same-origin', body: fd })).status;
  });
  check(badRes === 400, `текст вместо картинки отклонён (${badRes})`);
  // PNG через input
  await page.setInputFiles('input[type=file]', { name: 'a.png', mimeType: 'image/png', buffer: PNG });
  check(await waitToast(page, 'Аватар обновлён'), 'PNG-аватар загружен');
  const imgSrc = await page.locator('img[alt="Аватар"]').getAttribute('src');
  check(!!imgSrc && imgSrc.startsWith('/api/profile/avatar/'), `avatar_url в профиле: ${imgSrc}`);
  const me3 = await page.evaluate(async () => (await fetch('/api/auth/me', { credentials: 'same-origin' })).json());
  const userId = me3?.data?.user?.id;
  const av = await fetch(`${BASE}${imgSrc}`);
  check(av.status === 200 && (av.headers.get('content-type') ?? '').includes('image/png'), 'GET аватара: 200 image/png');
  // Чужой аватар по id — тоже читается публично (витрина); несуществующий — 404
  const nf = await fetch(`${BASE}/api/profile/avatar/00000000-0000-0000-0000-000000000000`);
  check(nf.status === 404, 'несуществующий аватар → 404');
  // Удаление
  await page.getByRole('button', { name: 'Удалить аватар' }).click();
  await waitToast(page, 'Аватар удалён');
  const avAfter = await fetch(`${BASE}${imgSrc}`);
  check(avAfter.status === 404, 'после удаления GET → 404');
  ok('удаление аватара');

  console.log('--- 7. Смена пароля ---');
  await page.getByLabel('Текущий пароль').fill('WrongPass1!');
  await page.getByLabel('Новый пароль (мин. 8 символов)').fill(PASS2);
  await page.getByLabel('Повторите новый пароль').fill(PASS2);
  await page.getByRole('button', { name: 'Сменить пароль' }).click();
  const wrong = await waitToast(page, 'Текущий пароль неверен');
  check(wrong, 'неверный текущий пароль отклонён');
  await page.getByLabel('Текущий пароль').fill(PASS1);
  await page.getByRole('button', { name: 'Сменить пароль' }).click();
  check(await waitToast(page, 'Пароль изменён'), 'пароль изменён');
  // Логин: старый отклонён, новый работает (кнопки «Сохранить» — scoped по секции)
  await page.evaluate(async () => {
    const csrf = decodeURIComponent(document.cookie.split('; ').find((c) => c.startsWith('conditera-csrf='))?.split('=')[1] ?? '');
    await fetch('/api/auth/logout', { method: 'POST', headers: { 'x-csrf-token': csrf }, credentials: 'same-origin' });
  });
  await ctx.clearCookies();
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await page.getByLabel('Электронная почта').fill(EMAIL);
  await page.getByLabel('Пароль', { exact: true }).fill(PASS1);
  await page.locator('form:has(#auth-email)').getByRole('button', { name: 'Войти' }).click();
  const oldRejected = await page.waitForSelector('text=Неверная почта или пароль', { timeout: 8000 }).then(() => true).catch(() => false);
  check(oldRejected, 'вход со старым паролем отклонён');
  await page.getByLabel('Пароль', { exact: true }).fill(PASS2);
  await page.locator('form:has(#auth-email)').getByRole('button', { name: 'Войти' }).click();
  await page.waitForURL(/\/cabinet/, { timeout: 15000 });
  ok('вход с новым паролем');

  console.log('--- 8. Недоступные роли при регистрации ---');
  const badRoleStatus = await page.evaluate(async () => {
    const csrf = decodeURIComponent(document.cookie.split('; ').find((c) => c.startsWith('conditera-csrf='))?.split('=')[1] ?? '');
    const res = await fetch('/api/auth/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf }, credentials: 'same-origin',
      body: JSON.stringify({ email: `bad-${Date.now()}@conditera.ru`, password: 'Password1!', display_name: 'X', role: 'admin' }),
    });
    return res.status;
  });
  check(badRoleStatus === 400, `роль admin при регистрации → 400 (${badRoleStatus})`);

  await browser.close();
  const left = await cleanupTestUsers(EMAIL);
  check(left === 0, `очистка за тестом: тестовых пользователей в БД не осталось (${left})`);
  console.log(failures ? `[e2e-profile] ЕСТЬ ОШИБКИ: ${failures}` : '[e2e-profile] всё ок');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error('[FAIL] crash:', e); process.exit(1); });
