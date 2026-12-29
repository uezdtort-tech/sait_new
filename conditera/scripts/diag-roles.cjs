// Разовая диагностика ролей/расширений (без вывода секретов)
const { Client } = require('pg');
const { adminConnString } = require('./runtime/db-conn.cjs');
(async () => {
  const c = new Client({ connectionString: adminConnString() });
  await c.connect();
  const r = await c.query("select rolname, rolsuper, rolbypassrls, rolcanlogin from pg_roles where rolname in ('authenticated','anon','service_role','postgres','conditera_app') order by 1");
  console.table(r.rows);
  const f = await c.query('select pg_get_userbyid(extowner) as owner, extname from pg_extension');
  console.log('extensions:', f.rows.map((x) => `${x.extname}:${x.owner}`).join(', '));
  const t = await c.query("select count(*)::int as n from pg_tables where schemaname='public' and rowsecurity = false");
  console.log('public таблиц без RLS:', t.rows[0].n);
  const no = await c.query("select tablename from pg_tables where schemaname='public' and rowsecurity = false order by 1");
  console.log('список:', no.rows.map((x) => x.tablename).join(', '));
  for (const t of ['users', 'sessions', 'refresh_tokens', 'identities']) {
    const cols = await c.query(
      `select column_name from information_schema.columns where table_schema='auth' and table_name=$1 order by ordinal_position`,
      [t]
    );
    console.log(`auth.${t}:`, cols.rows.map((x) => x.column_name).join(', '));
  }
  await c.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
