// Технологический расчёт производственной спецификации (сквозной процесс ТЗ:
// конструктор → рецептуры → предложение → заказ → рабочее место кондитера).
//
// Принцип честности расчёта: пропорции берутся ТОЛЬКО из подтверждённых производственных
// карт (public.recipes.ingredients / steps). Выход партии карты в источнике не указан,
// поэтому фактор пересчёта задаёт кондитер: выход партии (output_g) → целевая масса этой
// заготовки в изделии (target_g). Платформа не придумывает ни выход, ни пропорции, ни
// технологические режимы; если данных недостаточно — в spec.warnings появляется
// предупреждение, которое видно кондитеру до отправки предложения и в спецификации заказа.

export type RecipeIngredient = { name: string; amount: string };
export type RecipeStep = { n?: number; text: string; minutes?: number };

export type SpecRecipeBinding = {
  recipe_id: string;
  title: string;
  output_g: number;   // выход партии по производственной карте (знает кондитер)
  target_g: number;   // сколько этой массы нужно в изделии
  factor: number;     // target_g / output_g
  // Выход подтверждён автором карты (true) либо партия зафиксирована честно как
  // «базовая инструкция» без подтверждённого выхода (false) — UI показывает это явно.
  output_confirmed?: boolean;
};

export type SpecIngredientLine = {
  name: string;
  amount: string;       // итоговое количество в человекочитаемом виде
  qty: number | null;   // числовое значение (null — не удалось распознать)
  unit: string | null;  // базовая единица после нормализации (г / мл / шт / ч.л. / ст.л.)
  raw: string;          // исходное количество из карты
  by_recipe: { recipe_id: string; title: string; amount: string }[];
};

export type SpecStage = {
  n: number;
  text: string;
  minutes: number | null;
  recipe_title: string;
};

export type OfferTech = {
  recipes: SpecRecipeBinding[];
  ingredients: SpecIngredientLine[];
  stages: SpecStage[];
  allergens: string[];
  warnings: string[];
  total_target_g: number;
};

// ---------- разбор количества («150 г», «15–20 г», «3 шт. (60 г)», «по вкусу») ----------

type ParsedAmount = {
  qty: number | null;       // в базовой единице
  unit: string | null;      // базовая единица (г / мл / шт / ч.л. / ст.л.)
  display: string;          // исходная строка количества без пометки в скобках
};

const UNIT_MAP: { re: RegExp; unit: string; group: 'mass' | 'volume' | 'count' | 'spoon'; k: number }[] = [
  { re: /^(г|гр|г\.?|грамм|граммов?)$/i, unit: 'г', group: 'mass', k: 1 },
  { re: /^(кг|килограмм|кг\.?)$/i, unit: 'г', group: 'mass', k: 1000 },
  { re: /^(мл|миллилитр|мл\.?)$/i, unit: 'мл', group: 'volume', k: 1 },
  { re: /^(л|литр|л\.?)$/i, unit: 'мл', group: 'volume', k: 1000 },
  { re: /^(шт|шт\.?|штук| piece|pieces)$/i, unit: 'шт', group: 'count', k: 1 },
  { re: /^(ч\.?\s?л|чайн\.?\s?л|чайная ложка|чайные ложки)$/i, unit: 'ч.л.', group: 'spoon', k: 1 },
  { re: /^(ст\.?\s?л|стол\.?\s?л|столовая ложка|столовые ложки)$/i, unit: 'ст.л.', group: 'spoon', k: 1 },
];

function parseNum(s: string): number | null {
  const v = parseFloat(s.replace(',', '.').trim());
  return Number.isFinite(v) && v > 0 ? v : null;
}

export function parseIngredientAmount(raw: string): ParsedAmount {
  const cleaned = raw.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  const m = cleaned.match(/^([\d.,\s–\-/]+)\s*([а-яa-z.]+)\.?$/i);
  if (!m?.[1] || !m?.[2]) return { qty: null, unit: null, display: cleaned || raw.trim() };
  const numPart = m[1].trim();
  const unitPart = m[2].trim();
  // диапазон «15–20» берём по середине — решение фиксируется в отображении (остаётся исходный текст)
  const range = numPart.match(/^(\d+[.,]?\d*)\s*[–\-]\s*(\d+[.,]?\d*)$/);
  let qty: number | null;
  if (range?.[1] && range?.[2]) {
    const a = parseNum(range[1]);
    const b = parseNum(range[2]);
    qty = a != null && b != null ? Math.round(((a + b) / 2) * 10) / 10 : null;
  } else {
    qty = parseNum(numPart);
  }
  const rule = UNIT_MAP.find((r) => r.re.test(unitPart));
  if (qty == null || !rule) return { qty: null, unit: null, display: cleaned || raw.trim() };
  return { qty: Math.round(qty * rule.k * 100) / 100, unit: rule.unit, display: cleaned || raw.trim() };
}

function formatQty(qty: number, unit: string): string {
  const rounded = unit === 'г' || unit === 'мл' ? Math.round(qty) : Math.round(qty * 10) / 10;
  return `${rounded.toLocaleString('ru-RU')} ${unit}`;
}

// ---------- сборка технологической карты предложения ----------

export type RecipeRow = {
  id: string;
  title: string;
  ingredients: RecipeIngredient[];
  steps: RecipeStep[];
  allergens: string[];
};

export type BuildTechInput = {
  bindings: { recipe_id: string; output_g: number; target_g: number; output_confirmed?: boolean }[];
  recipes: RecipeRow[];               // строки из БД, уже отфильтрованные по доступу
  componentAllergens?: string[];      // аллергены выбранных компонентов конструктора
  finalWeightG?: number | null;
};

export const TECH_LIMITS = {
  maxRecipes: 6,
  minOutputG: 50,
  maxOutputG: 20000,
  minTargetG: 10,
  maxTargetG: 20000,
};

export function buildOfferTech(input: BuildTechInput): { tech: OfferTech; errors: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const recipes: SpecRecipeBinding[] = [];
  const byNameUnit = new Map<string, SpecIngredientLine>();
  const stages: SpecStage[] = [];
  const allergens = new Set<string>(input.componentAllergens ?? []);
  let totalTargetG = 0;

  if (input.bindings.length === 0) {
    errors.push('Выберите хотя бы одну рецептуру для расчёта ингредиентов');
  }
  if (input.bindings.length > TECH_LIMITS.maxRecipes) {
    errors.push(`Не более ${TECH_LIMITS.maxRecipes} рецептур в одном предложении`);
  }

  const recipeById = new Map(input.recipes.map((r) => [r.id, r]));
  let stageN = 0;

  for (const b of input.bindings) {
    const r = recipeById.get(b.recipe_id);
    if (!r) continue; // недоступная/несуществующая рецептура — фиксируется в errors вызывающим кодом
    if (b.output_g < TECH_LIMITS.minOutputG || b.output_g > TECH_LIMITS.maxOutputG) {
      errors.push(`«${r.title}»: выход партии должен быть от ${TECH_LIMITS.minOutputG} до ${TECH_LIMITS.maxOutputG} г`);
      continue;
    }
    if (b.target_g < TECH_LIMITS.minTargetG || b.target_g > TECH_LIMITS.maxTargetG) {
      errors.push(`«${r.title}»: масса заготовки должна быть от ${TECH_LIMITS.minTargetG} до ${TECH_LIMITS.maxTargetG} г`);
      continue;
    }
    const factor = Math.round((b.target_g / b.output_g) * 1000) / 1000;
    if (factor < 0.05 || factor > 20) {
      errors.push(`«${r.title}»: пересчёт в ${b.target_g} г из партии ${b.output_g} г выходит за разумные пределы — проверьте выход партии`);
      continue;
    }
    recipes.push({ recipe_id: r.id, title: r.title, output_g: b.output_g, target_g: b.target_g, factor, output_confirmed: b.output_confirmed ?? true });
    totalTargetG += b.target_g;
    for (const a of r.allergens ?? []) allergens.add(a);

    for (const ing of r.ingredients ?? []) {
      const name = String(ing.name ?? '').trim();
      const raw = String(ing.amount ?? '').trim();
      if (!name) continue;
      const parsed = parseIngredientAmount(raw);
      const key = `${name.toLowerCase()}|${parsed.unit ?? '—'}`;
      const scaled = parsed.qty != null ? Math.round(parsed.qty * factor * 100) / 100 : null;
      const amount = parsed.qty != null && parsed.unit ? formatQty(scaled!, parsed.unit) : raw;
      const prev = byNameUnit.get(key);
      if (prev && prev.qty != null && scaled != null) {
        prev.qty = Math.round((prev.qty + scaled) * 100) / 100;
        prev.amount = formatQty(prev.qty, parsed.unit!);
        prev.by_recipe.push({ recipe_id: r.id, title: r.title, amount: parsed.display });
      } else if (prev) {
        prev.by_recipe.push({ recipe_id: r.id, title: r.title, amount: parsed.display });
        if (prev.qty == null && !prev.raw) prev.raw = raw;
      } else {
        byNameUnit.set(key, {
          name,
          amount: parsed.qty != null && parsed.unit ? amount : raw,
          qty: scaled,
          unit: parsed.unit,
          raw: parsed.qty == null ? raw : '',
          by_recipe: [{ recipe_id: r.id, title: r.title, amount: parsed.display }],
        });
        if (parsed.qty == null) warnings.push(`«${name}»: количество «${raw}» не имеет числового значения — уточните вручную`);
      }
    }

    for (const s of r.steps ?? []) {
      const text = String(s?.text ?? '').trim();
      if (!text) continue;
      stageN += 1;
      stages.push({
        n: stageN,
        text,
        minutes: Number.isFinite(s?.minutes) && (s!.minutes as number) > 0 ? Math.round((s!.minutes as number) * factor) : null,
        recipe_title: r.title,
      });
    }
  }

  // Несуществующие/недоступные рецептуры — явная ошибка вызывающему коду
  for (const b of input.bindings) {
    if (!recipeById.has(b.recipe_id)) errors.push(`Рецептура ${b.recipe_id} недоступна`);
  }

  // Сверка массы: сумма заготовок vs заявленный вес изделия
  if (input.finalWeightG != null && input.finalWeightG > 0) {
    const diff = input.finalWeightG - totalTargetG;
    if (Math.abs(diff) / input.finalWeightG > 0.05) {
      warnings.push(
        `Масса заготовок по рецептурам (${totalTargetG} г) отличается от заявленного веса изделия (${input.finalWeightG} г) более чем на 5% — проверьте состав`
      );
    }
  } else {
    warnings.push('Вес готового изделия не указан — сверка массы заготовок не выполнялась');
  }

  const ingredients = [...byNameUnit.values()].sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  return {
    tech: { recipes, ingredients, stages, allergens: [...allergens].sort(), warnings, total_target_g: totalTargetG },
    errors,
  };
}
