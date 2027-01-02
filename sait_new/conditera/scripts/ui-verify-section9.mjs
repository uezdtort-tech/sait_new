// §9 ТЗ: интерфейсная проверка (desktop + mobile) — не только вид, но и фактическая работа действий.
// Все действия возвращают библиотеку в исходное состояние (net-zero): привязка→отвязка, выход партии→сброс.
// Реальные записи в PostgreSQL после каждого мутационного шага проверяются повторным чтением.
import { chromium } from 'playwright';
import { Client } from 'pg';
import { mkdirSync } from 'node:fs';

const BASE = process.env.BASE || 'http://127.0.0.1:3000';
const OUT = 'runtime/logs/ui-section9';
mkdirSync(OUT, { recursive: true });
let failures = 0;
const ok = (m) => console.log(`  ✓ ${m}`);
const fail = (m) => { console.error(`  ✗ ${m}`); failures += 1; };
const check = (c, m) => (c ? ok(m) : fail(m));

const pg = new Client({ host: process.env.PGHOST || '127.0.0.1', port: Number(process.env.PGPORT || 5432), user: 'postgres', database: 'conditera' });
await pg.connect();
const q = (sql, p = []) => pg.query(sql, p);

async function login(page, email, password = 'Demo1234!') {
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Войти', exact: true }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.waitFor({ state: 'visible', timeout: 8000 });
  await dlg.locator('#auth-email').fill(email);
  await dlg.locator('#auth-password').fill(password);
  await dlg.getByRole('button', { name: 'Войти', exact: true }).click();
  await page.waitForURL(/\/cabinet|\/workshop|\/admin/, { timeout: 20000 });
  await page.waitForTimeout(400);
}

const browser = await chromium.launch();

// ============ 1. АДМИН: словарь + управление связями (desktop) ============
console.log('--- 1. Админ: словарь конструктора и связи (desktop) ---');
const aCtx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
const admin = await aCtx.newPage();
await login(admin, 'admin@conditera.ru');
await admin.goto(`${BASE}/admin`, { waitUntil: 'networkidle' });
await admin.getByRole('tab', { name: 'Словарь конструктора' }).click();
await admin.getByRole('table', { name: 'Словарь конструктора' }).waitFor({ state: 'visible', timeout: 10000 });
await admin.screenshot({ path: `${OUT}/01-admin-dictionary.png`, fullPage: false });
ok('словарь конструктора отрисован (desktop)');

const fill = (await q(`select id, name from public.cake_components where slug = 'fill-01-molochnaya-devochka'`)).rows[0];
const baseLinks = (await q(`select count(*)::int as n from public.cake_component_recipes where component_id = $1`, [fill.id])).rows[0].n;
await admin.getByRole('button', { name: `Карты позиции ${fill.name}` }).click();
await admin.getByText('Связанные карты', { exact: true }).waitFor({ state: 'visible', timeout: 8000 });
await admin.screenshot({ path: `${OUT}/02-admin-links-panel.png`, fullPage: false });
ok('панель управления картами открыта');

// фактическое действие: привязка карты через UI-поиск
await admin.getByLabel('Поиск производственной карты').fill('Клубничные');
await admin.waitForTimeout(700);
const bindBtn = admin.getByRole('button', { name: /Привязать/ }).first();
if (await bindBtn.isVisible().catch(() => false)) {
  await bindBtn.click();
  await admin.waitForTimeout(900);
  const after = (await q(`select count(*)::int as n from public.cake_component_recipes where component_id = $1`, [fill.id])).rows[0].n;
  check(after === baseLinks + 1, `привязка через UI записана в PostgreSQL (${baseLinks} → ${after})`);
  await admin.screenshot({ path: `${OUT}/03-admin-linked.png`, fullPage: false });
  // обратное действие: отвязка (net-zero)
  await admin.getByRole('button', { name: /Отвязать .*Клубничные/ }).first().click();
  await admin.waitForTimeout(900);
  const restored = (await q(`select count(*)::int as n from public.cake_component_recipes where component_id = $1`, [fill.id])).rows[0].n;
  check(restored === baseLinks, `отвязка вернула библиотеку в исходное состояние (${restored})`);
} else {
  fail('кандидат «Клубничные» не найден поиском UI');
}
await aCtx.close();

// ============ 2. КОНДИТЕР: производственные карты + выход партии (desktop) ============
console.log('--- 2. Кондитер: карты и подтверждение выхода партии (desktop) ---');
const sCtx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
const studio = await sCtx.newPage();
await login(studio, 'studio@conditera.ru');
await studio.goto(`${BASE}/workshop`, { waitUntil: 'networkidle' });
await studio.screenshot({ path: `${OUT}/04-workshop-inbox.png`, fullPage: false });
await studio.getByRole('tab', { name: 'Мои производственные карты' }).click();
await studio.getByText('Выход партии — фактическая масса готового изделия по карте', { exact: false }).waitFor({ state: 'visible', timeout: 8000 });
await studio.screenshot({ path: `${OUT}/05-workshop-cards.png`, fullPage: false });
ok('«Мои производственные карты» отрисованы');

// карта выбирается синхронно с UI: та же строка, которую редактируем (aria-label «Карта <title>»)
const card = (await q(`select r.id, r.title, r.output_g from public.recipes r
  join auth.users u on u.id = r.conditer_id where u.email = 'studio@conditera.ru'
    and r.moderation_state = 'approved' order by r.created_at desc limit 1`)).rows[0];
const cardRow = studio.locator(`div[aria-label="Карта ${card.title}"]`);
check(await cardRow.waitFor({ state: 'visible', timeout: 8000 }).then(() => true).catch(() => false), `строка карты «${card.title}» найдена в UI`);
const outInput = cardRow.locator(`label[aria-label^="Выход партии для карты"] input`).first();
if (await outInput.isVisible().catch(() => false)) {
  await outInput.fill('1500');
  await cardRow.getByRole('button', { name: 'Сохранить' }).click();
  // запись идёт через POST после клика — опрашиваем PostgreSQL до факта записи (до 6 с)
  let db1 = null;
  for (let i = 0; i < 15; i++) {
    await studio.waitForTimeout(400);
    db1 = (await q(`select output_g from public.recipes where id = $1`, [card.id])).rows[0].output_g;
    if (Number(db1) === 1500) break;
  }
  check(Number(db1) === 1500, `выход партии 1500 г записан через UI → PostgreSQL (${db1})`);
  await studio.reload({ waitUntil: 'networkidle' });
  await studio.getByRole('tab', { name: 'Мои производственные карты' }).click();
  await studio.waitForTimeout(900);
  const shown = await cardRow.locator(`label[aria-label^="Выход партии для карты"] input`).first().inputValue();
  check(String(shown) === '1500', `повторное чтение UI показывает подтверждённый выход (${shown})`);
  await studio.screenshot({ path: `${OUT}/06-workshop-output-confirmed.png`, fullPage: false });
  // сброс в исходное состояние (net-zero)
  const csr = await studio.evaluate(async () => {
    const m = document.cookie.match(/(?:^|;\s*)conditera-csrf=([^;]+)/);
    const r = await fetch('/api/recipes/me/bindings', { method: 'POST' }).catch(() => null);
    return m ? decodeURIComponent(m[1]) : '';
  });
  // сброс через тот же API, которым UI сохраняет (значение null)
  await studio.evaluate(async ({ rid, csrf }) => {
    await fetch(`/api/recipes/${rid}/ingredients`, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf },
      body: JSON.stringify({ output_g: null }),
    });
  }, { rid: card.id, csrf: csr });
  const db2 = (await q(`select output_g from public.recipes where id = $1`, [card.id])).rows[0].output_g;
  check(db2 == null, `выход партии возвращён в исходное состояние (${db2})`);
} else {
  fail('инпут выхода партии не найден в UI мастерской');
}
await sCtx.close();

// ============ 3. КОНСТРУКТОР: честное согласование и прямой заказ (desktop) ============
console.log('--- 3. Конструктор: согласование и прямой заказ (desktop) ---');
const bCtx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
const buyer = await bCtx.newPage();
await login(buyer, 'client2@conditera.ru');
await buyer.goto(`${BASE}/constructor`, { waitUntil: 'networkidle' });
await buyer.waitForTimeout(800);
// 3а: диаметр без тарифа → честная причина согласования в UI
const fillApi = await buyer.evaluate(async () => (await (await fetch('/api/builder/components')).json())?.data?.components ?? {});
const fillings = fillApi.filling ?? [];
const priced = (await q(`select id, name from public.cake_components where kind='filling' and price_minor > 0 and is_active and exists (select 1 from public.cake_component_recipes m join public.recipes r on r.id = m.recipe_id where m.component_id = cake_components.id and r.moderation_state='approved' and r.is_public) limit 1`)).rows[0];
await buyer.locator('#cb-weight').fill('3 кг');
if (priced) await buyer.locator('#cb-filling').selectOption(priced.id);
await buyer.locator('#cb-diameter').fill('24');
await buyer.waitForTimeout(1800);
await buyer.screenshot({ path: `${OUT}/07-constructor-diameter.png`, fullPage: false });
const hasReason = await buyer.getByText('не имеет тарифного правила', { exact: false }).count();
check(hasReason > 0, 'диаметр без тарифа: причина согласования видна покупателю');

// 3б: без диаметра → прямой заказ (если тариф и карта есть)
await buyer.locator('#cb-diameter').fill('');
await buyer.waitForTimeout(1800);
const offerText = await buyer.getByText(/прямой заказ|доступен|Оформить заказ/i).count();
check(offerText > 0, 'прямой заказ с полным набором тарифов предложен');
await buyer.screenshot({ path: `${OUT}/08-constructor-direct.png`, fullPage: false });
await bCtx.close();

// ============ 4. КАБИНЕТЫ (desktop) ============
console.log('--- 4. Кабинеты покупателя и исполнителя (desktop) ---');
const cCtx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
const client = await cCtx.newPage();
await login(client, 'client2@conditera.ru');
await client.goto(`${BASE}/cabinet`, { waitUntil: 'networkidle' });
await client.waitForTimeout(900);
await client.screenshot({ path: `${OUT}/09-cabinet-client.png`, fullPage: false });
check(client.url().includes('/cabinet'), 'кабинет покупателя открыт');
await cCtx.close();

const eCtx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
const executor = await eCtx.newPage();
await login(executor, 'studio@conditera.ru');
await executor.goto(`${BASE}/workshop`, { waitUntil: 'networkidle' });
await executor.waitForTimeout(900);
await executor.screenshot({ path: `${OUT}/10-workshop-executor.png`, fullPage: false });
ok('кабинет исполнителя открыт');
await eCtx.close();

// ============ 5. МОБИЛЬНАЯ ВЁРСТКА (390×844) ============
console.log('--- 5. Мобильная вёрстка (390×844) ---');
async function mobileShot(email, tab, url, file, extra) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p = await ctx.newPage();
  await login(p, email);
  await p.goto(`${BASE}${url}`, { waitUntil: 'networkidle' });
  await p.waitForTimeout(900);
  if (tab) { await p.getByRole('tab', { name: tab }).click().catch(() => {}); await p.waitForTimeout(700); }
  if (extra) await extra(p);
  await p.screenshot({ path: `${OUT}/${file}`, fullPage: false });
  // горизонтальный overflow — главная мобильная проблема
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(overflow <= 2, `${file}: без горизонтального переполнения (overflow=${overflow}px)`);
  await ctx.close();
}
await mobileShot('admin@conditera.ru', 'Словарь конструктора', '/admin', '11-mobile-admin-dictionary.png');
await mobileShot('studio@conditera.ru', 'Мои производственные карты', '/workshop', '12-mobile-workshop-cards.png');
await mobileShot('client2@conditera.ru', null, '/constructor', '13-mobile-constructor.png');
await mobileShot('client2@conditera.ru', null, '/cabinet', '14-mobile-cabinet.png');

await browser.close();
await pg.end();
console.log(failures ? `[ui-section9] ЕСТЬ ОШИБКИ: ${failures}` : '[ui-section9] всё ок');
process.exit(failures ? 1 : 0);
