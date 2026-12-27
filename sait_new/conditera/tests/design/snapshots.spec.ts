/*
  ЭТАЛОННЫЕ СНИМКИ (ТЗ §5.4.3-5.4.5, §5.5): visual regression для ключевых страниц
  и состояний. Сравнение — toHaveScreenshot (порог 2% различающихся пикселей);
  снимки при одинаковых разрешениях, шрифтах (ожидание networkidle + стабилизация),
  отключённых анимациях и фиксированном времени (маски дат не требуются: интерфейс
  не показывает текущее время).
  Первый прогон: npm run guard:visual:base (создаёт эталоны осознанно).
  Последующие: npm run guard:visual (сравнение; ПАДАЕТ при регрессии).
  Правило §5.5: обновлять эталоны ТОЛЬКО осознанно (:base), не для сокрытия регрессии.
*/
import { test, expect, type Page } from '@playwright/test';

const PASS = 'Demo1234!';

async function stabilize(page: Page) {
  await page.waitForTimeout(700); // шрифты, изображения, Director
}

async function login(page: Page, email: string) {
  await page.goto('/cabinet', { waitUntil: 'domcontentloaded' });
  // Неавторизованный: редирект на главную с модальной авторизацией — входим напрямую
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Войти', exact: true }).first().click();
  await page.getByLabel('Электронная почта').fill(email);
  await page.getByLabel('Пароль').fill(PASS);
  await page.locator('dialog, [role="dialog"]').getByRole('button', { name: 'Войти', exact: true }).click();
  await page.waitForTimeout(1200);
}

test.describe('Эталоны: публичная часть 1280px', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test('01 Главная: первый экран', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' });
    await stabilize(page);
    await expect(page).toHaveScreenshot('public-home-top.png', { animations: 'disabled', maxDiffPixelRatio: 0.02 });
  });

  test('02 Главная: Mega Menu открыт', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' });
    await page.locator('header nav button[aria-haspopup="menu"]').click();
    await page.locator('[role="menu"]').waitFor();
    await stabilize(page);
    await expect(page).toHaveScreenshot('public-mega-open.png', { animations: 'disabled', maxDiffPixelRatio: 0.02 });
  });

  test('03 Главная: раскрытие футера', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' });
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await stabilize(page);
    await expect(page).toHaveScreenshot('public-footer-reveal.png', { animations: 'disabled', maxDiffPixelRatio: 0.03 });
  });

  test('04 Каталог', async ({ page }) => {
    await page.goto('/catalog', { waitUntil: 'networkidle' });
    await stabilize(page);
    await expect(page).toHaveScreenshot('public-catalog.png', { animations: 'disabled', maxDiffPixelRatio: 0.02 });
  });

  test('05 Карточка кондитера', async ({ page }) => {
    await page.goto('/conditers', { waitUntil: 'networkidle' });
    await stabilize(page);
    await expect(page).toHaveScreenshot('public-conditers.png', { animations: 'disabled', maxDiffPixelRatio: 0.02 });
  });

  test('06 Тёмная секция конструктора (общий фон #2A2018)', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' });
    await page.evaluate(() => {
      const el = document.querySelector('[data-bg-stop="choco"]');
      const r = el!.getBoundingClientRect();
      window.scrollTo(0, r.top + window.scrollY + r.height / 2 - 450);
    });
    await stabilize(page);
    await expect(page).toHaveScreenshot('public-dark-section.png', { animations: 'disabled', maxDiffPixelRatio: 0.03 });
  });
});

test.describe('Эталоны: мобильная навигация 390px', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('07 Мобильная шапка + CTA', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' });
    await stabilize(page);
    await expect(page).toHaveScreenshot('mobile-header.png', { animations: 'disabled', maxDiffPixelRatio: 0.02 });
  });

  test('08 Мобильный Drawer-навигатор', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' });
    await page.locator('header button[aria-label="Открыть меню"]').click();
    await page.locator('[role="dialog"]').waitFor();
    await stabilize(page);
    await expect(page).toHaveScreenshot('mobile-drawer-nav.png', { animations: 'disabled', maxDiffPixelRatio: 0.02 });
  });
});

test.describe('Эталоны: личные пространства (seed-аккаунты)', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test('09 Кабинет покупателя', async ({ page }) => {
    await login(page, 'client@conditera.ru');
    await page.goto('/cabinet', { waitUntil: 'networkidle' });
    await stabilize(page);
    await expect(page).toHaveScreenshot('space-client.png', { animations: 'disabled', maxDiffPixelRatio: 0.03 });
    await page.getByRole('button', { name: 'Выйти' }).first().click().catch(() => {});
    await page.waitForTimeout(400);
  });

  test('10 Мастерская кондитера', async ({ page }) => {
    await login(page, 'anna@conditera.ru');
    await page.goto('/workshop', { waitUntil: 'networkidle' });
    await stabilize(page);
    await expect(page).toHaveScreenshot('space-conditer.png', { animations: 'disabled', maxDiffPixelRatio: 0.03 });
    await page.getByRole('button', { name: 'Выйти' }).first().click().catch(() => {});
    await page.waitForTimeout(400);
  });
});
