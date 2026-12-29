// Диагностика: /api/orders для studio@conditera.ru на staging — my_role и статус заказа 47de2bb5
const BASE = process.env.BASE || 'http://127.0.0.1:3100';
const jar = [];
async function http(method, path, body) {
  const cookie = jar.map((c) => c.split(';')[0]).join('; ');
  const csrfRaw = (jar.find((c) => c.startsWith('conditera-csrf')) || '').split('=')[1] || '';
  const csrfToken = decodeURIComponent(csrfRaw.split(';')[0]);
  const headers = { 'content-type': 'application/json', cookie };
  if (body) headers['x-csrf-token'] = csrfToken;
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  for (const sc of res.headers.getSetCookie?.() || []) jar.push(sc);
  const text = await res.text();
  return { status: res.status, text };
}
const csrf = await http('GET', '/api/csrf');
console.log('csrf:', csrf.status);
const login = await http('POST', '/api/auth/login', { email: 'studio@conditera.ru', password: 'Demo1234!' });
console.log('login:', login.status, login.text.slice(0, 120));
const orders = await http('GET', '/api/orders');
console.log('orders:', orders.status);
let j = {};
try { j = JSON.parse(orders.text); } catch { console.log('тело не JSON:', orders.text.slice(0, 200)); }
const list = j?.data?.orders || j?.orders || j?.data || [];
console.log('всего заказов у студии:', Array.isArray(list) ? list.length : typeof list);
for (const o of Array.isArray(list) ? list.slice(0, 6) : []) {
  console.log(`- ${String(o.id).slice(0, 8)} status=${o.status} my_role=${o.my_role} total=${o.total_minor} kind=${o.kind || o.order_kind || '?'} org=${o.org_id || o.organization_id || '—'}`);
}
const target = (Array.isArray(list) ? list : []).find((o) => String(o.id).startsWith('47de2bb5'));
console.log('целевой 47de2bb5:', target ? JSON.stringify({ status: target.status, my_role: target.my_role, assigned: target.assigned_user_id, photos: (target.fulfilment_photos || []).length }) : 'НЕ НАЙДЕН в /api/orders студии');
