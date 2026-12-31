// Расчёт экономики изделия (ТЗ §5) — ТОЛЬКО серверный.
// Деньги: целые копейки (minor), все операции целочисленные (BigInt для деления) —
// JavaScript Number не используется для денежных вычислений, только для счётчиков и
// целых копеек. Количества: милли-единицы (int) — numeric(14,3) в БД × 1000.
//
// Разделение (ТЗ §5): расчётная себестоимость (материалы + производство) хранится
// в order_cost_plans как снапшот; коммерческое предложение — cake_offers; согласованная
// цена покупателя — orders.total_minor / production_spec.commercial.price_minor.
// Функции здесь согласованную цену никогда не перезаписывают.

export type CostIngredientRow = {
  id: string;
  name: string;
  price_minor: number | null;       // за закупочную единицу
  purchase_unit: string;
  purchase_factor: number;          // базовых единиц в закупочной
  allergens: string[] | null;
};

export type CostMapLine = {
  recipe_id: string;
  line_no: number;
  raw_name: string;
  raw_amount: string;
  ingredient_id: string | null;
  qty: number | null;               // в базовой единице (numeric(14,3))
  unit: string | null;
  is_mappable: boolean;
};

export type CostBinding = { recipe_id: string; output_g: number; target_g: number; factor?: number };

export type CostExtras = { label: string; minor: number };

export type CostOptions = {
  labor_minutes: number | null;             // план трудозатрат (из этапов спецификации)
  labor_rate_minor_per_hour: number | null; // ставка часа — задаёт кондитер, платформа не придумывает
  equipment_minor: number | null;           // оборудование/энергия — ручной ввод кондитера
  extras: CostExtras;                       // дополнительные материалы/упаковка/декор (ручные строки)
  markup_pct: number | null;                // наценка %
  discount_minor: number;                   // скидка (копейки)
  delivery_minor: number;                   // доставка (копейки)
};

export type CostLine = {
  ingredient_id: string | null;
  name: string;
  planned_base: number;              // базовых единиц (г/мл/шт), 3 знака
  unit: string;
  price_minor: number | null;        // цена закупочной единицы
  purchase_unit: string | null;
  cost_minor: number | null;         // стоимость строки
  explain: string;                   // прозрачное объяснение расчёта
};

export type CostResult = {
  lines: CostLine[];
  unmapped: { recipe_title: string; name: string; raw_amount: string }[]; // не сведено к номенклатуре
  missing_price: string[];           // позиции без подтверждённой закупочной цены
  materials_minor: number;
  labor_minor: number | null;
  equipment_minor: number;
  extras_minor: number;
  production_minor: number;
  cost_minor: number | null;         // итоговая себестоимость (null — нет полных данных о ценах)
  markup_minor: number;
  discount_minor: number;
  delivery_minor: number;
  suggested_price_minor: number | null;
  agreed_price_minor: number;        // согласованная цена (не изменяется расчётом)
  margin_minor: number | null;       // плановая маржа = согласованная цена − себестоимость
  margin_pct: number | null;
  warnings: string[];
};

// round(x) половина вверх для неотрицательных
function divRound(n: bigint, d: bigint): number {
  if (d <= 0n) throw new Error('cost: делитель должен быть > 0');
  return Number((n + d / 2n) / d);
}

// Стоимость строки в копейках: qty(милли-базовых) × цена закупочной единицы / фактор(милли)
export function lineCostMinor(qtyBase: number, priceMinor: number, factor: number): number {
  const qtyMilli = BigInt(Math.round(qtyBase * 1000));
  const factorMilli = BigInt(Math.round(factor * 1000));
  const price = BigInt(Math.round(priceMinor));
  if (qtyMilli <= 0n || factorMilli <= 0n) return 0;
  return divRound(qtyMilli * price, factorMilli);
}

export function formatMoneyRub(minor: number): string {
  return `${(minor / 100).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₽`;
}

export type ComputeCostInput = {
  bindings: CostBinding[];
  recipeTitles: Map<string, string>;        // recipe_id → title (для сообщений)
  maps: CostMapLine[];                      // строки recipe_ingredient_map по involved рецептам
  ingredients: Map<string, CostIngredientRow>;
  options: CostOptions;
  agreedPriceMinor: number;
};

// Требования по ингредиентам заказа: свёртка карт рецептур с коэффициентом пересчёта
// каждой привязки (target_g / output_g — кондитерская привязка из спецификации).
export function aggregateRequirements(input: Pick<ComputeCostInput, 'bindings' | 'recipeTitles' | 'maps'>): {
  byIngredient: Map<string, { qty: number; unit: string; sources: string[] }>;
  unmapped: { recipe_title: string; name: string; raw_amount: string }[];
} {
  const byIngredient = new Map<string, { qty: number; unit: string; sources: string[] }>();
  const unmapped: { recipe_title: string; name: string; raw_amount: string }[] = [];
  const mapsByRecipe = new Map<string, CostMapLine[]>();
  for (const m of input.maps) {
    const arr = mapsByRecipe.get(m.recipe_id) ?? [];
    arr.push(m);
    mapsByRecipe.set(m.recipe_id, arr);
  }
  for (const b of input.bindings) {
    const factor = b.factor ?? (b.output_g > 0 ? b.target_g / b.output_g : 0);
    if (!(factor > 0)) continue;
    const title = input.recipeTitles.get(b.recipe_id) ?? b.recipe_id;
    for (const line of mapsByRecipe.get(b.recipe_id) ?? []) {
      if (line.is_mappable && line.ingredient_id && line.qty != null && line.unit) {
        const scaled = Math.round(line.qty * factor * 1000) / 1000;
        const prev = byIngredient.get(line.ingredient_id);
        if (prev) prev.qty = Math.round((prev.qty + scaled) * 1000) / 1000;
        else byIngredient.set(line.ingredient_id, { qty: scaled, unit: line.unit, sources: [title] });
      } else {
        unmapped.push({ recipe_title: title, name: line.raw_name, raw_amount: line.raw_amount });
      }
    }
  }
  return { byIngredient, unmapped };
}

export function computeCost(input: ComputeCostInput): CostResult {
  const { byIngredient, unmapped } = aggregateRequirements(input);
  const lines: CostLine[] = [];
  const missingPrice: string[] = [];
  const warnings: string[] = [];

  for (const [ingId, req] of byIngredient) {
    const ing = input.ingredients.get(ingId);
    const name = ing?.name ?? req.sources.join(', ');
    if (!ing) {
      missingPrice.push(name);
      continue;
    }
    if (ing.price_minor == null || ing.price_minor <= 0) {
      missingPrice.push(name);
      lines.push({
        ingredient_id: ingId, name, planned_base: req.qty, unit: req.unit,
        price_minor: null, purchase_unit: ing.purchase_unit, cost_minor: null,
        explain: `${req.qty.toLocaleString('ru-RU')} ${req.unit} — закупочная цена не задана`,
      });
      continue;
    }
    const cost = lineCostMinor(req.qty, ing.price_minor, ing.purchase_factor);
    lines.push({
      ingredient_id: ingId, name, planned_base: req.qty, unit: req.unit,
      price_minor: ing.price_minor, purchase_unit: ing.purchase_unit, cost_minor: cost,
      explain: `${req.qty.toLocaleString('ru-RU')} ${req.unit} × ${formatMoneyRub(ing.price_minor)} за ${ing.purchase_unit} (1 ${ing.purchase_unit} = ${ing.purchase_factor} ${req.unit}) = ${formatMoneyRub(cost)}`,
    });
  }
  lines.sort((a, b) => a.name.localeCompare(b.name, 'ru'));

  let materials = 0;
  for (const l of lines) {
    if (l.cost_minor != null) materials += l.cost_minor;
    else warnings.push(`«${l.name}»: нет закупочной цены — себестоимость неполная`);
  }
  if (unmapped.length > 0) {
    warnings.push(`Не сведено к номенклатуре: ${unmapped.length} строк карт («по вкусу», ложки без плотности или позиции нет в справочнике) — учтите вручную`);
  }

  // Производственные затраты: труд (ставка задаёт кондитер) + оборудование/энергия (ручной ввод)
  const { labor_minutes, labor_rate_minor_per_hour, equipment_minor, extras } = input.options;
  const laborMinor = labor_minutes != null && labor_minutes > 0 && labor_rate_minor_per_hour != null && labor_rate_minor_per_hour > 0
    ? Math.round((labor_minutes * labor_rate_minor_per_hour) / 60)
    : null;
  if (labor_minutes != null && labor_minutes > 0 && laborMinor == null) {
    warnings.push('Трудозатраты указаны, но ставка часа не задана — производственные затраты неполные');
  }
  const extrasMinor = (extras?.minor ?? 0) + (equipment_minor ?? 0);
  const productionMinor = (laborMinor ?? 0) + (equipment_minor ?? 0);

  const costMinor = missingPrice.length === 0 ? materials + productionMinor + (extras?.minor ?? 0) : null;

  // Коммерческая часть: наценка от себестоимости материалов+производства, скидка, доставка.
  const markupMinor = input.options.markup_pct != null && input.options.markup_pct > 0
    ? Math.round(((materials + productionMinor) * input.options.markup_pct) / 100)
    : 0;
  const suggested = costMinor != null
    ? Math.max(0, costMinor + markupMinor + input.options.delivery_minor - input.options.discount_minor)
    : null;

  const agreed = input.agreedPriceMinor;
  const margin = costMinor != null ? agreed - costMinor : null;

  return {
    lines,
    unmapped,
    missing_price: [...new Set(missingPrice)],
    materials_minor: materials,
    labor_minor: laborMinor,
    equipment_minor: equipment_minor ?? 0,
    extras_minor: extras?.minor ?? 0,
    production_minor: productionMinor,
    cost_minor: costMinor,
    markup_minor: markupMinor,
    discount_minor: input.options.discount_minor,
    delivery_minor: input.options.delivery_minor,
    suggested_price_minor: suggested,
    agreed_price_minor: agreed,
    margin_minor: margin,
    margin_pct: margin != null && agreed > 0 ? Math.round((margin / agreed) * 1000) / 10 : null,
    warnings,
  };
}

// Сравнение плана и факта (ТЗ §9): отклонение по каждому ингредиенту.
export type ActualLine = { ingredient_id: string; qty_base: number; unit: string };
export function computeDeviations(
  planned: Map<string, { qty: number; unit: string }>,
  actual: ActualLine[]
): { ingredient_id: string; planned_base: number; actual_base: number; delta_base: number; ratio: number | null; unit: string }[] {
  const out: { ingredient_id: string; planned_base: number; actual_base: number; delta_base: number; ratio: number | null; unit: string }[] = [];
  const seen = new Set<string>();
  for (const a of actual) {
    seen.add(a.ingredient_id);
    const p = planned.get(a.ingredient_id);
    const plannedQty = p?.qty ?? 0;
    const delta = Math.round((a.qty_base - plannedQty) * 1000) / 1000;
    out.push({
      ingredient_id: a.ingredient_id,
      planned_base: plannedQty,
      actual_base: a.qty_base,
      delta_base: delta,
      ratio: plannedQty > 0 ? Math.round((a.qty_base / plannedQty) * 1000) / 1000 : null,
      unit: a.unit,
    });
  }
  for (const [ingId, p] of planned) {
    if (!seen.has(ingId)) {
      out.push({ ingredient_id: ingId, planned_base: p.qty, actual_base: 0, delta_base: -p.qty, ratio: 0, unit: p.unit });
    }
  }
  return out.sort((a, b) => Math.abs(b.delta_base) - Math.abs(a.delta_base));
}
