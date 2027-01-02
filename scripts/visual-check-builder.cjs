// Визуальная проверка (§10): конструктор с диаметром без тарифа (режим согласования)
// и карточка кондитера с производственной спецификацией. Скриншоты в /tmp/visual-check.
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:3000';
const OUT = '/tmp/visual-check';
require('fs').mkdirSync(OUT, { recursive: true });

async function login(page, email, password) {
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Войти', exact: true }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.waitFor({ state: 'visible', timeout: 8000 });
  await dlg.locator('#auth-email').fill(email);
  await dlg.locator('#auth-password').fill(password);
  await dlg.getByRole('button', { name: 'Войти', exact: true }).click();
  await page.waitForURL(/\/cabinet|\/workshop|\/admin/, { timeout: 20000 });
}

(async () => {
  const browser = await chromium.launch();
  // Покупатель: конструктор, начинка с картой, диаметр → честное согласование
  const bctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const buyer = await bctx.newPage();
  await login(buyer, 'client2@conditera.ru', 'Demo1234!');
  await buyer.goto(`${BASE}/constructor`, { waitUntil: 'networkidle' });
  const fill = await buyer.evaluate(async () => {
    const r = await fetch('/api/builder/components');
    const j = await r.json();
    const byKind = j?.data?.components ?? {};
    const fillings = byKind.filling ?? [];
    return fillings.find((c) => c.slug === 'fill-01-molochnaya-devochka');
  });
  if (fill?.id) {
    await buyer.locator('#cb-weight').fill('3 кг');
    await buyer.locator('#cb-filling').selectOption(fill.id);
    await buyer.locator('#cb-diameter').fill('24');
    await buyer.waitForTimeout(1800); // debounce котировки
    await buyer.screenshot({ path: `${OUT}/constructor-diameter-offer.png`, fullPage: false });
    const hasReason = await buyer.getByText('Диаметр изделия (24 см) не имеет тарифного правила', { exact: false }).count();
    console.log(`конструктор: причина согласования видна в UI: ${hasReason > 0 ? 'да' : 'НЕТ'}`);
  } else {
    console.log('конструктор: начинка не найдена в словаре');
  }

  // Кондитер: производственная карточка заказа (прямой заказ из конструктора создан e2e ранее —
  // заказы e2e удалены, поэтому показываем карточку любого доступного заказа со спецификацией)
  const sctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const studio = await sctx.newPage();
  await login(studio, 'studio@conditera.ru', 'Demo1234!');
  await studio.goto(`${BASE}/workshop/production`, { waitUntil: 'networkidle' });
  await studio.waitForTimeout(1200);
  await studio.screenshot({ path: `${OUT}/workshop-production.png`, fullPage: false });
  console.log('скриншот производства сохранён');

  // Мобильный конструктор
  const mctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const mbuyer = await mctx.newPage();
  await login(mbuyer, 'client2@conditera.ru', 'Demo1234!');
  await mbuyer.goto(`${BASE}/constructor`, { waitUntil: 'networkidle' });
  await mbuyer.waitForTimeout(800);
  await mbuyer.screenshot({ path: `${OUT}/constructor-mobile.png`, fullPage: false });
  console.log('мобильный конструктор сохранён');
  await browser.close();
})();
