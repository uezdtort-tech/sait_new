// Сквозная проверка входа/регистрации через OAuth-провайдеров (ТЗ §9.4).
// Поднимает mock Яндекса/VK/Google (scripts/runtime/oauth-mock.cjs, :3099) отдельным процессом,
// перезапускает Next с тестовыми секретами и прогоняет сценарии:
//   A) регистрация через Яндекс (новый аккаунт, роль client, приветственный бонус)
//   B) повторный вход тем же Яндекс-ID (тот же аккаунт, identity найдена)
//   C) конфликт email с парольным аккаунтом (автосвязка запрещена — честный отказ)
//   D) вход через VK ID (PKCE verifier реально проверяется mock-провайдером)
//   E) вход через Google (nonce из id_token сверяется)
//   E2) подмена nonce → отказ
// В конце возвращает сервер без тестовых секретов.
const { chromium } = require('playwright');
const { Client } = require('pg');
const { spawn, execSync } = require('node:child_process');

const BASE = 'http://127.0.0.1:3000';
const MOCK_PORT = 3099;
const OUT = '/home/z/my-project/download/preview';
const ROOT = '/home/z/my-project/conditera';
const fail = (m) => { console.error(`[FAIL] ${m}`); process.exitCode = 1; };

// ---------- БД ----------
async function pg() {
  const c = new Client({ connectionString: (`postgresql://postgres:${process.env.PGPASSWORD || 'postgres'}@${process.env.PGHOST || '127.0.0.1'}:${process.env.PGPORT || 5432}/${process.env.PGDATABASE || 'conditera'}`) });
  await c.connect();
  return c;
}

function oauthEnv() {
  return {
    YANDEX_CLIENT_ID: 'test-ya', YANDEX_CLIENT_SECRET: 'sec-ya',
    YANDEX_AUTHORIZE_URL: `http://127.0.0.1:${MOCK_PORT}/yandex/authorize`,
    YANDEX_TOKEN_URL: `http://127.0.0.1:${MOCK_PORT}/yandex/token`,
    YANDEX_INFO_URL: `http://127.0.0.1:${MOCK_PORT}/yandex/info`,
    VK_CLIENT_ID: 'test-vk', VK_CLIENT_SECRET: 'sec-vk',
    VK_AUTHORIZE_URL: `http://127.0.0.1:${MOCK_PORT}/vk/authorize`,
    VK_TOKEN_URL: `http://127.0.0.1:${MOCK_PORT}/vk/token`,
    VK_USERINFO_URL: `http://127.0.0.1:${MOCK_PORT}/vk/userinfo`,
    GOOGLE_CLIENT_ID: 'test-goog', GOOGLE_CLIENT_SECRET: 'sec-goog',
    GOOGLE_AUTHORIZE_URL: `http://127.0.0.1:${MOCK_PORT}/google/authorize`,
    GOOGLE_TOKEN_URL: `http://127.0.0.1:${MOCK_PORT}/google/token`,
    GOOGLE_USERINFO_URL: `http://127.0.0.1:${MOCK_PORT}/google/userinfo`,
  };
}

function restartNext(extraEnv) {
  try { execSync('pkill -f next-server || true', { stdio: 'ignore' }); } catch {}
  try { execSync('pkill -f "next start" || true', { stdio: 'ignore' }); } catch {}
  return new Promise((resolve) => {
    setTimeout(() => {
      const child = spawn('npx', ['next', 'start', '-p', '3000', '-H', '127.0.0.1'], {
        cwd: ROOT, detached: true, stdio: 'ignore',
        env: { ...process.env, ...extraEnv },
      });
      child.unref();
      const t0 = Date.now();
      const poll = () => {
        fetch(`${BASE}/api/health`).then((r) => (r.ok ? resolve() : retry())).catch(retry);
      };
      const retry = () => (Date.now() - t0 > 30000 ? resolve() : setTimeout(poll, 700));
      poll();
    }, 1500);
  });
}

async function configMock(profile, nonceMode = 'good') {
  await fetch(`http://127.0.0.1:${MOCK_PORT}/config`, { method: 'POST', body: JSON.stringify({ profile, nonceMode }) });
}


// Очистка vk-пользователя за тестом (vk-test@mail.ru) — не оставляем запись после прогона
async function cleanupOauth() {
  const c = new Client({ connectionString: (`postgresql://postgres:${process.env.PGPASSWORD || 'postgres'}@${process.env.PGHOST || '127.0.0.1'}:${process.env.PGPORT || 5432}/${process.env.PGDATABASE || 'conditera'}`) });
  await c.connect();
  // все тестовые oauth-пользователи: Яндекс (olya-test), VK (vk-test), Google (google-test)
  const uids = (await c.query(`select id from auth.users where email in ('olya-test@yandex.ru','vk-test@mail.ru','google-test@gmail.com')`)).rows.map((r) => r.id);
  for (const uid of uids) {
    for (const [t, cols] of Object.entries({
      audit_log: ['actor_user_id'], notification_deliveries: ['recipient_user_id'],
      in_app_notifications: ['user_id'], user_roles: ['user_id'], media: ['owner_id'],
      loyalty_transactions: ['account_id'], loyalty_accounts: ['user_id'],
      notification_preferences: ['user_id'],
    })) {
      for (const col of cols) {
        await c.query(`delete from public.${t} where ${col} = $1`, [uid]).catch(() => {});
      }
    }
    await c.query(`delete from auth.refresh_tokens where user_id = $1`, [uid]).catch(() => {});
    await c.query(`delete from auth.sessions where user_id = $1`, [uid]).catch(() => {});
    await c.query(`delete from auth.identities where user_id = $1`, [uid]).catch(() => {});
    await c.query(`delete from public.profiles where id = $1`, [uid]).catch(() => {});
    await c.query(`delete from auth.users where id = $1`, [uid]).catch(() => {});
  }
  await c.end();
}

(async () => {
  const db = await pg();
  const mails = `email like '%@yandex.ru' or email like '%@mail.ru' or email like '%@gmail.com'`;
  await db.query(`delete from public.audit_log where actor_user_id in (select id from auth.users where ${mails})`);
  await db.query(`delete from public.notification_deliveries where recipient_user_id in (select id from auth.users where ${mails})`);
  await db.query(`delete from public.in_app_notifications where user_id in (select id from auth.users where ${mails})`);
  await db.query(`delete from auth.users where ${mails}`);

  // mock-провайдеры — отдельным процессом, переживают падение сценариев.
  // Сначала чистим возможных зомби и дожидаемся освобождения порта.
  try { execSync('pkill -f oauth-mock || true', { stdio: 'ignore' }); } catch {}
  for (let i = 0; i < 20; i++) {
    if (!(await fetch(`http://127.0.0.1:${MOCK_PORT}/stats`).then(() => true).catch(() => false))) break;
    await new Promise((r) => setTimeout(r, 300));
  }
  const mock = spawn('node', [`${ROOT}/scripts/runtime/oauth-mock.cjs`], { stdio: 'ignore' });
  mock.on('exit', (c, s) => console.log(`[mock] ПРОЦЕСС ЗАВЕРШЁН code=${c} signal=${s}`));
  const waitMock = () => fetch(`http://127.0.0.1:${MOCK_PORT}/stats`).then(() => true).catch(() => false);
  let mockUp = false;
  for (let i = 0; i < 40 && !(mockUp = await waitMock()); i++) await new Promise((r) => setTimeout(r, 300));
  if (!mockUp) { console.error('[mock] не поднялся (возможно, порт занят)'); process.exit(1); }
  console.log(`[mock] провайдеры подняты на :${MOCK_PORT}`);
  await restartNext(oauthEnv());
  console.log('[next] перезапущен с тестовыми секретами OAuth');

  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();

  const me = () => page.evaluate(async () => (await fetch('/api/auth/me', { credentials: 'same-origin' })).json()).then((r) => r?.data?.user ?? null);
  const social = (label) => page.goto(`${BASE}/login`, { waitUntil: 'networkidle' }).then(() => page.getByRole('button', { name: label, exact: true }).first().click());

  // --- A. Регистрация через Яндекс ---
  await configMock({ id: 'ya-123', email: 'olya-test@yandex.ru', name: 'Оля Яндекова' });
  await social('Яндекс');
  await page.waitForURL(/\/cabinet$/, { timeout: 15000 });
  const olyaA = await me();
  console.log(`[A yandex] имя=${olyaA?.display_name} роли=${JSON.stringify(olyaA?.roles)} контекст=${olyaA?.active_role_context}`);
  if (olyaA?.display_name !== 'Оля Яндекова' || !olyaA?.roles?.includes('client')) fail('регистрация через Яндекс неверна');
  const idA = await db.query(`select i.provider_user_id, i.email, (select points from public.loyalty_accounts la where la.user_id=u.id) as points from auth.identities i join auth.users u on u.id=i.user_id where i.provider='yandex' and i.provider_user_id='ya-123'`);
  console.log(`[A yandex] identity: email=${idA.rows[0]?.email} бонус=${idA.rows[0]?.points}`);
  if (!idA.rows.length || idA.rows[0].email !== 'olya-test@yandex.ru' || Number(idA.rows[0].points) < 100) fail('identity/бонус после Яндекс-регистрации неверны');
  await page.screenshot({ path: `${OUT}/16-oauth-provider.png` });

  // --- B. Повторный вход тем же Яндекс-ID ---
  await page.getByRole('button', { name: 'Выйти' }).click();
  await page.waitForURL(`${BASE}/`, { timeout: 10000 });
  await social('Яндекс');
  await page.waitForURL(/\/cabinet$/, { timeout: 15000 });
  const olyaB = await me();
  console.log(`[B repeat] тот же аккаунт: ${olyaB?.id === olyaA?.id ? 'да ✓' : 'нет ✗'}`);
  if (olyaB?.id !== olyaA?.id) fail('повторный вход создал второй аккаунт');
  const lu = await db.query(`select last_used_at from auth.identities where provider='yandex' and provider_user_id='ya-123'`);
  console.log(`[B repeat] last_used_at обновлён: ${lu.rows[0]?.last_used_at ? 'да ✓' : 'нет ✗'}`);
  if (!lu.rows[0]?.last_used_at) fail('last_used_at не обновлён');

  // --- C. Конфликт email: автосвязка запрещена ---
  await page.getByRole('button', { name: 'Выйти' }).click();
  await page.waitForURL(`${BASE}/`, { timeout: 10000 });
  await configMock({ id: 'ya-999', email: 'anna@conditera.ru', name: 'Анна Дубль' });
  await social('Яндекс');
  await page.waitForURL(/oauth_error=/, { timeout: 15000 });
  const guestC = await me();
  console.log(`[C conflict] сессия не создана: ${guestC === null ? 'да ✓' : 'нет ✗'}`);
  if (guestC !== null) fail('конфликт email всё же вошёл');
  const idC = await db.query(`select count(*) as n from auth.identities where provider_user_id='ya-999'`);
  console.log(`[C conflict] identity не создана: ${Number(idC.rows[0].n) === 0 ? 'да ✓' : 'нет ✗'}`);
  if (Number(idC.rows[0].n) !== 0) fail('автосвязка по email произошла — нарушение ТЗ §9.4');

  // --- D. Вход через VK ID (PKCE) ---
  await configMock({ id: 'vk-777', email: 'vk-test@mail.ru', name: 'Пётр Викторов' });
  await social('VK');
  await page.waitForURL(/\/cabinet$/, { timeout: 15000 });
  const petr = await me();
  console.log(`[D vk] имя=${petr?.display_name}`);
  if (petr?.display_name !== 'Пётр Викторов') fail('вход через VK неверен');
  const st = await fetch(`http://127.0.0.1:${MOCK_PORT}/stats`).then((r) => r.json());
  console.log(`[D vk] PKCE проверен провайдером: ok=${st.pkceOk} fail=${st.pkceFail}`);
  if (st.pkceOk < 1 || st.pkceFail !== 0) fail('PKCE не прошёл проверку mock-провайдером');

  // --- E. Вход через Google (nonce) ---
  await configMock({ sub: 'goog-555', email: 'google-test@gmail.com', name: 'Галя Гуглова' });
  await social('Google');
  await page.waitForURL(/\/cabinet$/, { timeout: 15000 });
  const galya = await me();
  console.log(`[E google] имя=${galya?.display_name}`);
  if (galya?.display_name !== 'Галя Гуглова') fail('вход через Google неверен');

  // --- E2. Подменённый nonce → отказ ---
  await page.getByRole('button', { name: 'Выйти' }).click();
  await page.waitForURL(`${BASE}/`, { timeout: 10000 });
  await configMock({ sub: 'goog-666', email: 'evil-test@gmail.com', name: 'Злой Гость' }, 'bad');
  await social('Google');
  await page.waitForURL(/oauth_error=/, { timeout: 15000 });
  const guestE2 = await me();
  console.log(`[E2 nonce] подмена nonce отклонена: ${guestE2 === null ? 'да ✓' : 'нет ✗'}`);
  if (guestE2 !== null) fail('подменённый nonce прошёл');

  await browser.close();
  await db.end();
  mock.kill();

  // восстановление обычного сервера без тестовых секретов
  await restartNext({});
  console.log('[next] восстановлен без тестовых секретов');
  const st2 = await fetch(`${BASE}/api/auth/oauth/status`).then((r) => r.json());
  console.log('[next] провайдеры:', JSON.stringify(st2.data.providers.map((p) => `${p.provider}=${p.configured}`)));
  await cleanupOauth(); // не оставляем тестового vk-пользователя после прогона
  console.log(process.exitCode ? '[e2e-oauth] ЕСТЬ ОШИБКИ' : '[e2e-oauth] всё ок');
  process.exit(process.exitCode ?? 0);
})();
