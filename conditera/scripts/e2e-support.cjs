// E2E чата поддержки: аноним → приглашение войти; создание обращения клиентом;
// realtime через основной gateway (:3000 → :3030); ответ поддержки без перезагрузки;
// история доступна после re-login (данные из БД).
const { chromium } = require('playwright');

const { adminConnString } = require('./runtime/db-conn.cjs');
const BASE = process.env.BASE || 'http://127.0.0.1:3000';
const SUBJ = `Тест чата e2e ${Date.now()}`;
let failures = 0;
const ok = (m) => console.log(`  ✓ ${m}`);
const fail = (m) => { console.error(`  ✗ ${m}`); failures += 1; };
const check = (c, m) => (c ? ok(m) : fail(m));

async function login(page, email) {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await page.getByLabel('Электронная почта').fill(email);
  await page.getByLabel('Пароль', { exact: true }).fill('Demo1234!');
  await page.locator('form:has(#auth-email)').getByRole('button', { name: 'Войти' }).click();
  await page.waitForURL(/cabinet|support/, { timeout: 15000 });
}

async function logout(ctx) {
  await ctx.clearCookies();
}

async function main() {
  const browser = await chromium.launch();

  console.log('--- 1. Аноним: приглашение войти вместо ошибки ---');
  const anon = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  await anon.goto(`${BASE}/support`, { waitUntil: 'networkidle' });
  const anonText = await anon.locator('main, body').first().innerText();
  check(anonText.includes('Обращения доступны после входа'), 'аноним: «Обращения доступны после входа»');
  check(!anonText.includes('Ошибка загрузки обращений'), 'старой ошибки «Ошибка загрузки обращений» нет');
  check(await anon.locator('a[href="/login?next=/support"]').count() === 1, 'кнопка входа ведёт на /login?next=/support');
  await anon.context().close();

  console.log('--- 2. Клиент: создание обращения + realtime ---');
  const clientCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const client = await clientCtx.newPage();
  await login(client, 'client@conditera.ru');
  await client.goto(`${BASE}/support`, { waitUntil: 'domcontentloaded' });
  await client.getByLabel('Тема обращения').fill(SUBJ);
  await client.getByLabel('Описание обращения').fill('Здравствуйте! Заказ №123 — уточните дату доставки.');
  await client.getByRole('button', { name: 'Создать' }).click();
  check(await client.waitForSelector('text=Обращение создано', { timeout: 8000 }).then(() => true).catch(() => false), 'обращение создано (toast)');
  // список обращений обновляется асинхронно после создания — ждём появление треда, а не мгновенный count
  let listHasThread = 0;
  for (let i = 0; i < 10; i++) {
    listHasThread = await client.locator('aside', { hasText: 'Мои обращения' }).getByText(SUBJ, { exact: false }).count();
    if (listHasThread >= 1) break;
    await client.waitForTimeout(1000);
  }
  check(listHasThread >= 1, 'тред появился в списке обращений');
  check(await client.waitForSelector('text=уточните дату доставки', { timeout: 8000 }).then(() => true).catch(() => false), 'первое сообщение видно (история из БД)');
  const connected = await client.waitForSelector('text=подключено', { timeout: 20000 }).then(() => true).catch(() => false);
  check(connected, 'socket.io подключился через основной gateway (:3000 → :3030)');
  await client.getByLabel('Текст сообщения').fill('Спасибо, жду ответа.');
  await client.getByRole('button', { name: 'Отправить' }).click();
  check(await client.waitForSelector('text=Спасибо, жду ответа.', { timeout: 8000 }).then(() => true).catch(() => false), 'сообщение клиента отправлено и показано');

  console.log('--- 3. Поддержка: видит обращение, отвечает realtime ---');
  const supportCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const support = await supportCtx.newPage();
  await login(support, 'support@conditera.ru');
  await support.goto(`${BASE}/support`, { waitUntil: 'domcontentloaded' });
  check(await support.waitForSelector('text=Обращения пользователей', { timeout: 8000 }).then(() => true).catch(() => false), 'саппорт: список «Обращения пользователей»');
  await support.locator('aside').getByText(SUBJ, { exact: false }).first().click();
  check(await support.waitForSelector('text=уточните дату доставки', { timeout: 8000 }).then(() => true).catch(() => false), 'саппорт: история клиента загружена из БД');
  check(await support.waitForSelector('text=подключено', { timeout: 20000 }).then(() => true).catch(() => false), 'саппорт: socket подключён');
  await support.getByLabel('Текст сообщения').fill('Добрый день! Доставка назначена на завтра до 18:00.');
  await support.getByRole('button', { name: 'Отправить' }).click();
  check(await support.waitForSelector('text=Доставка назначена на завтра', { timeout: 8000 }).then(() => true).catch(() => false), 'саппорт: ответ отправлен');
  // Realtime у клиента: сообщение поддержки появляется БЕЗ перезагрузки
  const realtime = await client.waitForSelector('text=Доставка назначена на завтра', { timeout: 15000 }).then(() => true).catch(() => false);
  check(realtime, 'realtime: ответ поддержки пришёл клиенту без перезагрузки');

  console.log('--- 4. История при повторном входе ---');
  const msgCountBefore = await client.locator('section[aria-label="Чат"] .max-w-\\[85\\%\\]').count();
  await logout(clientCtx);
  const client2 = await clientCtx.newPage();
  await login(client2, 'client@conditera.ru');
  await client2.goto(`${BASE}/support`, { waitUntil: 'domcontentloaded' });
  await client2.locator('aside').getByText(SUBJ, { exact: false }).first().click();
  check(await client2.waitForSelector('text=уточните дату доставки', { timeout: 8000 }).then(() => true).catch(() => false), 're-login: первое сообщение из истории');
  check(await client2.waitForSelector('text=Доставка назначена на завтра', { timeout: 8000 }).then(() => true).catch(() => false), 're-login: ответ поддержки тоже в истории');
  const msgCountAfter = await client2.locator('section[aria-label="Чат"] .max-w-\\[85\\%\\]').count();
  check(msgCountAfter >= msgCountBefore && msgCountAfter >= 2, `все сообщения на месте (${msgCountAfter})`);
  await client2.context().close();

  console.log('--- 5. Сообщения реально в БД ---');
  const { Client } = require('pg');
  const c = new Client({ connectionString: adminConnString() });
  await c.connect();
  const rows = await c.query(`select count(*)::int as n from public.chat_messages m join public.chat_threads t on t.id = m.thread_id where t.subject = $1`, [SUBJ]);
  check(rows.rows[0].n >= 3, `в БД сохранено сообщений: ${rows.rows[0].n} (≥3)`);
  await c.end();

  await browser.close();
  console.log(failures ? `[e2e-support] ЕСТЬ ОШИБКИ: ${failures}` : '[e2e-support] всё ок');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error('[FAIL] crash:', e); process.exit(1); });
