// Диагностика RLS-видимости для conditera_app
const { Client } = require('pg');
const { adminConnString } = require('./runtime/db-conn.cjs');
(async () => {
  const c = new Client({ connectionString: adminConnString() });
  await c.connect();
  const r = await c.query("select rolname, rolinherit, rolsuper, rolbypassrls from pg_roles where rolname in ('conditera_app','service_role')");
  console.table(r.rows);
  const m = await c.query("select r.rolname as member, g.rolname as granted from pg_auth_members am join pg_roles r on r.oid=am.member join pg_roles g on g.oid=am.roleid where r.rolname='conditera_app'");
  console.log('membership:', m.rows);
  const o = await c.query('select count(*)::int as n from public.orders');
  console.log('orders (postgres):', o.rows[0].n);
  await c.end();
  const a = new Client({ connectionString: 'postgresql://conditera_app@127.0.0.1:5432/conditera' });
  await a.connect();
  const cur = await a.query('select current_user, session_user');
  console.log('app соединение:', cur.rows[0]);
  const vis = await a.query('select count(*)::int as n from public.orders');
  console.log('orders (app):', vis.rows[0].n);
  const setRole = await a.query('set role service_role; select count(*)::int as n from public.orders');
  console.log('orders (set role service_role):', setRole.rows[0].n);
  await a.query('reset role');
  await a.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
