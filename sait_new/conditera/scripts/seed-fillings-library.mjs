// Сидер библиотеки начинок «Начинки.xlsx» → cake_components + recipes.
// Идемпотентен: upsert по slug (компоненты) и id (рецептуры). Цена не перетирается
// (в источнике коммерческих цен нет — остаются 0 или значения, заданные админом).
// Данные: scripts/data/fillings-library.json (генератор: scripts/parse_nachinki.py в корне sandbox).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';
import { loadEnv, dbConfig } from './runtime/env.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const env = loadEnv();
const cfg = dbConfig();
const DATA = JSON.parse(readFileSync(resolve(import.meta.dirname, 'data', 'fillings-library.json'), 'utf8'));

// Контур подключения — как в scripts/seed.mjs: мигратор в Docker, админ-fallback в dev.
async function connectSeed() {
  if (process.env.CONDITERA_MIGRATE_DB_PASSWORD) {
    const migrator = new Client({
      host: env.PGHOST || '127.0.0.1', port: Number(env.PGPORT || 5432), user: 'conditera_migrator',
      password: process.env.CONDITERA_MIGRATE_DB_PASSWORD, database: env.PGDATABASE || 'conditera',
    });
    try {
      await migrator.connect();
      console.log('[seed-library] контур: conditera_migrator');
      return migrator;
    } catch { /* fallback ниже */ }
  }
  const c = new Client({ connectionString: cfg.connectionString });
  await c.connect();
  return c;
}

const c = await connectSeed();

// 1. Словарь конструктора: 46 начинок + base/soaking/coating/decor из состава рецептур.
const KIND_PLAN = [
  ['fillings', 'filling', (f) => 10 + f.n, 'per_kg'],
  ['extras.base', 'base', (_x, i) => 10 + i, 'per_kg'],
  ['extras.soaking', 'soaking', (_x, i) => 10 + i, 'per_kg'],
  ['extras.coating', 'coating', (_x, i) => 10 + i, 'per_kg'],
  ['extras.decor', 'decor', (_x, i) => 10 + i, 'fixed'],
];
function itemsOf(path) {
  if (path === 'fillings') return DATA.fillings;
  const [, sub] = path.split('.');
  return DATA.extras[sub].map((x) => ({ ...x }));
}
let comps = 0;
for (const [path, kind, sortFn, unit] of KIND_PLAN) {
  for (const [i, item] of itemsOf(path).entries()) {
    await c.query(
      `insert into public.cake_components(kind, slug, name, description, price_minor, price_unit, allergens, sort)
       values ($1,$2,$3,$4,0,$5,$6::text[],$7)
       on conflict (slug) do update set
         kind = excluded.kind, name = excluded.name, description = excluded.description,
         allergens = excluded.allergens, sort = excluded.sort, is_active = true`,
      [kind, item.slug, item.name, item.description || null, unit, item.allergens || [], sortFn(item, i)]
    );
    comps++;
  }
}

// 2. Производственные карты → recipes (автор — демо-студия; при её отсутствии пропускаем).
const studio = await c.query(
  `select u.id from auth.users u
    join public.user_roles ur on ur.user_id = u.id
    join public.roles r on r.id = ur.role_id
   where u.email = 'studio@conditera.ru' and r.slug in ('conditer','studio')
   limit 1`
);
let recs = 0;
if (studio.rows.length === 0) {
  console.log('[seed-library] studio@conditera.ru не найдена — рецептуры пропущены (запустите основной сид)');
} else {
  const conditerId = studio.rows[0].id;
  for (const r of DATA.recipes) {
    await c.query(
      `insert into public.recipes(id, conditer_id, title, description, ingredients, steps, allergens, is_public, price_minor, moderation_state)
       values ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::text[],true,0,'approved')
       on conflict (id) do update set
         title = excluded.title, description = excluded.description,
         ingredients = excluded.ingredients, steps = excluded.steps, allergens = excluded.allergens`,
      [r.id, conditerId, r.title, r.description || '',
       JSON.stringify(r.ingredients), JSON.stringify(r.steps), r.allergens || []]
    );
    recs++;
  }
}

const { rows } = await c.query(
  `with linked as (
     insert into public.cake_component_recipes(component_id, recipe_id)
     select c.id, r.id
     from public.cake_components c
     join public.recipes r
       on r.title = '«' || c.name || '» — производственная карта'
     where c.kind = 'filling'
     on conflict do nothing
     returning recipe_id
   )
   select
     (select count(*)::int from public.cake_components where kind='filling') fillings,
     (select count(*)::int from public.cake_components) comps,
     (select count(*)::int from public.recipes) recipes,
     (select count(*)::int from public.cake_component_recipes) links`
);
console.log(`[seed-library] OK: вставлено/обновлено компонентов=${comps}, рецептур=${recs}; итого в БД: fillings=${rows[0].fillings}, components=${rows[0].comps}, recipes=${rows[0].recipes}, карт-связей=${rows[0].links}`);
await c.end();
