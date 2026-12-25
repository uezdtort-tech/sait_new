// Интеграционные проверки инфраструктуры Conditera («npm test»): БД доступна, миграции
// применены, ключевые функции/политики/ограничения существуют. Падает при любой утрате
// объектов, от которых зависит бизнес-логика (машина состояний, идемпотентность, RLS).
import { Client } from 'pg';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const env = {};
const envPath = resolve(import.meta.dirname, '.env.local');
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) env[m[1]] = m[2];
  }
}

const client = new Client({
  connectionString: `postgresql://${env.PGSUPERUSER || 'postgres'}@${env.PGHOST || '127.0.0.1'}:${env.PGPORT || 5432}/${env.PGDATABASE || 'conditera'}`,
});
await client.connect();
let failures = 0;
const ok = (m) => console.log(`  ✓ ${m}`);
const fail = (m) => { console.error(`  ✗ ${m}`); failures += 1; };

async function one(sql) {
  const r = await client.query(sql);
  return r.rows[0]?.[Object.keys(r.rows[0] ?? {})[0]];
}

try {
  // Машина состояний заказа — единый владелец бизнес-логики переходов
  const t = await one(`select count(*)::text as n from pg_proc where proname = 'order_transition_allowed'`);
  t === '0' ? fail('order_transition_allowed отсутствует') : ok(`order_transition_allowed (${t} версия(ий))`);

  // Идемпотентность заказов
  const ik = await one(`select count(*)::text as n from pg_constraint where conrelid = 'public.orders'::regclass and conname like '%idempotency%'`);
  ik !== '0' ? ok('orders.idempotency_key constraint') : fail('orders.idempotency_key constraint отсутствует');

  // RLS на пользовательских таблицах (ТЗ §10.4); uploads в БД не хранятся (файловое хранилище)
  for (const table of ['wishes', 'orders', 'profiles', 'products', 'in_app_notifications']) {
    const rls = await one(`select relrowsecurity::text from pg_class where relname = '${table}' and relnamespace = 'public'::regnamespace`);
    rls === 'true' ? ok(`RLS включён: ${table}`) : fail(`RLS не включён: ${table}`);
  }

  // Политика «только свои желания» (ТЗ §6.3, §14 E1)
  const pol = await one(`select count(*)::text as n from pg_policies where tablename = 'wishes' and policyname = 'rls_wishes_read_own'`);
  pol !== '0' ? ok('wishes: rls_wishes_read_own') : fail('wishes: политика rls_wishes_read_own отсутствует');

  // История желаний (ТЗ §6.3): колонки контекста из 20270101000004_wish_history
  const cols = await one(`select count(*)::text as n from information_schema.columns where table_schema='public' and table_name='wishes' and column_name in ('refs','clarify_q','clarify_a','result')`);
  cols === '4' ? ok('wishes: refs/clarify_q/clarify_a/result') : fail(`wishes: колонки истории желаний — найдено ${cols}/4`);

  // Платёжная цепочка (прямой расчёт: report→confirm) — таблица + идемпотентность ключа
  const settle = await one(`select count(*)::text as n from information_schema.tables where table_schema='public' and table_name='direct_settlements'`);
  settle !== '0' ? ok('direct_settlements (прямой расчёт: report→confirm)') : fail('direct_settlements отсутствует');
  const skey = await one(`select count(*)::text as n from pg_indexes where tablename = 'direct_settlements' and indexdef ilike '%idempotency_key%'`);
  skey !== '0' ? ok('direct_settlements: уникальность idempotency_key') : fail('direct_settlements: нет защиты от двойного подтверждения оплаты');

  // Журнал миграций: применённые версии = файлы в supabase/migrations (последовательное применение)
  const applied = await one(`select count(*)::text as n from supabase_migrations.schema_migrations`);
  const files = readdirSync(resolve(import.meta.dirname, '..', 'supabase', 'migrations')).filter((f) => f.endsWith('.sql')).length;
  applied !== null && Number(applied) === files
    ? ok(`миграции: применено ${applied} = файлов ${files}`)
    : fail(`миграции: применено ${applied}, файлов ${files}`);

  // Каталог не пуст (приложение не на «пустой» БД после seed)
  const prods = await one(`select count(*)::text as n from public.products where is_active and moderation_state='approved'`);
  Number(prods) >= 10 ? ok(`витрина: ${prods} одобренных карточек`) : fail(`витрина почти пуста: ${prods}`);
} catch (e) {
  fail(`инфраструктура: ${e.message}`);
} finally {
  await client.end();
}
console.log(failures === 0 ? '[unit-tests] всё ок' : `[unit-tests] ЕСТЬ ОШИБКИ: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
