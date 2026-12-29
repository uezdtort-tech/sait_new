// Диагностика матчинга RLS-политик
const { Client } = require('pg');
const { adminConnString } = require('./runtime/db-conn.cjs');
(async () => {
  const a = new Client({ connectionString: 'postgresql://conditera_app@127.0.0.1:5432/conditera' });
  await a.connect();
  const h = await a.query("select pg_has_role('conditera_app'::regrole, 'service_role'::regrole, 'member') as member, pg_has_role('conditera_app'::regrole, 'service_role'::regrole, 'usage') as usage");
  console.log('pg_has_role:', h.rows[0]);
  const ex = await a.query('explain (costs off) select * from public.orders');
  console.log('EXPLAIN orders (app):', ex.rows.map((x) => x['QUERY PLAN']).join('\n').slice(0, 400));
  await a.end();
  const c = new Client({ connectionString: adminConnString() });
  await c.connect();
  const p = await c.query("select policyname, cmd, roles, qual, with_check from pg_policies where schemaname='public' and tablename='orders'");
  console.log('orders policies:', JSON.stringify(p.rows, null, 1).slice(0, 900));
  await c.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
