#!/usr/bin/env node
// Сидер единой номенклатуры ингредиентов (ТЗ §3, §4): глобальный справочник строится
// ИЗ подтверждённых производственных карт (public.recipes.ingredients) — имена и единицы
// берутся из источника, ничего не придумывается. Ингредиент создаётся, только если в
// картах есть распознаваемая единица (г/кг → г, мл/л → мл, шт → шт); строки «по вкусу»
// и ложки без плотности к складу не сводятся (is_mappable=false, видно кондитеру).
// Также заполняется recipe_ingredient_map: каждая строка карты → нормализованное
// количество + сопоставление с номенклатурой по точному имени. Идемпотентен.
//
// Парсер количеств — перенос src/lib/production.ts (канонический парсер) в plain JS
// для сидера; правки в production.ts синхронизировать сюда.
import { Client } from 'pg';
import { loadEnv, dbConfig } from './runtime/env.mjs';

const cfg = dbConfig();

async function connectSeed() {
  if (process.env.CONDITERA_MIGRATE_DB_PASSWORD) {
    const migrator = new Client({
      host: cfg.host, port: cfg.port, user: 'conditera_migrator',
      password: process.env.CONDITERA_MIGRATE_DB_PASSWORD, database: cfg.database,
    });
    try { await migrator.connect(); console.log('[seed-nomenclature] контур: conditera_migrator'); return migrator; }
    catch { /* fallback ниже */ }
  }
  const c = new Client({ connectionString: cfg.connectionString });
  await c.connect();
  return c;
}

// ---------- парсер количеств (синхронизирован с src/lib/production.ts) ----------
const UNIT_MAP = [
  { re: /^(г|гр|г\.?|грамм|граммов?)$/i, unit: 'г', group: 'mass', k: 1 },
  { re: /^(кг|килограмм|кг\.?)$/i, unit: 'г', group: 'mass', k: 1000 },
  { re: /^(мл|миллилитр|мл\.?)$/i, unit: 'мл', group: 'volume', k: 1 },
  { re: /^(л|литр|л\.?)$/i, unit: 'мл', group: 'volume', k: 1000 },
  { re: /^(шт|шт\.?|штук| piece|pieces)$/i, unit: 'шт', group: 'count', k: 1 },
  { re: /^(ч\.?\s?л|чайн\.?\s?л|чайная ложка|чайные ложки)$/i, unit: 'ч.л.', group: 'spoon', k: 1 },
  { re: /^(ст\.?\s?л|стол\.?\s?л|столовая ложка|столовые ложки)$/i, unit: 'ст.л.', group: 'spoon', k: 1 },
];
function parseNum(s) {
  const v = parseFloat(s.replace(',', '.').trim());
  return Number.isFinite(v) && v > 0 ? v : null;
}
export function parseAmount(raw) {
  const cleaned = String(raw ?? '').replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  const m = cleaned.match(/^([\d.,\s–\-/]+)\s*([а-яa-z.]+)\.?$/i);
  if (!m?.[1] || !m?.[2]) return { qty: null, unit: null, group: null, display: cleaned || String(raw ?? '').trim() };
  const numPart = m[1].trim();
  const unitPart = m[2].trim();
  const range = numPart.match(/^(\d+[.,]?\d*)\s*[–\-]\s*(\d+[.,]?\d*)$/);
  let qty;
  if (range?.[1] && range?.[2]) {
    const a = parseNum(range[1]);
    const b = parseNum(range[2]);
    qty = a != null && b != null ? Math.round(((a + b) / 2) * 10) / 10 : null;
  } else {
    qty = parseNum(numPart);
  }
  const rule = UNIT_MAP.find((r) => r.re.test(unitPart));
  if (qty == null || !rule) return { qty: null, unit: null, group: null, display: cleaned || String(raw ?? '').trim() };
  return { qty: Math.round(qty * rule.k * 100) / 100, unit: rule.unit, group: rule.group, display: cleaned };
}

const c = await connectSeed();

// ---------- 1. Собираем строки всех производственных карт ----------
const recipes = (await c.query(`select id, title, ingredients from public.recipes where ingredients is not null`)).rows;
const nameStats = new Map(); // lower name → { display, units:Set(base), groups:Set }
let lineCount = 0;
for (const r of recipes) {
  const list = Array.isArray(r.ingredients) ? r.ingredients : [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    const name = String(item?.name ?? '').trim();
    if (!name) continue;
    const parsed = parseAmount(item?.amount ?? '');
    const key = name.toLowerCase().replace(/\s+/g, ' ');
    const st = nameStats.get(key) ?? { display: name, units: new Set(), groups: new Set() };
    if (parsed.unit) st.units.add(parsed.unit);
    if (parsed.group) st.groups.add(parsed.group);
    nameStats.set(key, st);
    lineCount++;
  }
}

// ---------- 2. Создаём глобальные позиции (только с распознаваемой базовой единицей) ----------
const GROUP_TO_BASE = { mass: 'г', volume: 'мл', count: 'шт' };
const BASE_TO_FACTOR = { 'кг': 1000, 'г': 1, 'л': 1000, 'мл': 1, 'шт': 1 };
let created = 0, updated = 0;
for (const [key, st] of nameStats) {
  if (st.units.size === 0) continue;               // «по вкусу» / ложки — позицию не придумываем
  if (st.groups.size !== 1) continue;              // масса+объём у одного имени — неоднозначно, не сводим
  const baseUnit = GROUP_TO_BASE[[...st.groups][0]];
  const unit = [...st.units][0];
  // закупочная единица и коэффициент: только разумные соответствия, без выдумки плотности
  const purchaseUnit = baseUnit === 'г' ? 'кг' : baseUnit === 'мл' ? 'л' : 'шт';
  const factor = BASE_TO_FACTOR[purchaseUnit];
  const res = await c.query(
    `insert into public.ingredients(name, category, base_unit, purchase_unit, purchase_factor, scope)
     values ($1, 'общее', $2, $3, $4, 'global')
     on conflict (name_lower, base_unit, coalesce(org_id::text,''), coalesce(owner_user_id::text,''))
     do update set updated_at = now() returning (xmax = 0) as inserted`,
    [st.display, baseUnit, purchaseUnit, factor]
  );
  if (res.rows[0]?.inserted) created++; else updated++;
}

// ---------- 3. Карта связей строк рецептур с номенклатурой ----------
const ingRows = (await c.query(`select id, name, base_unit from public.ingredients where scope='global'`)).rows;
const ingByKey = new Map(ingRows.map((x) => [`${x.name.toLowerCase().replace(/\s+/g, ' ')}|${x.base_unit}`, x]));
let mapped = 0, unmapped = 0, refreshed = 0;
for (const r of recipes) {
  const list = Array.isArray(r.ingredients) ? r.ingredients : [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    const name = String(item?.name ?? '').trim();
    if (!name) continue;
    const parsed = parseAmount(item?.amount ?? '');
    const key = name.toLowerCase().replace(/\s+/g, ' ');
    let ingredientId = null, unit = null, qty = null;
    if (parsed.unit && parsed.qty != null) {
      unit = parsed.unit;
      qty = parsed.qty;
      const ing = ingByKey.get(`${key}|${parsed.unit}`);
      if (ing) ingredientId = ing.id;
    }
    const mappable = ingredientId != null && unit != null && qty != null;
    await c.query(
      `insert into public.recipe_ingredient_map(recipe_id, line_no, raw_name, raw_amount, ingredient_id, qty, unit, is_mappable)
       values ($1,$2,$3,$4,$5,$6,$7,$8)
       on conflict (recipe_id, line_no) do update set
         raw_name = excluded.raw_name, raw_amount = excluded.raw_amount,
         ingredient_id = excluded.ingredient_id, qty = excluded.qty, unit = excluded.unit,
         is_mappable = excluded.is_mappable, updated_at = now()`,
      [r.id, i + 1, name.slice(0, 300), String(item?.amount ?? '').slice(0, 300), ingredientId, qty, unit, mappable]
    );
    if (mappable) mapped++; else unmapped++;
  }
  refreshed++;
}

// ---------- 4. Аллергены номенклатуры: из подтверждённых производственных карт ----------
// Аллерген позиции = объединение аллергенов всех карт, где позиция встречается
// (источник — recipes.allergens производственных карт; ничего не придумывается).
let allergensUpdated = 0;
const recipeAllergens = (await c.query(`select id, allergens from public.recipes where allergens is not null`)).rows;
const recipeNameToAllergens = new Map();
for (const r of recipes) {
  const ra = recipeAllergens.find((x) => x.id === r.id);
  const list = Array.isArray(r.ingredients) ? r.ingredients : [];
  for (const item of list) {
    const key = String(item?.name ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (!key) continue;
    const prev = recipeNameToAllergens.get(key) ?? new Set();
    for (const a of ra?.allergens ?? []) prev.add(String(a).toLowerCase());
    recipeNameToAllergens.set(key, prev);
  }
}
for (const ing of ingRows) {
  const set = recipeNameToAllergens.get(ing.name.toLowerCase().replace(/\s+/g, ' '));
  const allergens = set ? [...set].sort() : [];
  await c.query(`update public.ingredients set allergens = $2, updated_at = now() where id = $1`, [ing.id, allergens]);
  if (allergens.length > 0) allergensUpdated++;
}

const cnt = (await c.query(`select
  (select count(*) from public.ingredients where scope='global') as ingredients,
  (select count(*) from public.recipe_ingredient_map) as map_rows,
  (select count(*) from public.recipe_ingredient_map where is_mappable) as mappable,
  (select count(*) from public.ingredients where scope='global' and array_length(allergens,1) > 0) as with_allergens`)).rows[0];
console.log(`[seed-nomenclature] OK: карт=${recipes.length}, строк карт=${lineCount}; глобальных позиций создано=${created}, обновлено=${updated}; строк карты mappable=${mapped}, не сведено=${unmapped} (ложки/по вкусу/нет позиции); итого ингредиентов=${cnt.ingredients}, строк карты=${cnt.map_rows}, mappable=${cnt.mappable}, позиций с аллергенами из карт=${cnt.with_allergens}`);
await c.end();
