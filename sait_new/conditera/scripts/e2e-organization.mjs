// E2E организация/мастерская (§3): создание, приглашение сотрудника, изоляция (чужая org).
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const BASE = process.env.BASE || 'http://127.0.0.1:3000';
const OUT = 'runtime/logs/seller-flow';
mkdirSync(OUT, { recursive: true });
let failed = 0;
const ok = (cond, label) => { console.log(`${cond ? '  ✓' : '  ✗'} ${label}`); if (!cond) failed++; };

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });

await login(page, 'seller-my67ie1n@conditera.ru', 'SellerPass2026!');
await page.goto(`${BASE}/cabinet`, { waitUntil: 'networkidle' });
const nameInput = page.getByPlaceholder('Название организации');
ok(await nameInput.waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false), 'панель организаций открыта');

// UI-создание
await nameInput.fill(`Мастерская «Тесто и Слобода»`);
await page.getByRole('button', { name: 'Создать', exact: true }).click();
const created = await page.getByText('Мастерская «Тесто и Слобода»').first().waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false);
ok(created, 'организация создана и видна владельцу в списке');

// Приглашение зарегистрированного сотрудника через UI
const emailInput = page.locator('[aria-label="Организация Мастерская «Тесто и Слобода»"]').first().locator('input[aria-label^="Email сотрудника"]');
ok(await emailInput.waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false), 'форма приглашения доступна');
await emailInput.fill('client2@conditera.ru');
await emailInput.locator('xpath=following-sibling::button').click();
const invited = await page.getByText(/Иван Смирнов|Сотрудник добавлен/).first().waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false);
ok(invited, 'сотрудник приглашён и отображается в участниках');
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

await browser.close();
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
