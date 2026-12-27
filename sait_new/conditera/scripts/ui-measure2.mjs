// Замеры геометрии новой навигации (ТЗ §6): header, dropdown, drawer, botnav
import { chromium } from 'playwright';
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
const BASE = process.env.BASE ?? 'http://127.0.0.1:3000';
const OUT = resolve('runtime/logs/ui-rework');
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();

async function measures(page) {
  return page.evaluate(() => {
    const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { h: +b.height.toFixed(1), w: +b.width.toFixed(1) }; };
    const nav = document.querySelector('header nav[aria-label="Основная навигация"]');
    const pills = nav ? [...nav.querySelectorAll('a, button')].map(r) : [];
    const icons = [...document.querySelectorAll('header .ml-auto > *')].map(r);
    const wish = r([...document.querySelectorAll('header a')].find((a) => a.textContent.includes('Описать желание')));
    return { header: r(document.querySelector('header')), pills, icons, wish };
  });
}

const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
await page.waitForTimeout(700);
const desktop = await measures(page);
// Dropdown открытый: высота пунктов
await page.locator('header nav[aria-label="Основная навигация"] button[aria-haspopup="menu"]').first().click();
await page.waitForTimeout(400);
const ddItems = await page.evaluate(() => [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((e) => e.getBoundingClientRect().height.toFixed(1)).slice(0, 3));
await page.screenshot({ path: resolve(OUT, 'v2-desktop-dropdown.png'), clip: { x: 0, y: 0, width: 900, height: 420 } });
await page.keyboard.press('Escape');

// Drawer корзины (пустая) и профиля гостя на desktop
await page.locator('header button[aria-label^="Корзина"]').click();
await page.waitForTimeout(450);
await page.screenshot({ path: resolve(OUT, 'v2-drawer-cart-empty.png') });
await page.keyboard.press('Escape');
await page.waitForTimeout(250);
await page.locator('header button[aria-label="Профиль и вход"]').click();
await page.waitForTimeout(450);
const drawerItem = await page.evaluate(() => {
  const dlg = document.querySelector('[role="dialog"]');
  if (!dlg) return null;
  return [...dlg.querySelectorAll('a, button')].slice(0, 6).map((e) => ({ h: +e.getBoundingClientRect().height.toFixed(1) }));
});
await page.screenshot({ path: resolve(OUT, 'v2-drawer-profile-guest.png') });
await page.keyboard.press('Escape');
await page.waitForTimeout(250);
// Drawer навигации — на мобильном (на desktop бургер скрыт: вся навигация в шапке)

// Мобильный 390
const mp = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
await mp.goto(`${BASE}/`, { waitUntil: 'networkidle' });
await mp.waitForTimeout(600);
await mp.locator('header button[aria-label="Открыть меню"]').click();
await mp.waitForTimeout(500);
const drawerItemNav = await mp.evaluate(() => {
  const nav = document.querySelector('[role="dialog"] nav[aria-label="Мобильное меню"]');
  if (!nav) return null;
  return [...nav.querySelectorAll('a')].slice(0, 3).map((e) => ({ h: +e.getBoundingClientRect().height.toFixed(1) }));
});
await mp.screenshot({ path: resolve(OUT, 'v2-drawer-nav.png') });
await mp.keyboard.press('Escape');
await mp.waitForTimeout(300);
const mobile = await mp.evaluate(() => {
  const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { h: +b.height.toFixed(1), w: +b.width.toFixed(1) }; };
  return {
    header: r(document.querySelector('header')),
    wish: r([...document.querySelectorAll('header a')].find((a) => a.textContent.includes('Описать желание'))),
    bottom: [...document.querySelectorAll('nav[aria-label="Быстрые действия"] a')].slice(0, 2).map(r),
  };
});
await mp.screenshot({ path: resolve(OUT, 'v2-mobile-header.png'), clip: { x: 0, y: 0, width: 390, height: 210 } });
// Мобильный drawer навигации
await mp.locator('header button[aria-label="Открыть меню"]').click();
await mp.waitForTimeout(450);
await mp.screenshot({ path: resolve(OUT, 'v2-mobile-drawer-nav.png') });
// Скролл-лок при открытом drawer?
const locked = await mp.evaluate(() => document.documentElement.style.overflow);
await mp.keyboard.press('Escape');
await mp.waitForTimeout(300);
const unlocked = await mp.evaluate(() => document.documentElement.style.overflow || '(default)');
console.log(JSON.stringify({ desktop, ddItems, drawerItem, drawerItemNav, mobile, scrollLockDuring: locked, afterClose: unlocked }));
writeFileSync(resolve(OUT, 'measure-after-v2.json'), JSON.stringify({ desktop, ddItems, drawerItem, drawerItemNav, mobile }, null, 1));
await browser.close();
