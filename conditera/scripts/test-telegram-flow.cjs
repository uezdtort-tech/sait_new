// Мок-тест Telegram-контура без реального токена (ТЗ §Шаг 8 + §Безопасность):
//  - логика бота через dev dry-run webhook (:3000, ответы в dev_replies);
//  - реальный заказ из браузерной сессии client → /track по номеру;
//  - привязка: /api/telegram/link-code → /link КОД → /orders;
//  - свободный вопрос → RAG-ответ по базе знаний;
//  - админ-гейт /stats, /broadcast (честное состояние без channelId);
//  - fail-closed: инстанс без CONDITERA_DEV_TOOLS — 503 без секрета, 401 с неверным;
//  - Mini App: битая подпись initData → гость; корректная подпись (фейковый токен) → идентификация.
const { chromium } = require('playwright');
const { adminConnString } = require('./runtime/db-conn.cjs');
const { createHmac } = require('node:crypto');
const { spawn, execSync } = require('node:child_process');

const BASE = process.env.BASE || 'http://127.0.0.1:3000';
const DEV_SECRET = require('node:fs').readFileSync('/home/z/my-project/conditera/.env.local', 'utf8')
  .match(/^TELEGRAM_WEBHOOK_SECRET=(.+)$/m)?.[1]?.trim();
if (!DEV_SECRET) { console.error('[FAIL] TELEGRAM_WEBHOOK_SECRET не найден в .env.local'); process.exit(1); }

let failures = 0;
const ok = (m) => console.log(`  ✓ ${m}`);
const fail = (m) => { console.error(`  ✗ ${m}`); failures += 1; };
function check(cond, m) { cond ? ok(m) : fail(m); }

async function webhook(body, extraHeaders = {}, base = BASE) {
  const res = await fetch(`${base}/api/telegram/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-telegram-bot-api-secret-token': DEV_SECRET, ...extraHeaders },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}

const mkUpdate = (id, text, chatId = 777001) => ({
  update_id: id,
  message: { chat: { id: chatId, type: 'private' }, text, from: { id: chatId, username: 'test_user', first_name: 'Тест' } },
});

const replyText = (r) => (r?.data?.dev_replies?.[0]?.text ?? '');
const replyAll = (r) => (r?.data?.dev_replies ?? []).map((x) => x.text).join('\n');

const killPort = (port) => {
  try {
    const out = execSync(`ss -ltnp | grep ':${port} ' | grep -o 'pid=[0-9]*' | cut -d= -f2 | sort -u`).toString().trim();
    for (const pid of out.split('\n').filter(Boolean)) { try { process.kill(Number(pid), 'SIGKILL'); } catch {} }
  } catch {}
};
const waitPortFree = async (port) => { for (let i = 0; i < 20; i++) { await new Promise((r) => setTimeout(r, 300)); const busy = execSync(`ss -ltn | grep -c ':${port} ' || true`).toString().trim(); if (busy === '0') return; } };

async function main() {
  console.log('--- 1. Базовые команды (dev dry-run) ---');
  let r = await webhook(mkUpdate(1, '/start'));
  check(r.status === 200 && /Привет/.test(replyText(r)), `/start: приветствие (${r.status})`);
  r = await webhook(mkUpdate(2, '/help'));
  check(/track/.test(replyText(r)) && /link/.test(replyText(r)), '/help: список команд');
  r = await webhook(mkUpdate(3, '/catalog'));
  check(/\/catalog$/.test(replyText(r).trim()), '/catalog: ссылка');
  r = await webhook(mkUpdate(4, '/support'));
  check(/Поддержка/.test(replyText(r)), '/support: контакты');
  r = await webhook(mkUpdate(5, '/unknowncmd'));
  check(/Неизвестная команда/.test(replyText(r)), 'неизвестная команда отклонена');

  console.log('--- 2. Заказ из браузерной сессии → /track ---');
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await page.getByLabel('Электронная почта').fill('client@conditera.ru');
  await page.getByLabel('Пароль', { exact: true }).fill('Demo1234!');
  await page.locator('form:has(#auth-email)').getByRole('button', { name: 'Войти' }).click();
  await page.waitForURL('**/cabinet', { timeout: 15000 });
  const cookies = await ctx.cookies();
  const csrf = cookies.find((c) => c.name === 'conditera-csrf')?.value;
  const access = cookies.find((c) => c.name === 'conditera-access')?.value;
  check(!!csrf && !!access, 'сессия client получена (куки есть)');
  // Товар из сида — прямым запросом к БД (публичный каталог — server-side SQL, API-список кабинетный)
  const { Client } = require('pg');
  const pgc = new Client({ connectionString: adminConnString() });
  await pgc.connect();
  const prodRow = await pgc.query(`select id from public.products where is_active = true and moderation_state = 'approved' order by created_at limit 1`);
  await pgc.end();
  const productId = prodRow.rows[0]?.id;
  check(!!productId, `товар из каталога получен (${productId ? 'ok' : 'нет'})`);
  // Ссылки «Открыть» не нужны: лог создания заказа
  let orderNumber = null;
  if (productId) {
    // POST из браузерного контекста: double-submit CSRF требует куку + header вместе
    const created = await page.evaluate(async (pid) => {
      const csrf = document.cookie.split('; ').find((c) => c.startsWith('conditera-csrf='))?.split('=')[1] ?? '';
      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': decodeURIComponent(csrf) },
        credentials: 'same-origin',
        body: JSON.stringify({
          items: [{ productId: pid, qty: 1 }], delivery_method: 'pickup',
          contact_name: 'Тест Клиент', contact_phone: '+7 999 000-00-00', payment_method_hint: 'card',
          idempotency_key: `tg-test-${Date.now()}`,
        }),
      });
      return { status: res.status, body: await res.json() };
    }, productId);
    if (created.status !== 201) console.log('  [order response]', created.status, JSON.stringify(created.body).slice(0, 160));
    orderNumber = created.body?.data?.order_number ?? null;
    check(created.status === 201 && /^UK-\d{4}-\d{4}$/.test(orderNumber ?? ''), `заказ создан, номер ${orderNumber ?? '—'} (${created.status})`);
  }
  r = await webhook(mkUpdate(6, 'track')); // без слэша — RAG, не /track
  r = await webhook(mkUpdate(7, '/track'));
  check(/Укажите номер/.test(replyText(r)), '/track без номера: подсказка');
  r = await webhook(mkUpdate(8, '/track UK-9999-9999'));
  check(/не найден/.test(replyText(r)), '/track несуществующий: честный отказ');
  if (orderNumber) {
    r = await webhook(mkUpdate(9, `/track ${orderNumber}`));
    check(/Статус/.test(replyText(r)) && /новый/.test(replyText(r)), `/track ${orderNumber}: статус «новый»`);
  }

  console.log('--- 3. Привязка аккаунта: код → /link → /orders ---');
  const linkData = await page.evaluate(async () => (await fetch('/api/telegram/link-code', { credentials: 'same-origin' })).json());
  const linkCode = linkData?.data?.code;
  if (!linkCode) console.log('  [link-code response]', JSON.stringify(linkData).slice(0, 160));
  check(!!linkCode && /^[A-Z0-9]{8}$/.test(linkCode), `link-code выдан: ${linkCode ?? '—'}`);
  if (linkCode) {
    r = await webhook(mkUpdate(10, `/link ${linkCode.toLowerCase()}`));
    check(/привязан/.test(replyText(r)), '/link: аккаунт привязан (регистронезависимо)');
    r = await webhook(mkUpdate(11, `/link ${linkCode}`));
    check(/не найден или уже использован/.test(replyText(r)), 'повторный /link: код одноразовый');
    r = await webhook(mkUpdate(12, '/orders'));
    check(/последние заказы/i.test(replyText(r)) && new RegExp(orderNumber ?? '\\d').test(replyText(r)), '/orders: заказ виден');
    r = await webhook(mkUpdate(13, '/unlink'));
    check(/отвязан/.test(replyText(r)), '/unlink работает');
  }

  console.log('--- 4. Свободный вопрос → RAG ---');
  r = await webhook(mkUpdate(14, 'как оплатить заказ?'));
  check(/баз[аы] знаний|статья|Документ/i.test(replyText(r)), `RAG-ответ по базе знаний (${replyText(r).slice(0, 60)}…)`);

  console.log('--- 5. Админ-гейт ---');
  r = await webhook(mkUpdate(15, '/stats'));
  check(/только для администраторов/.test(replyText(r)), '/stats от гостя: отказ');
  r = await webhook(mkUpdate(16, '/stats', 999999001)); // ADMIN_CHAT_IDS из .env.local
  check(/Статистика платформы/.test(replyText(r)), '/stats от админа: статистика');
  r = await webhook(mkUpdate(17, '/broadcast Привет из теста', 999999001));
  check(/TELEGRAM_CHANNEL_ID не задан/.test(replyText(r)), '/broadcast: честное состояние без channelId');
  r = await webhook(mkUpdate(18, '/health', 999999001));
  check(/Сервисы платформы/.test(replyText(r)), '/health: статус');

  console.log('--- 6. Mini App: HMAC подпись initData ---');
  const fakeToken = '123456789:TEST_FAKE_TOKEN_FOR_SIGNATURE_CHECK';
  const params = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), query_id: 'AAH', user: JSON.stringify({ id: 777001, first_name: 'Тест' }) });
  const secret = createHmac('sha256', 'WebAppData').update(fakeToken).digest();
  const goodHash = createHmac('sha256', secret).update([...params.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('\n')).digest('hex');
  const webappRes = async (hash) => {
    const res = await fetch(`${BASE}/api/telegram/webapp`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData: params.toString() + `&hash=${hash}` }),
    });
    return { status: res.status, data: await res.json() };
  };
  let w = await webappRes('deadbeef');
  check(w.status === 200 && w.data?.data?.guest === true, 'битая подпись → гость (fail-closed)');
  w = await webappRes(goodHash);
  // На :3000 токен пуст → no_token → тоже гость; подпись проверим на инстансе :3002 с фейковым токеном
  check(w.status === 200 && w.data?.data?.guest === true, 'без TELEGRAM_BOT_TOKEN → гость (fail-closed)');
  await browser.close();

  console.log('--- 7. Fail-closed прод-гейт (инстанс :3002 без dev-флага и без .env.local) ---');
  killPort(3002);
  await waitPortFree(3002);
  await new Promise((r) => setTimeout(r, 1800));
  // Чистая папка: .next и конфиги — КОПИИ (Next realPath'ит symlink'и и находил .env.local оригинала)
  execSync('mkdir -p /tmp/tg-prod3002 && for f in node_modules public; do ln -sfn /home/z/my-project/conditera/$f /tmp/tg-prod3002/$f; done && rm -rf /tmp/tg-prod3002/.next && cp -r /home/z/my-project/conditera/.next /tmp/tg-prod3002/.next && rm -f /tmp/tg-prod3002/package.json /tmp/tg-prod3002/next.config.ts && cp /home/z/my-project/conditera/package.json /home/z/my-project/conditera/next.config.ts /tmp/tg-prod3002/');
  spawn('npx', ['next', 'start', '-p', '3002', '-H', '127.0.0.1'], {
    cwd: '/tmp/tg-prod3002', detached: true, stdio: 'ignore',
    env: { ...process.env, NODE_ENV: 'production', TELEGRAM_BOT_TOKEN: fakeToken, TELEGRAM_WEBHOOK_SECRET: '', CONDITERA_DEV_TOOLS: '' },
  }).unref();
  let up = false;
  for (let i = 0; i < 30 && !up; i++) { await new Promise((r) => setTimeout(r, 500)); up = await fetch('http://127.0.0.1:3002/api/health').then((r) => r.ok).catch(() => false); }
  check(up, 'прод-инстанс :3002 поднят');
  const noSecret = await fetch('http://127.0.0.1:3002/api/telegram/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(mkUpdate(100, '/start')) });
  check(noSecret.status === 503, `без секрета в проде → 503 (${noSecret.status})`);
  const badSecret = await webhook(mkUpdate(101, '/start'), { 'x-telegram-bot-api-secret-token': 'wrong-secret-value-123456' }, 'http://127.0.0.1:3002');
  check(badSecret.status === 503, `неверный секрет при отсутствии валидного → 503 (${badSecret.status})`);
  // HMAC-подпись initData на прод-инстансе: корректная подпись под фейковый токен → идентификация
  const w2 = await fetch('http://127.0.0.1:3002/api/telegram/webapp', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ initData: params.toString() + `&hash=${goodHash}` }),
  }).then((res) => res.json());
  check(JSON.stringify(w2).includes('777001'),
    `корректная подпись: telegram_user распознан (${JSON.stringify(w2).slice(0, 80)})`);
  // Инстанс :3003 с ВАЛИДНЫМ секретом: несовпадение хедера → 401
  killPort(3003);
  await waitPortFree(3003);
  await new Promise((r) => setTimeout(r, 1500));
  spawn('npx', ['next', 'start', '-p', '3003', '-H', '127.0.0.1'], {
    cwd: '/home/z/my-project/conditera', detached: true, stdio: 'ignore',
    env: { ...process.env, NODE_ENV: 'production', TELEGRAM_BOT_TOKEN: '', TELEGRAM_WEBHOOK_SECRET: DEV_SECRET, CONDITERA_DEV_TOOLS: '' },
  }).unref();
  up = false;
  for (let i = 0; i < 30 && !up; i++) { await new Promise((r) => setTimeout(r, 500)); up = await fetch('http://127.0.0.1:3003/api/health').then((r) => r.ok).catch(() => false); }
  check(up, 'инстанс :3003 с валидным секретом поднят');
  const mismatch = await webhook(mkUpdate(102, '/start'), { 'x-telegram-bot-api-secret-token': 'wrong-secret-value-123456' }, 'http://127.0.0.1:3003');
  check(mismatch.status === 401, `несовпадение секрета → 401 (${mismatch.status})`);
  const goodMatch = await webhook(mkUpdate(103, '/start'), {}, 'http://127.0.0.1:3003');
  check(goodMatch.status === 200 && goodMatch.data?.ok === true, `верный секрет → 200 ok (${goodMatch.status})`);
  try { execSync('pkill -f "next start -p 3003"', { stdio: 'ignore' }); } catch {}
  try { execSync('pkill -f "next start -p 3002"', { stdio: 'ignore' }); } catch {}

  console.log(failures ? `[telegram-flow] ЕСТЬ ОШИБКИ: ${failures}` : '[telegram-flow] всё ок');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error('[FAIL] crash:', e); process.exit(1); });
