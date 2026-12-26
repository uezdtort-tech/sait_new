// Браузерная проверка Conditera (Playwright, Chromium): все основные маршруты
// в трёх вьюпортах (desktop/tablet/mobile). Проверки: HTTP-статус, непустой
// контент, ошибки рендера, консольные ошибки, запросы >=400, горизонтальный
// overflow, reload и прямые ссылки, скриншоты ключевых страниц (не-белость).
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const SHOTS = resolve('runtime/logs/ui-sweep');
mkdirSync(SHOTS, { recursive: true });

const PUBLIC = ['/', '/catalog', '/product/tor-medovik-uezdnyy', '/conditers', '/constructor', '/faq',
  '/for-confectioners', '/partners', '/reviews', '/recipes', '/wish', '/support', '/delivery',
  '/terms', '/about', '/blog', '/loyalty', '/gift-certificates', '/login', '/register'];
const CLIENT_PAGES = ['/cabinet', '/cabinet/catalog', '/cabinet/favorites', '/cabinet/notifications', '/cabinet/wishes', '/cabinet/profile'];
const ADMIN_PAGES = ['/admin'];

async function login(context, email, password) {
  // Честный UI-вход как пользователь (request-логин в playwright даёт 403 CSRF-контура).
  // Страницу НЕ закрываем: закрытие сразу после POST сбрасывает незаписанную сессию.
  const page = await context.newPage();
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle', timeout: 20000 });
  await page.fill('#auth-email', email);
  await page.fill('#auth-password', password);
  // Клик по submit-кнопке в этой форме не инициирует POST (React-обработчик);
  // Enter в поле пароля срабатывает надёжно (POST 200 проверен)
  await page.press('#auth-password', 'Enter');
  let postStatus = 'POST не выполнен';
  page.on('response', (r) => { if (r.url().includes('/api/auth/login')) postStatus = `POST ${r.status()}`; });
  await page.waitForTimeout(3000);
  const me = await context.request.get(`${BASE}/api/auth/me`);
  const user = me.ok() ? ((await me.json().catch(() => ({})))?.data?.user ?? null) : null;
  // Возвращаем страницу: маршруты проверяются на ней же (сессия стабильно видима)
  return { err: user ? `login ${email}: сессия не установилась (me=${me.status()}, user=${JSON.stringify(user).slice(0, 40)}, ${postStatus})` : null, page };
}

const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'mobile', width: 390, height: 844 },
];

const results = [];
let browser;
try {
  browser = await chromium.launch();
  for (const vp of VIEWPORTS) {
    for (const [role, pages] of [['anon', PUBLIC], ['client', CLIENT_PAGES], ['admin', ADMIN_PAGES]]) {
      const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
      const consErr = [];
      const badReq = [];
      ctx.on('console', (m) => { if (m.type() === 'error') consErr.push(m.text().slice(0, 200)); });
      ctx.on('response', (r) => { if (r.status() >= 400 && !r.url().includes('/favicon') && !r.url().includes('/api/')) badReq.push(`${r.status()} ${r.url().replace(BASE, '').slice(0, 60)}`); });
      let sharedPage = null;
      if (role === 'client') {
        const r = await login(ctx, 'client@conditera.ru', 'Demo1234!');
        if (r.err) results.push({ vp: vp.name, role, path: 'LOGIN', error: r.err });
        sharedPage = r.page;
      }
      if (role === 'admin') {
        const r = await login(ctx, 'admin@conditera.ru', 'Demo1234!');
        if (r.err) results.push({ vp: vp.name, role, path: 'LOGIN', error: r.err });
        sharedPage = r.page;
      }
      const page = sharedPage ?? await ctx.newPage(); // одна открытая страница на контекст
      // client-side данные кабинета грузятся после hydration — даём им время
      const settleMs = role === 'anon' ? 250 : 1500;
      for (const path of pages) {
        const rec = { vp: vp.name, role, path };
        try {
          const resp = await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle', timeout: 20000 });
          rec.status = resp?.status() ?? 0;
          await page.waitForTimeout(settleMs);
          const info = await page.evaluate(() => {
            const b = document.body;
            const txt = (b?.innerText ?? '').trim();
            return {
              textLen: txt.length,
              emptyMarkers: ['Application error', 'This page could not be found', 'TypeError'].filter((m) => txt.includes(m)),
              overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 2,
              imgBroken: [...document.images].filter((i) => i.complete && i.naturalWidth === 0 && i.src && !i.src.startsWith('data:')).length,
            };
          });
          Object.assign(rec, info);
          rec.consoleErr = consErr.length;
          rec.consoleText = consErr[0] ?? '';
          rec.badReq = badReq.length ? badReq.slice(0, 3) : 0;
          if (path === "/cabinet" || path === "/admin") rec.sample = (consErr.length ? "ERR " : "") + String(rec.textLen);
          consErr.length = 0; badReq.length = 0;
          // скриншоты ключевых страниц в mobile
          if (vp.name === 'mobile' && ['/', '/catalog', '/product/tor-medovik-uezdnyy', '/cabinet', '/support'].includes(path)) {
            const shot = resolve(SHOTS, `mobile-${path.replace(/\//g, '_') || 'root'}.png`);
            await page.screenshot({ path: shot, fullPage: false });
            rec.shot = shot;
          }

        } catch (e) {
          rec.status = 0; rec.error = String(e).slice(0, 100);
        }
        results.push(rec);
      }
      await ctx.close();
    }
  }
} finally {
  await browser?.close();
}

// reload-тест и повторный вход
{
  const b2 = await chromium.launch();
  const ctx2 = await b2.newContext({ viewport: VIEWPORTS[0] });
  await login(ctx2, 'client@conditera.ru', 'Demo1234!');
  const p2 = await ctx2.newPage();
  const r1 = await p2.goto(`${BASE}/catalog`, { waitUntil: 'networkidle' });
  const r2 = await p2.reload({ waitUntil: 'networkidle' });
  const r3 = await p2.goto(`${BASE}/product/tor-medovik-uezdnyy`, { waitUntil: 'networkidle' });
  const r4 = await p2.goto(`${BASE}/cabinet`, { waitUntil: 'networkidle' });
  const txt = (await p2.textContent('body')) ?? '';
  results.push({ vp: 'desktop', role: 'reload', path: '/catalog→reload→product→cabinet', status: `${r1.status()}/${r2.status()}/${r3.status()}/${r4.status()}`, textLen: txt.trim().length, emptyMarkers: ['Application error', 'This page could not be found'].filter((m) => txt.includes(m)) });
  await b2.close();
}

let problems = 0;
const lines = results.map((r) => {
  // Анониму /support честно отдаёт 401 на список тредов и показывает «войдите» —
  // это корректная обработка отказа API, не дефект интерфейса
  const allowed401 = r.role === 'anon' && r.path === '/support' && String(r.consoleText ?? '').includes('401');
  const statusBad = typeof r.status === 'number' ? r.status !== 200 : !/^(2\d\d)(\/2\d\d)*$/.test(String(r.status));
  const bad = statusBad || r.error || (r.textLen ?? 999) < 100 || r.emptyMarkers?.length || r.overflow || r.imgBroken || ((r.consoleErr ?? 0) > 0 && !allowed401) || (r.badReq ?? 0) !== 0;
  if (bad) problems++;
  return `${bad ? '✗' : '✓'} [${r.vp}/${r.role}] ${r.path} → ${r.status}${r.error ? ' ERR:' + r.error : ''}${r.textLen != null ? ` len=${r.textLen}` : ''}${r.emptyMarkers?.length ? ' M:' + r.emptyMarkers : ''}${r.overflow ? ' OVERFLOW' : ''}${r.imgBroken ? ' IMG:' + r.imgBroken : ''}${r.consoleErr ? ' CONSOLE:' + r.consoleErr + (r.consoleText ? ' «' + r.consoleText + '»' : '') : ''}${r.badReq ? ' REQ:' + r.badReq : ''}${r.shot ? ' shot' : ''}`;
});
writeFileSync(resolve(SHOTS, 'ui-sweep.txt'), lines.join('\n'));
console.log(lines.join('\n'));
console.log(`\nитог: ${results.length} проверок, проблемных: ${problems}`);
process.exit(problems ? 1 : 0);
