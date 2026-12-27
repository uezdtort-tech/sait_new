// Серия состояний переходов: прокрутка вниз и вверх (ТЗ §11)
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
const BASE = process.env.BASE ?? 'http://127.0.0.1:3000';
const OUT = resolve('runtime/logs/ui-rework');
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
await page.waitForTimeout(900);

const mark = async (name) => page.screenshot({ path: resolve(OUT, `scene-${name}.png`) });
const scrollBy = (y) => page.evaluate((v) => window.scrollTo({ top: v, behavior: 'instant' }), y);

// от первого экрана вниз — стыки листов
const H = await page.evaluate(() => document.documentElement.scrollHeight);
const stops = [0, 0.12, 0.28, 0.42, 0.55, 0.68, 0.8, 0.9, 0.965, 1].map((f) => Math.round(f * (H - 900)));
const names = ['01-hero', '02-edge-hero-masters', '03-masters', '04-edge-fresh', '05-categories', '06-dark-builder', '07-pin-how', '08-eco', '09-footer-partial', '10-footer-open'];
for (let i = 0; i < stops.length; i++) { await scrollBy(stops[i]); await page.waitForTimeout(450); await mark(names[i]); }

// активный шаг sticky-композиции при прокрутке внутри секции
const pin = await page.evaluate(() => {
  const el = document.querySelector('[data-scene-pin]');
  const r = el.getBoundingClientRect();
  return { top: r.top + window.scrollY, h: r.height };
});
for (const [i, frac] of [0.15, 0.5, 0.9].entries()) {
  await scrollBy(pin.top - 300 + pin.h * frac);
  await page.waitForTimeout(500);
  const state = await page.evaluate(() => [...document.querySelectorAll('[data-scene-step]')].map((s) => s.dataset.stepState).join(','));
  console.log(`pin@${frac}: ${state}`);
  await mark(`11-pin-step-${i}`);
}
// обратная прокрутка: сцены восстанавливаются?
await scrollBy(stops[6]); await page.waitForTimeout(400);
await scrollBy(stops[2]); await page.waitForTimeout(600);
await mark('12-back-scroll');
const revealState = await page.evaluate(() => {
  const s = document.querySelectorAll('[data-scene]')[1];
  return s.classList.contains('scene-in') ? 'scene-in' : 'reset';
});
console.log('back-scroll masters scene:', revealState);
// no-JS fallback: контент виден
const ctxNoJs = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 1440, height: 900 } });
const p2 = await ctxNoJs.newPage();
await p2.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
const op = await p2.evaluate(() => getComputedStyle(document.querySelector('[data-scene] p')).opacity);
console.log('noJS hero kicker opacity:', op);
await p2.screenshot({ path: resolve(OUT, '13-nojs.png') });
await ctxNoJs.close();
await browser.close();
console.log('done');
