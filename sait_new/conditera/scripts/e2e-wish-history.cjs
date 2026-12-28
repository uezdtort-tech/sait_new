// E2E «История желаний» (ТЗ §6.3): сохранение контекста, доступ только владельца,
// просмотр, повторный подбор с исходными условиями, перенос контекста в конструктор.
const { chromium } = require('playwright');
const { Client } = require('pg');

const BASE = process.env.BASE || 'http://127.0.0.1:3000';
const OUT = '/tmp/e2e-wish-history';
require('fs').mkdirSync(OUT, { recursive: true });
let failures = 0;
const ok = (m) => console.log(`  ✓ ${m}`);
const fail = (m) => { console.error(`  ✗ ${m}`); failures += 1; };
const check = (c, m) => (c ? ok(m) : fail(m));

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
  const clientEmail = 'client@conditera.ru';
  await pg(`delete from public.wishes where user_id = (select id from auth.users where email = $1)`, [clientEmail]);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const p = await ctx.newPage();

  console.log('--- 1. Желание сохраняется с контекстом ---');
  await login(p, clientEmail);
  await p.goto(`${BASE}/wish`, { waitUntil: 'domcontentloaded' });
  await p.getByLabel('Описание желания').fill('Нужен свадебный двухъярусный торт на 40 гостей, без мастики, ягоды');
  await p.locator('#wish-budget').fill('15000');
  await p.locator('#wish-date').fill('2027-06-12');
  await p.locator('#wish-city').fill('Тула');
  await p.getByRole('button', { name: /Подобрать для меня/ }).click();
  await p.waitForSelector('text=/Понял вашу задачу|По вашему описанию|В каталоге нет/', { timeout: 15000 });
  const dbWish = (await pg(`select id, budget_minor, event_date, city from public.wishes order by created_at desc limit 1`)).rows[0];
  check(!!dbWish?.id && dbWish.budget_minor === '1500000' && dbWish.city === 'Тула' && new Date(dbWish.event_date).toISOString().startsWith('2027-06-12'), 'желание сохранено с бюджетом/датой/городом');

  console.log('--- 2. Список и просмотр в кабинете ---');
  await p.goto(`${BASE}/cabinet/wishes`, { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(800);
  check(await p.getByText('свадебный двухъярусный', { exact: false }).first().isVisible().catch(() => false), 'желание видно в «Мои желания»');
  await p.getByText('свадебный двухъярусный', { exact: false }).first().click();
  await p.waitForTimeout(1200);
  check(p.url().includes('/cabinet/wishes/'), 'детальная страница желания открыта');
  check(await p.getByText('15 000', { exact: false }).first().isVisible().catch(() => false), 'бюджет отображается');
  check(await p.getByText('12.06.2027').first().isVisible().catch(() => false), 'дата события отображается');
  await p.screenshot({ path: `${OUT}/01-wish-detail.png`, fullPage: true });

  console.log('--- 3. Повторный подбор с исходными условиями (?from=) ---');
  const repeatLink = p.getByRole('link', { name: /Повторить подбор/ }).first();
  check(await repeatLink.isVisible().catch(() => false), 'доступно «Повторить подбор»');
  await repeatLink.click();
  await p.waitForTimeout(1200);
  check((await p.getByLabel('Описание желания').inputValue()).includes('двухъярусный'), 'описание предзаполнено из истории');
  check((await p.locator('#wish-budget').inputValue()) === '15000', 'бюджет предзаполнен');
  check((await p.locator('#wish-date').inputValue()).startsWith('2027-06-12'), 'дата предзаполнена');
  await p.screenshot({ path: `${OUT}/02-wish-repeat.png`, fullPage: true });

  console.log('--- 4. Контекст переносится в конструктор ---');
  await p.goto(`${BASE}/wish`, { waitUntil: 'domcontentloaded' });
  await p.getByLabel('Описание желания').fill('Индивидуальный торт в стиле единорогов, ничего готового не подходит');
  await p.getByRole('button', { name: /Подобрать для меня/ }).click();
  await p.waitForSelector('text=/Понял вашу задачу|По вашему описанию|В каталоге нет/', { timeout: 15000 });
  const goBuilder = p.getByRole('button', { name: /Описать индивидуальный заказ/ }).first();
  check(await goBuilder.isVisible().catch(() => false), 'есть путь к индивидуальному заказу');
  await goBuilder.click();
  await p.waitForURL(/\/constructor/, { timeout: 15000 });
  await p.waitForTimeout(1500);
  const commentVal = await p.locator('#cb-comment').inputValue();
  check(commentVal.includes('единорогов'), 'описание желания подставлено в комментарий конструктора');
  await p.screenshot({ path: `${OUT}/03-builder-prefilled.png`, fullPage: true });

  console.log('--- 5. Чужое желание недоступно (сценарий E1) ---');
  const otherWish = (await pg(
    `insert into public.wishes(user_id, text) values ((select id from auth.users where email='studio@conditera.ru'), 'Секретное желание другого пользователя кондитера') returning id`
  )).rows[0].id;
  await p.goto(`${BASE}/cabinet/wishes/${otherWish}`, { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(800);
  check(await p.getByText('Секретное желание', { exact: false }).isVisible().catch(() => false) === false, 'чужое желание не отображается (404)');

  await browser.close();
  await pg(`delete from public.wishes where user_id in (select id from auth.users where email in ('client@conditera.ru','studio@conditera.ru'))`);
  console.log(failures ? `[e2e-wish-history] ЕСТЬ ОШИБКИ: ${failures}` : '[e2e-wish-history] всё ок');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error('[FAIL] crash:', e?.message ?? e); process.exit(1); });
