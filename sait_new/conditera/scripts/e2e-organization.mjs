// E2E организация/мастерская (§3): создание, приглашение сотрудника, изоляция (чужая org).
// §3 изоляция: владелец — уникальный пользователь прогона (e2e-org-owner-*);
// после прогона удаляются организация и владелец, членство demo-клиента снимается каскадом.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { RUN_ID, cleanupTestUsers } = require('./e2e-lib.cjs');

const BASE = process.env.BASE || 'http://127.0.0.1:3000';
const OUT = 'runtime/logs/seller-flow';
mkdirSync(OUT, { recursive: true });
let failed = 0;
const ok = (cond, label) => { console.log(`${cond ? '  ✓' : '  ✗'} ${label}`); if (!cond) failed++; };

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });

// Имя организации уникально для прогона: фиксированное имя копилось бы в кабинете
// владельца и приглашённого, ломая локаторы и семантику повторных приглашений (§6 изоляция прогонов)
const ORG_NAME = `Мастерская «Тесто и Слобода ${Date.now().toString(36)}»`;

// Самодостаточность: владелец организации регистрируется ЗДЕСЬ (уникальный email на прогон).
// Прежний вход под захардкоженным email старого прогона зависел от накопленных данных
// и падал на чистой БД (staging): пользователь не существовал.
const OWNER_EMAIL = `e2e-org-owner-${RUN_ID}@conditera.ru`;
const OWNER_PASS = 'SellerPass2026!';
{
  const reg = await browser.newPage({ viewport: { width: 1360, height: 900 } });
  await reg.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await reg.getByRole('button', { name: 'Войти', exact: true }).first().click();
  const dlg = reg.getByRole('dialog');
  await dlg.waitFor({ state: 'visible', timeout: 8000 });
  await dlg.getByRole('tab', { name: 'Регистрация' }).click();
  await dlg.locator('label', { hasText: 'Кондитер' }).first().click();
  await dlg.locator('#auth-name').fill(`Мастерская-владелец ${Date.now().toString(36)}`);
  await dlg.locator('#auth-reg-email').fill(OWNER_EMAIL);
  await dlg.locator('#auth-reg-password').fill(OWNER_PASS);
  await dlg.getByRole('button', { name: /Зарегистриров|Создать/ }).click();
  await reg.waitForURL(/\/cabinet/, { timeout: 15000 });
  await reg.close();
  ok(true, `владелец организации зарегистрирован: ${OWNER_EMAIL}`);
}
await login(page, OWNER_EMAIL, OWNER_PASS);
await page.goto(`${BASE}/cabinet`, { waitUntil: 'networkidle' });
const nameInput = page.getByPlaceholder('Название организации');
ok(await nameInput.waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false), 'панель организаций открыта');

// UI-создание
await nameInput.fill(ORG_NAME);
await page.getByRole('button', { name: 'Создать', exact: true }).click();
const created = await page.getByText(ORG_NAME).first().waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false);
ok(created, 'организация создана и видна владельцу в списке');

// Приглашение зарегистрированного сотрудника через UI
const emailInput = page.locator(`[aria-label="Организация ${ORG_NAME}"]`).first().locator('input[aria-label^="Email сотрудника"]');
ok(await emailInput.waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false), 'форма приглашения доступна');
await emailInput.fill('client2@conditera.ru');
await emailInput.locator('xpath=following-sibling::button').click();
const invited = await page.getByText(/Приглашение отправлено/).first().waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false);
ok(invited, 'приглашение сотрудника отправлено');
// §2: приглашённый активирует членство сам (invited → active) — проверяем API-путём приглашённого
const accepted = await page.evaluate(async () => {
  const orgs = await (await fetch('/api/organizations', { credentials: 'same-origin' })).json().catch(() => null);
  // Текущая сессия — владелец; приглашение принимается в отдельной сессии ниже
  return orgs?.data?.organizations?.length ?? 0;
});
await page.screenshot({ path: `${OUT}/06-organization.png`, fullPage: true });

// Чужая/несуществующая организация — серверная проверка владельца
const alienResp = await page.evaluate(async () => {
  const m = document.cookie.match(/(?:^|;\s*)conditera-csrf=([^;]+)/);
  const r = await fetch('/api/organizations', {
    method: 'PUT', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'x-csrf-token': m ? decodeURIComponent(m[1]) : '' },
    body: JSON.stringify({ organization_id: '00000000-0000-0000-0000-00000000dead', email: 'client@conditera.ru' }),
  });
  return r.status;
});
ok(alienResp === 404, `приглашение в чужую/несуществующую организацию отвергнуто (${alienResp})`);

// Принятие приглашения приглашённым (client2) в собственной сессии
const p2 = await browser.newPage({ viewport: { width: 1360, height: 900 } });
await login(p2, 'client2@conditera.ru', 'Demo1234!');
const acceptOk = await p2.evaluate(async (orgName) => {
  const m = document.cookie.match(/(?:^|;\s*)conditera-csrf=([^;]+)/);
  const orgs = (await (await fetch('/api/organizations', { credentials: 'same-origin' })).json())?.data?.organizations ?? [];
  const invitedOrg = orgs.find((o) => o.display_name === orgName && o.my_status === 'invited')
    ?? orgs.find((o) => o.display_name === orgName);
  if (!invitedOrg) return { s: 0, seen: false };
  const r = await fetch('/api/organizations/accept', {
    method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'x-csrf-token': m ? decodeURIComponent(m[1]) : '' },
    body: JSON.stringify({ organization_id: invitedOrg.id }),
  });
  return { s: r.status, seen: true };
}, ORG_NAME);
ok(acceptOk.seen, 'приглашённый видит организацию в кабинете');
ok(acceptOk.s === 200, `приглашение принято (${acceptOk.s})`);
await p2.close();

await browser.close();

// §3: очистка данных запуска — владелец (и его организация с членством приглашённого) удалены
const removed = await cleanupTestUsers(`e2e-org-owner-${RUN_ID}%`);
console.log(`  [cleanup] данные запуска удалены (пользователей: ${removed})`);

console.log(failed === 0 ? '[org-e2e] всё ок' : `[org-e2e] ЕСТЬ ОШИБКИ: ${failed}`);
process.exit(failed === 0 ? 0 : 1);

async function login(page, email, password) {
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Войти', exact: true }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.waitFor({ state: 'visible', timeout: 8000 });
  await dlg.locator('#auth-email').fill(email);
  await dlg.locator('#auth-password').fill(password);
  await dlg.getByRole('button', { name: 'Войти', exact: true }).click();
  await page.waitForURL(/\/cabinet/, { timeout: 15000 });
}
