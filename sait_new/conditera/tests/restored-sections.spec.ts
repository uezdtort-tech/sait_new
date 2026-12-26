// E2E (Playwright, ТЗ §13): восстановленные разделы старой витрины как честные страницы
// «В развитии» (акции, сертификаты, блог) + расширенная поддержка + h1 на /wish.
// Проверяются: реальный ответ 200, смысловой заголовок, честный бейдж «В развитии»,
// навигация из футера и legacy-редиректы прежних путей.
import { test, expect } from '@playwright/test';

const RESTORED = [
  { path: '/promotions', h1: 'Акции и специальные предложения', footerTitle: 'Акции' },
  { path: '/gift-certificates', h1: 'Подарочные сертификаты', footerTitle: 'Подарочные сертификаты' },
  { path: '/blog', h1: 'Блог и истории мастеров', footerTitle: 'Блог' },
];

test.describe('восстановленные разделы (честные «В развитии»)', () => {
  for (const r of RESTORED) {
    test(`${r.path}: заголовок + честный бейдж + ссылка в футере`, async ({ page }) => {
      const resp = await page.goto(r.path);
      expect(resp?.status(), `${r.path} отвечает 200`).toBe(200);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(new RegExp(r.h1));
      await expect(page.getByText('В развитии').first()).toBeVisible();
      // Навигация из футера реально ведёт на страницу (не заглушка)
      await page.goto('/');
      await page.getByRole('contentinfo').getByRole('link', { name: r.footerTitle }).click();
      await expect(page).toHaveURL(new RegExp(r.path.replace('/', '\\/')));
    });
  }

  test('/support: быстрые ссылки над чатом + сам чат присутствует', async ({ page }) => {
    await page.goto('/support');
    await expect(page.getByRole('heading', { name: 'Поддержка' })).toBeVisible();
    for (const title of ['Частые вопросы', 'Оплата и расчёты', 'Споры и возвраты', 'Подскажет по подбору']) {
      await expect(page.getByRole('main').getByRole('link', { name: new RegExp(title) })).toBeVisible();
    }
    // Чат поддержки смонтирован; для гостя — честный экран входа, а не сломанный блок
    await expect(page.getByText('Обращения доступны после входа')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Войти или зарегистрироваться' })).toBeVisible();
  });

  test('/wish: страница имеет h1 (SEO-структура)', async ({ page }) => {
    await page.goto('/wish');
    await expect(page.getByRole('heading', { level: 1, name: 'Опишите желание' })).toBeVisible();
  });

  test('legacy-редиректы прежних путей работают', async ({ page }) => {
    await page.goto('/cake-builder');
    await expect(page).toHaveURL(/\/constructor/);
    await page.goto('/ready-made');
    await expect(page).toHaveURL(/\/catalog/);
    // /promotions больше НЕ редиректится на /catalog: путь занят реальной страницей
    const resp = await page.goto('/promotions');
    expect(resp?.status()).toBe(200);
    await expect(page).not.toHaveURL(/\/catalog/);
  });

  test('/partners: карточка сертификатов ведёт на новую страницу', async ({ page }) => {
    await page.goto('/partners#certificates');
    const card = page.locator('#certificates');
    await expect(card).toBeVisible();
    await card.getByRole('link', { name: /Подробнее/ }).click();
    await expect(page).toHaveURL(/\/gift-certificates/);
  });
});
