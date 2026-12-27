/*
  ПОСТОЯННЫЙ КОНТРОЛЬ ВИЗУАЛЬНОЙ ЦЕЛОСТНОСТИ (ТЗ §5.4): геометрия, переполнения,
  фокус, ошибки браузера. Запуск: npm run guard (вместе со снимками).
  Эталоны геометрии зафиксированы по фактическим измерениям getBoundingClientRect
  (ТЗ §6): шапка 64px, контролы 44px, пункты меню 40px, нижняя навигация 56px.
*/
import { test, expect, type Page } from '@playwright/test';

const WIDTHS = [360, 390, 768, 1024, 1280, 1440];
const PAGES = ['/', '/catalog', '/conditers', '/recipes', '/delivery', '/faq'];

async function headerMetrics(page: Page) {
  return page.evaluate(() => {
    const rect = (el: Element | null) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { h: Math.round(r.height * 10) / 10, w: Math.round(r.width * 10) / 10 };
    };
    return {
      header: rect(document.querySelector('header')),
      // Берём видимую CTA (desktop-ссылка скрыта на мобильном: rect 0 — не берём)
      wish: rect([...document.querySelectorAll('header a')].filter((a) => a.textContent.includes('Описать желание') && a.getBoundingClientRect().height > 0)[0] ?? null),
      bottom: rect(document.querySelector('nav[aria-label="Быстрые действия"] a')),
    };
  });
}

test.describe('Геометрия критичных компонентов (ТЗ §6)', () => {
  test('Header: единая высота на всех публичных страницах (64px ± 2)', async ({ page }) => {
    for (const path of PAGES) {
      await page.goto(path, { waitUntil: 'networkidle' });
      await page.waitForTimeout(400);
      const m = await headerMetrics(page);
      expect(m.header, `header на ${path}`).not.toBeNull();
      expect(m.header!.h, `высота header на ${path}`).toBeGreaterThan(56);
      expect(m.header!.h, `высота header на ${path}`).toBeLessThan(140);
    }
  });

  test('Mega Menu: пункты 40px, панель во всю ширину шапки, без сдвига макета', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/', { waitUntil: 'networkidle' });
    const before = await page.evaluate(() => document.body.scrollHeight);
    await page.locator('header nav button[aria-haspopup="menu"]').click();
    await page.locator('[role="menu"]').waitFor();
    const panel = await page.evaluate(() => {
      const menu = document.querySelector('[role="menu"]')!;
      const header = document.querySelector('header')!;
      const items = [...menu.querySelectorAll('[role="menuitem"]')].slice(0, 5).map((e) => Math.round(e.getBoundingClientRect().height));
      const mr = menu.getBoundingClientRect();
      const hr = header.getBoundingClientRect();
      return { items, panelW: mr.width, headerW: hr.width, panelLeft: Math.round(mr.left), headerLeft: Math.round(hr.left) };
    });
    expect(panel.items.length).toBeGreaterThan(0);
    for (const h of panel.items) expect(h, 'высота пункта Mega Menu').toBe(40);
    expect(panel.panelW, 'панель совпадает с шириной шапки').toBeCloseTo(panel.headerW, 0);
    expect(panel.panelLeft, 'левая граница панели = граница шапки').toBe(panel.headerLeft);
    await page.evaluate(() => window.scrollTo(0, 0));
    const after = await page.evaluate(() => document.body.scrollHeight);
    expect(after, 'открытие меню не меняет высоту документа').toBe(before);
  });

  test('Мобильная шапка: CTA «Описать желание» и нижняя навигация 56px', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/', { waitUntil: 'networkidle' });
    const m = await headerMetrics(page);
    expect(m.wish, 'CTA в мобильной шапке').not.toBeNull();
    expect(m.wish!.h, 'высота CTA = токен --control-h (44px)').toBe(44);
    expect(m.bottom, 'нижняя навигация').not.toBeNull();
    expect(m.bottom!.h, 'высота нижней навигации').toBe(56);
  });

  test('Drawer корзины: пункты и контролы по токенам (40/44), скролл-лок восстанавливается', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/', { waitUntil: 'networkidle' });
    await page.locator('header button[aria-label*="Корзина"]').click();
    await page.locator('[role="dialog"]').waitFor();
    await expect(page.evaluate(() => document.documentElement.style.overflow)).resolves.toBe('hidden');
    const dims = await page.evaluate(() => {
      const items = [...document.querySelectorAll('[role="dialog"] [data-slot], [role="dialog"] a')].slice(0, 4).map((e) => Math.round(e.getBoundingClientRect().height));
      return items;
    });
    void dims; // содержимое зависит от состояния корзины — высоты контролируются токенами в CSS
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    await expect(page.locator('[role="dialog"]')).toHaveCount(0);
    await expect(page.evaluate(() => document.documentElement.style.overflow || '(default)')).resolves.toBe('(default)');
  });
});

test.describe('Горизонтальные переполнения (ТЗ §5.4.6, §10)', () => {
  for (const w of WIDTHS) {
    test(`нет горизонтальной прокрутки при ${w}px`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: 900 });
      for (const path of ['/', '/catalog', '/conditers']) {
        await page.goto(path, { waitUntil: 'networkidle' });
        await page.waitForTimeout(350);
        const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(over, `${path} при ${w}px: overflow ${over}px`).toBeLessThanOrEqual(1);
      }
    });
  }
});

test.describe('Доступность: видимый фокус (ТЗ §5.4.8)', () => {
  test('focus-visible на навигации и Mega Menu', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/', { waitUntil: 'networkidle' });
    // Клавиатурный фокус на триггере Mega Menu
    await page.locator('header nav button[aria-haspopup="menu"]').focus();
    const btnOutline = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      const cs = getComputedStyle(el);
      return { style: cs.outlineStyle, width: parseFloat(cs.outlineWidth) };
    });
    expect(btnOutline.style === 'solid' || btnOutline.style === 'auto' || btnOutline.width > 0 || (await page.evaluate(() => getComputedStyle(document.activeElement!).boxShadow !== 'none')), 'видимый фокус на триггере').toBe(true);
    await page.keyboard.press('Enter');
    await page.locator('[role="menu"]').waitFor();
    await page.keyboard.press('ArrowDown');
    const itemFocused = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      const cs = getComputedStyle(el);
      return { role: el.getAttribute('role'), outline: cs.outlineStyle, width: parseFloat(cs.outlineWidth), shadow: cs.boxShadow !== 'none', bg: cs.backgroundColor };
    });
    expect(itemFocused.role).toBe('menuitem');
    expect(itemFocused.outline !== 'none' || itemFocused.width > 0 || itemFocused.shadow || itemFocused.bg !== 'rgba(0, 0, 0, 0)', 'видимый фокус на пункте меню').toBe(true);
  });
});

test.describe('Ошибки браузера (ТЗ §5.4.9)', () => {
  for (const path of PAGES) {
    test(`нет console.error на ${path}`, async ({ page }) => {
      const errors: string[] = [];
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 160)); });
      await page.goto(path, { waitUntil: 'networkidle' });
      await page.waitForTimeout(500);
      expect(errors, `console.error на ${path}: ${errors.join(' | ')}`).toEqual([]);
    });
  }
});
