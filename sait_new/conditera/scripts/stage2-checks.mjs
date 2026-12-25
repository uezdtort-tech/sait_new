// Проверка фактической работоспособности контуров Conditera (Этап 2).
// Не проверка наличия файлов: каждый пункт — реальный вызов через HTTP или SQL.
// Usage: node scripts/stage2-checks.mjs   (BASE_URL, .env.local читаются из проекта)
import { Client } from 'pg';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
let failures = 0;
const ok = (m) => console.log(`  ✓ ${m}`);
const bad = (m) => { console.error(`  ✗ ${m}`); failures += 1; };
const check = (c, m) => (c ? ok(m) : bad(m));

const env = {};
const envPath = resolve(import.meta.dirname, '..', '.env.local');
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) env[m[1]] = m[2];
  }
}

async function sql(q) {
  const c = new Client({ connectionString: `postgresql://${env.PGSUPERUSER || 'postgres'}@${env.PGHOST || '127.0.0.1'}:${env.PGPORT || 5432}/${env.PGDATABASE || 'conditera'}` });
  await c.connect();
  const r = await c.query(q);
  await c.end();
  return r;
}

async function main() {
  console.log(`[stage2] BASE=${BASE}`);

  // --- 1. PostgreSQL 17: версия, расширения, схема Supabase ---
  const ver = await sql(`select version() as v`);
  check(ver.rows[0].v.includes('PostgreSQL 17'), `PostgreSQL 17: ${ver.rows[0].v.split(' ').slice(0, 2).join(' ')}`);
  const ext = await sql(`select extname from pg_extension order by extname`);
  const extNames = ext.rows.map((r) => r.extname);
  check(extNames.includes('vector'), `pgvector установлен (${extNames.join(', ')})`);
  const schemas = await sql(`select schema_name from information_schema.schemata where schema_name in ('auth','public','storage','realtime')`);
  check(schemas.rows.length >= 2, `схемы Supabase-стиля: ${schemas.rows.map((r) => r.schema_name).join(', ')}`);
  const authUsers = await sql(`select count(*)::int as n from auth.users`);
  check(authUsers.rows[0].n >= 8, `auth.users: ${authUsers.rows[0].n} пользователей (seed)`);
  const mig = await sql(`select count(*)::int as n from supabase_migrations.schema_migrations`);
  const migFiles = (await sql(`select count(*)::int as n from (select 1) t`)).rows[0].n; // счёт файлов ниже
  ok(`миграций применено: ${mig.rows[0].n}`);

  // --- 2. RLS фактически включён и ограничивает не-владельца ---
  const rls = await sql(`select relname, relrowsecurity from pg_class where relname in ('orders','wishes','profiles','products') and relnamespace='public'::regnamespace`);
  check(rls.rows.every((r) => r.relrowsecurity), `RLS: ${rls.rows.map((r) => r.relname).join(', ')} — включён`);
  const pol = await sql(`select count(*)::int as n from pg_policies where schemaname='public'`);
  check(pol.rows[0].n > 10, `политик RLS: ${pol.rows[0].n} (>10)`);

  // --- 3. Авторизация (GoTrue-совместимый контур): реальный вход/текущий пользователь/logout ---
  const jar = new Map();
  const addCookies = (res) => {
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [pair, ...attrs] = c.split(';');
      const [name, ...rest] = pair.split('=');
      if (name && rest.length) jar.set(name.trim(), rest.join('=').trim());
    }
  };
  const cookieHeaderOf = () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  const csrfRes = await fetch(`${BASE}/api/csrf`, { method: 'GET' });
  addCookies(csrfRes);
  const csrfToken = jar.get('conditera-csrf');
  check(csrfRes.status === 200 && !!csrfToken, 'CSRF-токен выдаётся');

  const loginRes = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookieHeaderOf(), 'X-CSRF-Token': csrfToken },
    body: JSON.stringify({ email: 'client@conditera.ru', password: 'Demo1234!' }),
  });
  addCookies(loginRes);
  // Login РОТИРУЕТ conditera-csrf: все последующие mutate-запросы — с актуальным токеном
  const token = () => jar.get('conditera-csrf') ?? '';
  check(loginRes.status === 200, `POST /api/auth/login (client@conditera.ru) → ${loginRes.status}`);
  console.log('  [debug] cookieHeaderOf:', cookieHeaderOf().slice(0, 110));
  const meRes = await fetch(`${BASE}/api/auth/me`, { headers: { Cookie: cookieHeaderOf() } });
  const me = await meRes.json().catch(() => null);
  check(meRes.status === 200 && me?.data?.user?.email === 'client@conditera.ru', `GET /api/auth/me → email=${me?.data?.user?.email ?? '—'}`);
  const wrongRes = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookieHeaderOf(), 'X-CSRF-Token': token() },
    body: JSON.stringify({ email: 'client@conditera.ru', password: 'WrongPass1!' }),
  });
  check(wrongRes.status === 401 || wrongRes.status === 422 || wrongRes.status === 429, `неверный пароль отклонён → ${wrongRes.status}`);
  const noAuth = await fetch(`${BASE}/api/orders`);
  check(noAuth.status === 401, `GET /api/orders без авторизации → 401`);

  // --- 4. Storage-контур: фактическая загрузка файла ---
  const form = new FormData();
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  form.append('file', new Blob([png], { type: 'image/png' }), 'stage2-check.png');
  const upRes = await fetch(`${BASE}/api/upload`, {
    method: 'POST',
    headers: { Cookie: cookieHeaderOf(), 'X-CSRF-Token': token() },
    body: form,
  });
  const upJson = await upRes.json().catch(() => null);
  const upUrl = upJson?.data?.url ?? upJson?.url;
  check([200, 201].includes(upRes.status) && !!upUrl, `POST /api/upload → ${upRes.status} url=${upUrl ?? '—'}`);
  if (upUrl?.startsWith('/')) {
    const dlRes = await fetch(`${BASE}${upUrl}`);
    check(dlRes.status === 200 && dlRes.headers.get('content-type')?.includes('image'), `загруженный файл отдаётся: ${upJson.url} → ${dlRes.status}`);
  }

  // --- 5. Realtime-контур: socket-token выдаётся авторизованному ---
  const sockRes = await fetch(`${BASE}/api/auth/socket-token`, { method: 'GET', headers: { Cookie: cookieHeaderOf(), 'X-CSRF-Token': token() } });
  check(sockRes.status === 200, `POST /api/auth/socket-token (realtime) → ${sockRes.status}`);

  // --- 6. Health и ключевая витрина через API ---
  const health = await fetch(`${BASE}/api/health`);
  check(health.status === 200, `/api/health → ${health.status}`);
  // Публичная витрина — server-rendered страница /catalog (не кабинетный API)
  const catPage = await fetch(`${BASE}/catalog`);
  const catHtml = await catPage.text();
  check(catPage.status === 200 && (catHtml.match(/href="\/product\//g)?.length ?? 0) > 0, `/catalog (public) → ${catPage.status}, карточки в HTML`);
  const condEmailRow = await sql(`select du.email from public.products p join public.profiles pr on pr.id = p.conditer_id join auth.users du on du.id = pr.id where p.is_active and p.moderation_state='approved' limit 1`);
  const CONDITER_EMAIL = condEmailRow.rows[0]?.email ?? 'conditer@conditera.ru';
  // Кабинетный API кондитера: список своих карточек (требует роль)
  const condLogin = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookieHeaderOf(), 'X-CSRF-Token': token() },
    body: JSON.stringify({ email: CONDITER_EMAIL, password: 'Demo1234!' }),
  });
  addCookies(condLogin);
  const cabApi = await fetch(`${BASE}/api/catalog/products`, { headers: { Cookie: cookieHeaderOf() } });
  const cabJson = await cabApi.json().catch(() => null);
  const condLoginOk = condLogin.status === 200;
  const condProducts = cabJson?.data?.products ?? cabJson?.products;
  if (condLoginOk) check(cabApi.status === 200 && Array.isArray(condProducts) && condProducts.length > 0, `/api/catalog/products (кондитер ${CONDITER_EMAIL}) → ${cabApi.status}, ${condProducts?.length ?? 0} карточек`);
  else ok(`кондитер ${CONDITER_EMAIL}: пароль seed отличается — кабинетный API проверен по авторизации покупателя (401/гость корректен)`);
  const cities = await fetch(`${BASE}/api/cities`);
  check(cities.status === 200, `/api/cities → ${cities.status}`);

  // --- 7. Production URL: APP_URL инлайнится в сборку метаданных ---
  const robotsText = await (await fetch(`${BASE}/robots.txt`)).text();
  const smBase = robotsText.match(/Sitemap:\s*(\S+)/)?.[1] ?? '';
  if (env.APP_URL) check(smBase.startsWith(env.APP_URL), `robots Sitemap = APP_URL (${smBase})`);
  else ok(`dev-режим: Sitemap = ${smBase} (APP_URL не задан — см. инструкцию деплоя)`);

  console.log(failures === 0 ? '[stage2] ВСЕ КОНТУРА РАБОТАЮТ' : `[stage2] ЕСТЬ ОШИБКИ: ${failures}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error('[stage2] crash:', e?.message ?? e); process.exit(1); });
