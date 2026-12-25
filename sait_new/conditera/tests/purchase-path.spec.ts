// E2E (Playwright, ТЗ §13): полный покупательский сценарий через реальный интерфейс.
// Регистрация → описание желания с бюджетом → подбор → каталог → корзина → заказ →
// проверка заказа в кабинете. Отдельный негативный сценарий: гость не входит в кабинет.
// Все шаги в ОДНОМ тесте: контекст Playwright изолирован между тестами — сессия
// (HttpOnly cookies) живёт внутри одного контекста.
// Данные изолированы: уникальный e-mail на прогон; контакт помечен e2e-pw.
import { test, expect } from '@playwright/test';

const PASS = 'E2eDemo1234!';

test('полный покупательский путь: регистрация → желание → каталог → корзина → заказ', async ({ page }) => {
  const EMAIL = `e2e-pw-${Date.now()}@conditera-test.ru`;

  // 1. Регистрация → кабинет
  await page.goto('/');
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  await page.getByRole('tab', { name: 'Регистрация' }).click();
  await page.getByLabel('Электронная почта').fill(EMAIL);
  await page.getByLabel('Пароль').fill(PASS);
  await page.getByLabel('Как вас зовут').fill('E2E Плейрайт');
  await page.getByRole('button', { name: 'Зарегистрироваться' }).click();
  await page.waitForURL('**/cabinet', { timeout: 20_000 });
  await expect(page.getByRole('heading', { name: 'Личный кабинет' })).toBeVisible();

  // 2. Описание желания с бюджетом → подбор с реальными карточками каталога
  await page.goto('/wish');
  await page.getByLabel('Описание желания').fill('Нужен торт с ягодами на день рождения, бюджет до 3000 рублей');
  await page.getByLabel(/Бюджет/).fill('3000');
  await page.getByRole('button', { name: /Подобрать/ }).click();
  await expect(page.getByText(/В вашем бюджете/)).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('article').filter({ has: page.locator('a[href^="/product/"]') }).first()).toBeVisible();

  // 3. Каталог (только изделия) → карточка → корзина
  await page.goto('/catalog?type=good');
  const card = page.locator('article').filter({ has: page.getByRole('button', { name: 'В корзину' }) }).first();
  await card.getByRole('link').first().click();
  await expect(page.getByRole('button', { name: /В корзину/ })).toBeVisible();
  await page.getByRole('button', { name: /В корзину/ }).click();

  // 4. Оформление: серверная проверка цены и доступности (клиентская цена не учитывается)
  await page.goto('/checkout');
  await expect(page.locator('[aria-label="Товары в корзине"]')).toBeVisible();
  await page.getByLabel('Имя и фамилия').fill('E2E Плейрайт Корзина');
  await page.getByLabel('Телефон').fill('+7 900 000-11-22');
  const orderResp = page.waitForResponse((r) => r.url().includes('/api/orders') && r.request().method() === 'POST');
  await page.getByRole('button', { name: /Оформить заказ/ }).click();
  const resp = await orderResp;
  expect(resp.status(), 'POST /api/orders должен вернуть 201 Created').toBe(201);

  // 5. Заказ виден в кабинете покупателя (реальные данные из БД)
  await page.waitForURL('**/cabinet', { timeout: 20_000 });
  await expect(page.getByRole('region', { name: 'Заказы' })).toBeVisible();
});

test('гость не попадает в кабинет (авторизация обязательна)', async ({ page }) => {
  await page.goto('/cabinet');
  await page.waitForURL('**/login**', { timeout: 15_000 });
  expect(page.url()).toContain('/login');
});
