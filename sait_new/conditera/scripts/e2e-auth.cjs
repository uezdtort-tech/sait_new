// E2E авторизации: модалка с вкладками, соцкнопки (честное «не настроено»),
// email-вход с ролевым редиректом (кондитер → /cabinet/catalog, клиент → /cabinet),
// восстановление пароля через вкладку. Скриншоты → download/preview/.
const { chromium } = require('playwright');
const { Client } = require('pg');

const BASE = process.env.BASE || 'http://127.0.0.1:3000';
// Скриншоты прогона — в runtime-логи (не в git-отслеживаемый download/preview: §10 — временные
// результаты тестов не должны перезаписывать отслеживаемые файлы)
const OUT = 'runtime/logs/auth-flow';
require('fs').mkdirSync(OUT, { recursive: true });
const fail = (m) => { console.error(`[FAIL] ${m}`); process.exitCode = 1; };

async function pgCleanup() {
  const c = new Client({ connectionString: (`postgresql://postgres:${process.env.PGPASSWORD || 'postgres'}@${process.env.PGHOST || '127.0.0.1'}:${process.env.PGPORT || 5432}/${process.env.PGDATABASE || 'conditera'}`) });
  await c.connect();
  await c.query(`delete from public.audit_log where actor_user_id in (select id from auth.users where email like '%auth-e2e%')`);
  await c.query(`delete from public.notification_deliveries where recipient_user_id in (select id from auth.users where email like '%auth-e2e%')`);
  await c.query(`delete from public.in_app_notifications where user_id in (select id from auth.users where email like '%auth-e2e%')`);
  await c.query(`delete from auth.users where email like '%auth-e2e%'`);
  await c.end();
}

(async () => {
  await pgCleanup();
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
  page.on('response', (r) => { if (r.url().includes('/api/auth/') && r.request().method() !== 'GET') console.log(`[api] ${r.request().method()} ${r.url().slice(21)} ${r.status()}`); });
  page.on('console', (m) => { if (m.type() === 'error') console.log('[console-err]', m.text().slice(0, 140)); });

  // --- 1. Модалка с главной: кнопка «Войти» открывает диалог с вкладками ---
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor({ state: 'visible', timeout: 5000 });
  const tabs = await dialog.getByRole('tab').count();
  const socials = await dialog.getByRole('button', { name: /Яндекс|VK|Google/ }).count();
  console.log(`[modal] вкладок=${tabs} соцкнопок=${socials}`);
  if (tabs !== 3) fail('в модалке не 3 вкладки');
  if (socials < 3) fail('в модалке нет трёх соцкнопок');
  await page.screenshot({ path: `${OUT}/14-auth-modal.png` });

  // --- 2. Регистрация через вкладку: новый клиент → /cabinet ---
  await dialog.getByRole('tab', { name: 'Регистрация' }).click();
  await dialog.locator('#auth-name').fill('Ева Тестовая');
  await dialog.locator('#auth-reg-email').fill('eva-auth-e2e@conditera.ru');
  await dialog.locator('#auth-reg-password').fill('EvaTest2026!');
  await dialog.getByRole('button', { name: 'Зарегистрироваться' }).click();
  // Окно лимита регистрации (60 с) может быть «горячим» от предыдущих прогонов:
  // при 429 ждём протухание окна и повторяем ровно один раз.
  try {
    await page.waitForURL('**/cabinet', { timeout: 10000 });
  } catch {
    const limited = await page.evaluate(async () => {
      const c = await (await fetch('/api/csrf', { credentials: 'same-origin' })).headers.get('set-cookie');
      return true;
    });
    console.log('[register] возможно 429: пауза 61 с и повтор');
    await page.waitForTimeout(61_000);
    await dialog.locator('#auth-reg-email').fill('eva-auth-e2e@conditera.ru');
    await dialog.locator('#auth-reg-password').fill('EvaTest2026!');
    await dialog.getByRole('button', { name: 'Зарегистрироваться' }).click();
    await page.waitForURL('**/cabinet', { timeout: 15000 });
  }
  console.log('[register] redirect → /cabinet ✓');
  const cabinetUser = await page.evaluate(async () => (await fetch('/api/auth/me', { credentials: 'same-origin' })).json());
  const registeredName = cabinetUser?.data?.user?.display_name;
  console.log(`[register] me.display_name=${registeredName}`);
  if (registeredName !== 'Ева Тестовая') fail('после регистрации /api/auth/me вернул не того пользователя');

  // --- 3. Выход; соцкнопка Яндекс → честное объяснение на /login?oauth_unavailable=… ---
  await page.getByRole('button', { name: 'Выйти' }).click();
  await page.waitForURL(`${BASE}/`, { timeout: 10000 });
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Яндекс', exact: false }).first().click();
  await page.waitForURL(/oauth_unavailable=/, { timeout: 10000 });
  console.log('[oauth yandex] честный редирект на /login?oauth_unavailable=Яндекс ✓');

  // --- 4. Восстановление пароля Евы: вкладка → dev-токен → смена пароля → вход с новым паролем ---
  await page.getByRole('tab', { name: 'Восстановление' }).click();
  await page.locator('#auth-recover-email').fill('eva-auth-e2e@conditera.ru');
  await page.getByRole('button', { name: 'Восстановить пароль' }).click();
  const tokenInput = page.locator('#auth-reset-token');
  await tokenInput.waitFor({ state: 'visible', timeout: 8000 });
  const devToken = await tokenInput.inputValue();
  console.log(`[recover] dev-токен выдан: ${devToken ? 'да (' + devToken.slice(0, 6) + '…)' : 'нет'}`);
  if (!devToken) fail('dev-токен восстановления не получен');
  await page.locator('#auth-new-password').fill('EvaNewPass2026!');
  await page.getByRole('button', { name: 'Сменить пароль' }).click();
  await page.getByRole('tab', { name: 'Вход' }).waitFor({ state: 'visible', timeout: 5000 });
  await page.screenshot({ path: `${OUT}/15-auth-recovery.png` });

  await page.locator('#auth-email').fill('eva-auth-e2e@conditera.ru');
  await page.locator('#auth-password').fill('EvaNewPass2026!');
  await page.locator('form:has(#auth-email) button[type="submit"]').click();
  await page.waitForURL('**/cabinet', { timeout: 10000 });
  console.log('[recover] вход с новым паролем → /cabinet ✓');

  // старый пароль больше не работает
  await page.getByRole('button', { name: 'Выйти' }).click();
  await page.waitForURL(`${BASE}/`, { timeout: 10000 });
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  const d2 = page.getByRole('dialog');
  await d2.getByRole('tab', { name: 'Вход' }).click();
  await d2.locator('#auth-email').fill('eva-auth-e2e@conditera.ru');
  await d2.locator('#auth-password').fill('EvaTest2026!');
  await d2.locator('form:has(#auth-email) button[type="submit"]').click();
  await page.waitForTimeout(1500);
  const oldPassRejected = await d2.locator('button[type="submit"]').isVisible().catch(() => false);
  console.log(`[recover] старый пароль отклонён: ${oldPassRejected ? 'да ✓' : 'нет ✗'}`);
  if (!oldPassRejected) fail('старый пароль всё ещё работает');
  await page.keyboard.press('Escape');

  // --- 5. Вход кондитером через модалку: редирект в кабинет каталога ---
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  const d3 = page.getByRole('dialog');
  await d3.waitFor({ state: 'visible', timeout: 5000 });
  await d3.locator('#auth-email').fill('anna@conditera.ru');
  await d3.locator('#auth-password').fill('Demo1234!');
  await d3.locator('form:has(#auth-email) button[type="submit"]').click();
  try {
    await page.waitForURL(/cabinet\/catalog/, { timeout: 12000 });
    console.log('[login conditer] редирект → /cabinet/catalog ✓');
  } catch {
    console.error(`[login conditer] не дождались /cabinet/catalog, url=${page.url()}`);
    const toasts = await page.locator('[data-sonner-toast]').allTextContents().catch(() => []);
    console.error(`[login conditer] toasts=${JSON.stringify(toasts)}`);
    fail('кондитер не попал в кабинет каталога');
  }

  await browser.close();
  await pgCleanup(); // не оставляем тестовых пользователей после прогона
  console.log(process.exitCode ? '[e2e-auth] ЕСТЬ ОШИБКИ' : '[e2e-auth] всё ок');
})();
