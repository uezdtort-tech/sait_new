// Проверка прод-политики JWT_SECRET (ленивый fail-fast):
//  1) prod-сервер БЕЗ JWT_SECRET: попытка входа не создаёт сессию, в логе — наша ошибка guard-а;
//  2) prod-сервер С JWT_SECRET: вход проходит → /cabinet.
const { chromium } = require('/home/z/.npm-global/lib/node_modules/playwright');
const { spawn, execSync } = require('node:child_process');

const PORT = 3111;
const BASE = `http://127.0.0.1:${PORT}`;
const fail = (m) => { console.error(`[FAIL] ${m}`); process.exitCode = 1; };

async function startServer(withSecret) {
  try { execSync(`pkill -f next-server || true`, { stdio: 'ignore' }); } catch {}
  await new Promise((r) => setTimeout(r, 1200));
  const env = { ...process.env, NODE_ENV: 'production' };
  if (withSecret) env.JWT_SECRET = 'test-secret-for-prod-check-0123456789';
  else delete env.JWT_SECRET;
  const child = spawn('npx', ['next', 'start', '-p', String(PORT), '-H', '127.0.0.1'], { cwd: '/home/z/my-project/conditera', detached: true, stdio: 'ignore', env });
  child.unref();
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 500));
    const ok = await fetch(`${BASE}/login`).then((r) => r.ok).catch(() => false);
    if (ok) return;
  }
  throw new Error('сервер не поднялся');
}

async function tryLogin(page) {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await page.getByLabel('Электронная почта').fill('client@conditera.ru');
  await page.getByLabel('Пароль').fill('Demo1234!');
  // Форма логина определяемая по её инпуту #auth-email (в футере тоже есть <form>)
  await page.locator('form:has(#auth-email)').getByRole('button', { name: 'Войти' }).click();
  await page.waitForTimeout(2500);
  return page.url();
}

(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();

  // 1) без секрета — сессии быть не должно
  await startServer(false);
  const url1 = await tryLogin(page);
  const me1 = await page.evaluate(async () => (await fetch('/api/auth/me', { credentials: 'same-origin' })).json()).then((r) => r?.data?.user ?? null);
  console.log(`[без секрета] URL=${url1.replace(BASE, '')} сессия=${me1 ? 'ЕСТЬ (плохо)' : 'нет ✓'}`);
  if (me1) fail('вход прошёл без JWT_SECRET — политика не работает');
  if (!url1.endsWith('/login')) fail('без секрета Somehow прошёл редирект в кабинет');

  // 2) с секретом — вход работает
  await startServer(true);
  const url2 = await tryLogin(page);
  const me2 = await page.evaluate(async () => (await fetch('/api/auth/me', { credentials: 'same-origin' })).json()).then((r) => r?.data?.user ?? null);
  console.log(`[с секретом] URL=${url2.replace(BASE, '')} имя=${me2?.display_name ?? 'нет'}`);
  if (!/cabinet/.test(url2) || !me2) fail('вход с корректным JWT_SECRET не работает');

  await browser.close();
  try { execSync(`pkill -f next-server || true`, { stdio: 'ignore' }); } catch {}
  console.log(process.exitCode ? '[jwt-guard] ЕСТЬ ОШИБКИ' : '[jwt-guard] всё ок');
  process.exit(process.exitCode ?? 0);
})();
