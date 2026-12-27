// Замеры геометрии навигации через getBoundingClientRect (ТЗ §4)
import { chromium } from 'playwright';
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
const BASE = process.env.BASE ?? 'http://127.0.0.1:3000';
const OUT = resolve('runtime/logs/ui-rework');
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
await page.waitForTimeout(600);
const data = await page.evaluate(() => {
  const r = (el) => { const b = el.getBoundingClientRect(); return { h: +b.height.toFixed(1), w: +b.width.toFixed(1), top: +b.top.toFixed(1) }; };
  const sideLinks = [...document.querySelectorAll('nav[aria-label="Разделы платформы"] a')].slice(0, 5).map(r);
  const sideHeads = [...document.querySelectorAll('nav[aria-label="Разделы платформы"] p')].map(r).slice(0, 4);
  const pills = [...document.querySelectorAll('header nav[aria-label="Основная навигация"] a')].map(r);
  const icons = [...document.querySelectorAll('header .ml-auto > a, header .ml-auto > button')].map(r);
  const cityBtn = r(document.querySelector('header button[aria-label*="город"], header [class*="CityPicker"] button, header button[data-city]') ?? document.querySelector('header form') ?? document.body);
  const logo = r(document.querySelector('header a[href="/"]'));
  return { sideLinks, sideHeads, pills, icons, cityBtn, logo, header: r(document.querySelector('header')) };
});
// мобильный 390
const mctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
const mp = await mctx.newPage();
await mp.goto(`${BASE}/`, { waitUntil: 'networkidle' });
const mdata = await mp.evaluate(() => {
  const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { h: +b.height.toFixed(1), w: +b.width.toFixed(1) }; };
  const bottom = [...document.querySelectorAll('nav[aria-label="Быстрые действия"] a')].map(r);
  const wishBtn = r([...document.querySelectorAll('header a')].find((a) => a.textContent.includes('Описать желание')));
  const burger = r(document.querySelector('header button[aria-label*="меню"]'));
  return { bottom, wishBtn, burger };
});
// скриншоты ДО
await page.screenshot({ path: resolve(OUT, 'before-desktop-menu.png'), clip: { x: 0, y: 0, width: 500, height: 700 } });
await page.screenshot({ path: resolve(OUT, 'before-header.png'), clip: { x: 0, y: 0, width: 1440, height: 110 } });
await mp.screenshot({ path: resolve(OUT, 'before-mobile-top.png'), clip: { x: 0, y: 0, width: 390, height: 300 } });
await mp.screenshot({ path: resolve(OUT, 'before-bottom-nav.png'), clip: { x: 0, y: 844 - 120, width: 390, height: 120 } });
writeFileSync(resolve(OUT, 'measure-before.json'), JSON.stringify({ desktop: data, mobile: mdata }, null, 1));
console.log(JSON.stringify({ desktop: data, mobile: mdata }));
await browser.close();
