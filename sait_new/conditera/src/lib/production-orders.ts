// Серверный контур требований заказа (ТЗ §7): из неизменяемого снимка спецификации
// (orders.production_spec.tech.recipes) и карты связей рецептур с номенклатурой
// (recipe_ingredient_map) рассчитывается потребность в ингредиентах. Источник данных —
// только подтверждённые производственные карты и привязки кондитера; платформа ничего
// не домысливает. Единственный источник истины для потребности — этот модуль.
import { query, queryOne } from '@/lib/db';
import { aggregateRequirements, type CostBinding, type CostMapLine, type CostIngredientRow } from '@/lib/cost';

export type SpecBinding = { recipe_id: string; title: string; output_g: number; target_g: number; factor: number };
export type SpecTech = { recipes?: SpecBinding[]; ingredients?: unknown[]; stages?: unknown[]; allergens?: string[]; warnings?: string[]; total_target_g?: number };

export type OrderRow = {
  id: string; client_id: string; conditer_id: string; org_id: string | null; status: string;
  order_number: string; total_minor: number; production_spec: unknown; production_date: string | null;
  delivery_at: string | null; assigned_user_id: string | null;
};

export async function loadOrder(id: string): Promise<OrderRow | null> {
  return queryOne<OrderRow>(
    `select id, client_id, conditer_id, org_id, status, order_number, total_minor, production_spec,
            production_date, delivery_at, assigned_user_id
     from public.orders where id = $1`,
    [id]
  );
}

export function specTech(order: OrderRow): SpecTech | null {
  const spec = order.production_spec as { tech?: SpecTech } | null;
  return spec && typeof spec === 'object' && spec.tech ? spec.tech : null;
}

export function specBindings(order: OrderRow): CostBinding[] {
  const tech = specTech(order);
  const recipes = Array.isArray(tech?.recipes) ? tech!.recipes! : [];
  return recipes.map((r) => ({
    recipe_id: r.recipe_id,
    output_g: Number(r.output_g),
    target_g: Number(r.target_g),
    factor: Number(r.factor) > 0 ? Number(r.factor) : undefined,
  }));
}

// Полный расчёт требований заказа: агрегат по ингредиентам + строки без номенклатуры +
// план этапов (для трудозатрат) + аллергены. Гостей-смешений нет: qty в базовых единицах.
export async function computeOrderRequirements(order: OrderRow) {
  const bindings = specBindings(order);
  const recipeIds = [...new Set(bindings.map((b) => b.recipe_id))];
  if (recipeIds.length === 0) {
    return { bindings, byIngredient: new Map(), unmapped: [], recipeTitles: new Map<string, string>(), plannedMinutes: null };
  }
  const recipeRows = await query<{ id: string; title: string; ingredients: unknown }>(
    `select id, title, ingredients from public.recipes where id = any($1::uuid[])`,
    [recipeIds]
  );
  const recipeTitles = new Map(recipeRows.map((r) => [r.id, r.title]));
  const mapRows = await query<CostMapLine>(
    `select recipe_id, line_no, raw_name, ingredient_id, qty::float8 as qty, unit, is_mappable, raw_amount
     from public.recipe_ingredient_map where recipe_id = any($1::uuid[])`,
    [recipeIds]
  );
  const agg = aggregateRequirements({ bindings, recipeTitles, maps: mapRows });
  const tech = specTech(order);
  const stages: { minutes?: number }[] = Array.isArray(tech?.stages) ? tech!.stages! as { minutes?: number }[] : [];
  const plannedMinutes = stages.reduce((s: number, st) => s + (Number(st?.minutes) || 0), 0);
  return { bindings, ...agg, recipeTitles, plannedMinutes };
}

// Информация по номенклатуре для списка ингредиентов: эффективная закупочная цена —
// перекрытие владельца (частный кондитер/организация) или глобальная цена позиции (§5).
export async function loadIngredients(
  ids: string[],
  scope?: { owner_scope: 'user' | 'org'; org_id: string | null; owner_user_id: string | null }
): Promise<Map<string, CostIngredientRow>> {
  if (ids.length === 0) return new Map();
  const rows = await query<CostIngredientRow & { purchase_factor: string }>(
    `select i.id, i.name,
            coalesce(po.price_minor, i.price_minor) as price_minor,
            i.purchase_unit, i.purchase_factor::float8 as purchase_factor, i.allergens
     from public.ingredients i
     left join lateral (
       select p.price_minor from public.ingredient_prices p
       where p.ingredient_id = i.id and p.owner_scope = $2
         and (${scope?.owner_scope === 'org' ? 'p.org_id = $3::uuid' : 'p.owner_user_id = $3::uuid'})
       order by p.effective_from desc limit 1
     ) po on ${scope ? 'true' : 'false'}
     where i.id = any($1::uuid[])`,
    scope
      ? [ids, scope.owner_scope, scope.owner_scope === 'org' ? scope.org_id : scope.owner_user_id]
      : [ids, 'user', '00000000-0000-0000-0000-000000000000']
  );
  return new Map(rows.map((r) => [r.id, { ...r, purchase_factor: Number(r.purchase_factor) }]));
}

// Требования с остатками склада и резервами заказа (§7): потребность / есть / резерв / доступно / докупить
export async function orderRequirementsWithStock(order: OrderRow) {
  const req = await computeOrderRequirements(order);
  const ids = [...req.byIngredient.keys()];
  const scope = order.org_id
    ? { owner_scope: 'org' as const, org_id: order.org_id, owner_user_id: null }
    : { owner_scope: 'user' as const, owner_user_id: order.conditer_id, org_id: null };
  const ingredients = await loadIngredients(ids, scope);

  const lines: {
    ingredient_id: string; name: string; unit: string; required: number;
    physical: number; reserved_total: number; available: number;
    reserved_for_order: number; to_buy: number; enough: boolean;
    price_minor: number | null; purchase_unit: string; purchase_factor: number;
  }[] = [];
  for (const [ingId, r] of req.byIngredient) {
    const ing = ingredients.get(ingId);
    const stock = await queryOne<{ physical_base: number; reserved_base: number; available_base: number }>(
      `select coalesce(physical_base,0)::float8 as physical_base, coalesce(reserved_base,0)::float8 as reserved_base,
              (coalesce(physical_base,0) - coalesce(reserved_base,0))::float8 as available_base
       from public.ingredient_stock
       where ${scope.owner_scope === 'org' ? "owner_scope='org' and org_id = $2" : "owner_scope='user' and owner_user_id = $2"}
         and ingredient_id = $1`,
      [ingId, scope.owner_scope === 'org' ? scope.org_id : scope.owner_user_id]
    );
    const forOrder = await queryOne<{ qty: number; consumed: number }>(
      `select coalesce(sum(qty_base),0)::float8 as qty, coalesce(sum(consumed_base),0)::float8 as consumed
       from public.order_reservations
       where order_id = $1 and ingredient_id = $2 and status = 'active'`,
      [order.id, ingId]
    );
    const physical = stock?.physical_base ?? 0;
    const reservedTotal = stock?.reserved_base ?? 0;
    const available = stock?.available_base ?? 0;
    const reservedForOrder = (forOrder?.qty ?? 0) - (forOrder?.consumed ?? 0);
    const stillNeeded = Math.max(0, Math.round((r.qty - reservedForOrder) * 1000) / 1000);
    const toBuy = Math.max(0, Math.round((stillNeeded - Math.max(0, available - reservedForOrder)) * 1000) / 1000);
    lines.push({
      ingredient_id: ingId,
      name: ing?.name ?? 'Позиция без номенклатуры',
      unit: r.unit,
      required: r.qty,
      physical, reserved_total: reservedTotal, available,
      reserved_for_order: reservedForOrder,
      to_buy: toBuy,
      enough: toBuy === 0,
      price_minor: ing?.price_minor ?? null,
      purchase_unit: ing?.purchase_unit ?? '',
      purchase_factor: ing?.purchase_factor ?? 1,
    });
  }
  lines.sort((a, b) => (a.enough === b.enough ? a.name.localeCompare(b.name, 'ru') : a.enough ? 1 : -1));
  return { ...req, lines, scope, unmapped: req.unmapped };
}
