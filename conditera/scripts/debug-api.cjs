const { adminConnString } = require('./runtime/db-conn.cjs');
// Отладка API: вход кондитером → upload → создание карточки. Печать полных ответов.
const BASE = process.env.BASE || 'http://127.0.0.1:3000';

(async () => {
  const csrfRes = await fetch(`${BASE}/api/csrf`);
  const csrfCookie = csrfRes.headers.getSetCookie().map((s) => s.split(';')[0]).find((s) => s.startsWith('conditera-csrf='));
  const csrfToken = csrfCookie ? decodeURIComponent(csrfCookie.split('=')[1]) : '';
  console.log('[csrf]', csrfToken.slice(0, 8) + '…');

  const loginRes = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrfToken, Cookie: csrfCookie },
    body: JSON.stringify({ email: 'anna@conditera.ru', password: 'Demo1234!' }),
  });
  console.log('[login]', loginRes.status);
  const authCookies = loginRes.headers.getSetCookie().map((s) => s.split(';')[0]);
  const cookieJar = [csrfCookie, ...authCookies].filter(Boolean).join('; ');
  // после входа сервер выдаёт НОВУЮ csrf-куку — для следующих запросов берём именно её
  const freshCsrf = (authCookies.find((c) => c.startsWith('conditera-csrf=')) ?? csrfCookie).split('=')[1];
  const csrf2 = decodeURIComponent(freshCsrf);

  // upload
  const fs = require('node:fs');
  const fd = new FormData();
  fd.append('file', new Blob([fs.readFileSync('/tmp/e2e-fixtures/cake-a.png')], { type: 'image/png' }), 'cake-a.png');
  const upRes = await fetch(`${BASE}/api/upload`, {
    method: 'POST',
    headers: { 'x-csrf-token': csrf2, Cookie: cookieJar },
    body: fd,
  });
  const upJson = await upRes.json().catch(() => null);
  console.log('[upload]', upRes.status, JSON.stringify(upJson));

  if (!upJson?.data?.url) process.exit(1);

  // создание карточки: 3 фото, аллергены, сахарозаменители; категория — из БД (отдельного API нет)
  const { Client } = require('pg');
  const pc = new Client({ connectionString: adminConnString() });
  await pc.connect();
  const cat = await pc.query(`select id from public.categories where is_active = true and parent_id is not null order by title limit 1`);
  const categoryId = cat.rows[0]?.id;
  await pc.end();
  console.log('[category]', categoryId);
  const createRes = await fetch(`${BASE}/api/catalog/products`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf2, Cookie: cookieJar },
    body: JSON.stringify({
      title: 'Морковный торт с финиками (API-тест)',
      category_id: categoryId,
      price_minor: 190000,
      weight_g: 1200,
      min_lead_hours: 48,
      description: 'Морковные коржи, крем на финиковом сиропе, без рафинированного сахара.',
      photos: [upJson.data.url, '/products/pryaniki-10.svg', '/products/konfety-16.svg'],
      allergens: ['Глютен (мука)', 'Яйца', 'Орехи'],
      sugar_substitutes: ['Финиковый сироп', 'Эритрит'],
    }),
  });
  const createJson = await createRes.json().catch(() => null);
  console.log('[create]', createRes.status, JSON.stringify(createJson));

})();
