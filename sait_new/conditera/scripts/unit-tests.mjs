// Интеграционные проверки инфраструктуры Conditera («npm test»): БД доступна, миграции
// применены, ключевые функции/политики/ограничения существуют. Падает при любой утрате
// объектов, от которых зависит бизнес-логика (машина состояний, идемпотентность, RLS).
import { Client } from 'pg';
import { loadEnv } from './runtime/env.mjs';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

// env: общий загрузчик — process env старше .env.local (направление в staging/CI)
const env = loadEnv();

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

  // --- Закупочный контур (20270106000000_procurement): объекты, от которых зависит бизнес-логика ---
  for (const table of ['supplier_contacts', 'supplier_items', 'supplier_item_prices',
                       'purchase_orders', 'purchase_order_items', 'purchase_order_events',
                       'ingredient_batches', 'batch_events', 'purchase_receipts', 'purchase_receipt_lines',
                       'inventory_sessions', 'inventory_lines', 'purchase_payments']) {
    const t = await one(`select count(*)::text as n from pg_tables where schemaname='public' and tablename='${table}'`);
    t === '1' ? ok(`таблица закупок: ${table}`) : fail(`таблица закупок отсутствует: ${table}`);
    const rls2 = await one(`select relrowsecurity::text from pg_class where relname='${table}' and relnamespace='public'::regnamespace`);
    rls2 === 'true' ? ok(`RLS включён: ${table}`) : fail(`RLS не включён: ${table}`);
  }

  const trFn = await one(`select count(*)::text as n from pg_proc where proname='purchase_order_transition_allowed'`);
  trFn !== '0' ? ok('purchase_order_transition_allowed (машина статусов в БД)') : fail('purchase_order_transition_allowed отсутствует');
  const goodT = await one(`select public.purchase_order_transition_allowed('sent','received')::text as t`);
  const badT = await one(`select public.purchase_order_transition_allowed('draft','received')::text as t`);
  goodT === 'true' && badT === 'false'
    ? ok('машина статусов: sent→received разрешён, draft→received запрещён')
    : fail(`машина статусов некорректна (${goodT}/${badT})`);

  for (const trg of ['purchase_orders_guard_trg', 'purchase_order_items_guard_trg', 'warehouse_ops_batch_apply_trg']) {
    const t = await one(`select count(*)::text as n from pg_trigger where tgname='${trg}' and tgisinternal = false`);
    t !== '0' ? ok(`триггер: ${trg}`) : fail(`триггер отсутствует: ${trg}`);
  }

  const batchCol = await one(`select count(*)::text as n from information_schema.columns where table_name='warehouse_ops' and column_name='batch_id'`);
  batchCol === '1' ? ok('warehouse_ops.batch_id (прослеживаемость списаний)') : fail('warehouse_ops.batch_id отсутствует');

  const supCols = await one(`select count(*)::text as n from information_schema.columns where table_name='suppliers' and column_name in ('supplier_type','lead_days_min','lead_days_max','min_order_minor','payment_terms')`);
  supCols === '5' ? ok('suppliers: расширенный реестр (тип, сроки, мин. заказ, оплата)') : fail(`suppliers: колонки реестра неполные (${supCols}/5)`);

  const invCheck = await one(`select count(*)::text as n from pg_constraint where conname='inventory_confirmed_fields_check'`);
  invCheck === '1' ? ok('inventory: подтверждение фиксирует confirmed_by/confirmed_at') : fail('inventory_confirmed_fields_check отсутствует');

  // Прямой заказ из конструктора: связь словарь ↔ производственные карты + идемпотентность формы
  const ccrTable = await one(`select count(*)::text as n from information_schema.tables where table_name='cake_component_recipes'`);
  ccrTable === '1' ? ok('cake_component_recipes (связь компонент → производственная карта)') : fail('cake_component_recipes отсутствует');

  const links = await one(`select count(*)::text as n from public.cake_component_recipes`);
  Number(links) >= 40 ? ok(`бэкфилл связей начинок с картами (${links} связей)`) : fail(`связей карта↔начинка слишком мало: ${links}`);

  const orphanLinks = await one(`select count(*)::text as n from public.cake_component_recipes m
     left join public.cake_components c on c.id = m.component_id
     left join public.recipes r on r.id = m.recipe_id
     where c.id is null or r.id is null or r.moderation_state <> 'approved'`);
  orphanLinks === '0' ? ok('связи карта↔начинка консистентны (approved-рецепты)') : fail(`неконсистентные связи: ${orphanLinks}`);

  const rlsCcr = await one(`select relrowsecurity::text from pg_class where relname='cake_component_recipes' and relnamespace='public'::regnamespace`);
  rlsCcr === 'true' ? ok('RLS включён: cake_component_recipes') : fail('RLS не включён: cake_component_recipes');

  // Административное управление связями (20270107000001): политика записи для runtime-роли
  const rlsWriteCcr = await one(`select count(*)::text as n from pg_policies where tablename='cake_component_recipes' and policyname='rls_service_role_all'`);
  rlsWriteCcr !== '0' ? ok('RLS-политика записи cake_component_recipes (админ-управление связями)') : fail('политика записи cake_component_recipes отсутствует');

  const projCols = await one(`select count(*)::text as n from information_schema.columns where table_name='cake_projects' and column_name in ('diameter_cm','client_key')`);
  projCols === '2' ? ok('cake_projects.diameter_cm + client_key (спецификация и идемпотентность формы)') : fail(`колонки cake_projects неполные (${projCols}/2)`);

  const ckIdx = await one(`select count(*)::text as n from pg_indexes where indexname='cake_projects_client_key_key'`);
  ckIdx === '1' ? ok('уникальный индекс cake_projects.client_key (идемпотентность отправки)') : fail('уникальный индекс client_key отсутствует');
} catch (e) {
  fail(`инфраструктура: ${e.message}`);
} finally {
  await client.end();
}
console.log(failures === 0 ? '[unit-tests] всё ок' : `[unit-tests] ЕСТЬ ОШИБКИ: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
