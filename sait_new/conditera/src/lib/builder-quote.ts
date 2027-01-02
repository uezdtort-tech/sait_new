// Прямой заказ из конструктора (сквозной процесс): подбор производственной карты
// по конфигурации покупателя, проверка совместимости компонентов, серверный расчёт
// цены по тарифам словаря и сборка неизменяемого снимка производственной спецификации.
//
// Принципы (те же, что в production.ts):
//  - рецепт подбирается ТОЛЬКО по явной связи cake_component_recipes (случайный не подставляется);
//  - совместимость основы/пропитки/покрытия с картой проверяется по фактическому тексту карты
//    (ингредиенты, этапы, описание начинки) — комбинации вне карты требуют согласования;
//  - цена считается сервером из тарифов cake_components (fixed / per_kg × кг); если тариф
//    отсутствует (0) или вес не задан покупателем — прямой расчёт невозможен, заказ
//    направляется на согласование стоимости, фиктивная цена не назначается;
//  - выход партии карт в источнике не указан: для прямого заказа ингредиенты фиксируются
//    в объёме партии карты (factor = 1) с явным предупреждением кондитеру.
import type { OfferTech, RecipeRow } from './production';
import { buildOfferTech, TECH_LIMITS } from './production';

export type ComponentRow = {
  id: string;
  kind: string;
  name: string;
  price_minor: number;
  price_unit: string;
  allergens: string[];
};

// Весовой ориентир «2.5 кг / на 15 человек» → кг (единая логика для заявки и прямого заказа).
export function parseWeightKg(hint?: string | null, guests?: number | null): number {
  if (hint) {
    const m = hint.match(/(\d+[.,]?\d*)/);
    if (m) return Math.min(30, Math.max(0.5, parseFloat(m[1]!.replace(',', '.'))));
  }
  if (guests && guests > 0) return Math.min(30, Math.max(0.5, Math.round(guests * 0.15 * 2) / 2));
  return 2;
}

// Прямой заказ требует явного веса: подсказка «2 кг» или количество гостей.
export function hasExplicitWeight(hint?: string | null, guests?: number | null): boolean {
  if (hint && /\d/.test(hint)) return true;
  return !!(guests && guests > 0);
}

// Ориентировочная стоимость: сумма фиксированных надбавок + надбавки за кг × вес.
export function estimateFromComponents(compMap: Map<string, ComponentRow>, selectedIds: string[], kg: number): number {
  let total = 0;
  for (const id of selectedIds) {
    const r = compMap.get(id);
    if (r) total += r.price_unit === 'per_kg' ? Math.round(r.price_minor * kg) : r.price_minor;
  }
  return Math.max(0, total);
}

// Тарифная полнота: у каждой выбранной позиции должен быть заданный тариф (> 0).
// Цена 0 в словаре означает «тариф не задан админом» — прямой расчёт недопустим.
export function tariffQuote(
  compMap: Map<string, ComponentRow>,
  selectedIds: string[],
  kg: number
): { complete: boolean; priceMinor: number; missing: string[] } {
  const missing: string[] = [];
  let total = 0;
  for (const id of selectedIds) {
    const r = compMap.get(id);
    if (!r) { missing.push('позиция словаря недоступна'); continue; }
    if (!(r.price_minor > 0)) { missing.push(r.name); continue; }
    total += r.price_unit === 'per_kg' ? Math.round(r.price_minor * kg) : r.price_minor;
  }
  return { complete: missing.length === 0, priceMinor: Math.max(0, total), missing };
}

// Текстовая нормализация для проверки совместимости (без изменения смысла данных).
function normalizeText(s: string): string {
  return s.toLowerCase().replace(/ё/g, 'е').replace(/[«»"']/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim();
}

const STOP_WORDS = new Set(['и', 'с', 'на', 'в', 'по', 'для', 'от', 'из']);

// Совместимость компонента с картой: каждое значимое слово названия компонента
// должно встречаться в тексте карты (ингредиенты + этапы) или в описании начинки.
export function componentMentionedInCard(componentName: string, cardText: string): boolean {
  const needleWords = normalizeText(componentName).split(' ').filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
  if (needleWords.length === 0) return false;
  const hay = normalizeText(cardText);
  return needleWords.every((w) => hay.includes(w));
}

export type FillingRecipeCandidate = {
  recipe_id: string;
  title: string;
  output_g: number | null;
  conditer_id: string;
  conditer_name: string | null;
  ingredients: { name: string; amount: string }[];
  steps: { n?: number; text: string; minutes?: number }[];
  allergens: string[];
  filling_description: string | null;
};

// Производственные карты, связанные с начинкой. Только approved + публичные.
// Если executorId задан — карты конкретного исполнителя (для прямого заказа).
export async function resolveFillingRecipes(
  c: import('pg').PoolClient,
  fillingId: string,
  executorId: string | null
): Promise<FillingRecipeCandidate[]> {
  const { rows } = await c.query<FillingRecipeCandidate & { can_offer: boolean }>(
    `select r.id as recipe_id, r.title, r.output_g, r.conditer_id, p.display_name as conditer_name,
            r.ingredients, r.steps, r.allergens, c.description as filling_description,
            exists (
              select 1 from public.user_roles ur
              join public.role_permissions rp on rp.role_id = ur.role_id
              join public.permissions pm on pm.id = rp.permission_id
              where ur.user_id = r.conditer_id and pm.slug = 'builder.offer'
            ) as can_offer
     from public.cake_component_recipes m
     join public.cake_components c on c.id = m.component_id
     join public.recipes r on r.id = m.recipe_id
     left join public.profiles p on p.id = r.conditer_id
     where m.component_id = $1 and r.moderation_state = 'approved' and r.is_public = true
       and ($2::uuid is null or r.conditer_id = $2::uuid)`,
    [fillingId, executorId]
  );
  return rows.filter((r) => r.can_offer);
}

// Технологическая карта для прямого заказа: одна производственная карта, масштаб
// честно фиксируется как партия карты (factor=1), если выход партии не задан кондитером.
export function buildDirectTech(
  recipe: FillingRecipeCandidate,
  targetG: number,
  componentAllergens: string[]
): { tech: OfferTech; errors: string[] } {
  const row: RecipeRow = {
    id: recipe.recipe_id,
    title: recipe.title,
    ingredients: recipe.ingredients ?? [],
    steps: recipe.steps ?? [],
    allergens: recipe.allergens ?? [],
  };
  const outputG = recipe.output_g && recipe.output_g >= TECH_LIMITS.minOutputG ? recipe.output_g : targetG;
  const res = buildOfferTech({
    bindings: [{ recipe_id: recipe.recipe_id, output_g: outputG, target_g: targetG, output_confirmed: !!recipe.output_g }],
    recipes: [row],
    componentAllergens,
    finalWeightG: targetG,
  });
  if (!recipe.output_g) {
    res.tech.warnings.unshift(
      'Выход партии производственной карты не задан автором — ингредиенты указаны в объёме партии карты; кондитер уточнит масштаб при подтверждении заказа'
    );
  }
  return res;
}

export type DirectPlan = {
  recipe: FillingRecipeCandidate;
  priceMinor: number;
  weightKg: number;
  targetG: number;
  tech: OfferTech;
};

// Оценка возможности прямого заказа. reasons — человеческие причины невозможности
// (показываются покупателю как «требуется согласование с кондитером»).
// Параметры без подтверждённых тарифных правил (диаметр, число ярусов > 1) не получают
// выдуманных сумм: они сохраняются в спецификации, но цену нужно согласовать с кондитером.
export function evaluateDirectOrder(input: {
  compMap: Map<string, ComponentRow>;
  selectedIds: string[];
  weightHint?: string | null;
  guests?: number | null;
  baseId?: string | null;
  soakingId?: string | null;
  coatingId?: string | null;
  fillingId?: string | null;
  candidates: FillingRecipeCandidate[];
  isOwnExecutor?: boolean;
  tiers?: number | null;
  diameterCm?: number | null;
}): { ok: boolean; reasons: string[]; plan: DirectPlan | null } {
  const reasons: string[] = [];

  if (input.isOwnExecutor) {
    reasons.push('Нельзя оформить прямой заказ самому себе — выберите исполнителя');
  }
  // Тарифные правила действуют только на позиции словаря (fixed / per_kg × кг).
  // Диаметр и многоярустность в подтверждённой модели тарифов не имеют: прямой расчёт
  // был бы неполным, поэтому конфигурация уходит на согласование (параметр всё равно
  // сохраняется в снимке спецификации заказа).
  if (input.diameterCm != null) {
    reasons.push(`Диаметр изделия (${input.diameterCm} см) не имеет тарифного правила — стоимость требует согласования`);
  }
  if (input.tiers != null && input.tiers > 1) {
    reasons.push(`Число ярусов (${input.tiers}) не имеет тарифного правила — стоимость требует согласования`);
  }
  if (input.candidates.length === 0) {
    reasons.push('Для выбранной начинки у исполнителя нет производственной карты — требуется согласование состава');
  }
  const recipe = input.candidates[0];
  if (recipe) {
    // Совместимость основы/пропитки/покрытия с картой по фактическому составу.
    const cardText = [
      recipe.title,
      (recipe.ingredients ?? []).map((i) => `${i.name} ${i.amount ?? ''}`).join(' '),
      (recipe.steps ?? []).map((s) => s.text).join(' '),
      recipe.filling_description ?? '',
    ].join(' ');
    for (const [label, id] of [['основа', input.baseId], ['пропитка', input.soakingId], ['покрытие', input.coatingId]] as const) {
      if (!id) continue;
      const comp = input.compMap.get(id);
      if (comp && !componentMentionedInCard(comp.name, cardText)) {
        reasons.push(`${label[0]!.toUpperCase()}${label.slice(1)} «${comp.name}» не входит в производственную карту начинки — состав требует согласования`);
      }
    }
  }

  if (!hasExplicitWeight(input.weightHint, input.guests)) {
    reasons.push('Не указан вес изделия (или количество гостей) — точная цена не может быть рассчитана');
  }
  const kg = parseWeightKg(input.weightHint, input.guests);
  const tariff = tariffQuote(input.compMap, input.selectedIds, kg);
  if (!tariff.complete) {
    reasons.push(`Тарифы не заданы для: ${tariff.missing.join(', ')} — стоимость направляется на согласование`);
  } else if (tariff.priceMinor <= 0) {
    reasons.push('Расчётная стоимость равна нулю — требуется согласование с исполнителем');
  }
  const targetG = Math.round(kg * 1000);
  if (targetG > TECH_LIMITS.maxTargetG) {
    reasons.push(`Вес изделия превышает ${TECH_LIMITS.maxTargetG / 1000} кг — прямой заказ недоступен, требуется согласование`);
  }

  if (reasons.length > 0 || !recipe) {
    return { ok: false, reasons, plan: null };
  }
  const techRes = buildDirectTech(recipe, targetG, selectedComponentAllergens(input.compMap, input.selectedIds));
  if (techRes.errors.length > 0) {
    return { ok: false, reasons: [...reasons, ...techRes.errors], plan: null };
  }
  return { ok: true, reasons: [], plan: { recipe, priceMinor: tariff.priceMinor, weightKg: kg, targetG, tech: techRes.tech } };
}

export function selectedComponentAllergens(compMap: Map<string, ComponentRow>, selectedIds: string[]): string[] {
  const out = new Set<string>();
  for (const id of selectedIds) {
    const r = compMap.get(id);
    for (const a of r?.allergens ?? []) out.add(a);
  }
  return [...out].sort();
}

// ---------- неизменяемый снимок производственной спецификации ----------
// (перенесён из маршрута принятия предложения: единая структура снимка для
//  оффер-пути и прямого заказа — проект + коммерческие условия + техкарта + контакты)

export type SpecProject = {
  id: string; product_type: string; occasion: string | null; event_date: string | null; guests: number | null;
  shape_id: string | null; tiers: number; weight_hint: string | null; base_id: string | null;
  filling_id: string | null; soaking_id: string | null; coating_id: string | null; style_id: string | null;
  palette: string | null; inscription: string | null; decorations: unknown; dietary: string | null;
  budget_min_minor: number | null; budget_max_minor: number | null; city: string | null; address: string | null;
  delivery_method: string; delivery_window: string | null; ref_urls: string[] | null; comment: string | null;
  diameter_cm?: number | null;
};

export type SpecCommercial = {
  offer_id: string | null;
  price_minor: number;
  composition: string | null;
  lead_days: number | null;
  delivery_terms: string | null;
  notes: string | null;
  pricing_source?: 'offer' | 'component_tariffs';
};

export type SpecContacts = { contact_name: string; contact_phone: string };

export function buildProductionSpec(
  proj: SpecProject,
  compNames: { id: string; kind: string; name: string }[],
  commercial: SpecCommercial,
  tech: unknown,
  contacts: SpecContacts
) {
  const compById = new Map(compNames.map((c) => [c.id, c]));
  const kindName = (id: string | null) => (id ? compById.get(id)?.name ?? null : null);
  const decors = Array.isArray(proj.decorations) ? proj.decorations : [];
  return {
    version: 1,
    fixed_at: new Date().toISOString(),
    project: {
      project_id: proj.id,
      product_type: proj.product_type,
      occasion: proj.occasion,
      event_date: proj.event_date,
      guests: proj.guests,
      shape: kindName(proj.shape_id),
      tiers: proj.tiers,
      diameter_cm: proj.diameter_cm ?? null,
      weight_hint: proj.weight_hint,
      base: kindName(proj.base_id),
      filling: kindName(proj.filling_id),
      soaking: kindName(proj.soaking_id),
      coating: kindName(proj.coating_id),
      style: kindName(proj.style_id),
      palette: proj.palette,
      inscription: proj.inscription,
      decorations: decors,
      dietary: proj.dietary,
      budget_min_minor: proj.budget_min_minor,
      budget_max_minor: proj.budget_max_minor,
      city: proj.city,
      address: proj.address,
      delivery_method: proj.delivery_method,
      delivery_window: proj.delivery_window,
      ref_urls: proj.ref_urls ?? [],
      buyer_comment: proj.comment,
    },
    commercial: {
      offer_id: commercial.offer_id,
      pricing_source: commercial.pricing_source ?? 'offer',
      price_minor: commercial.price_minor,
      composition: commercial.composition,
      lead_days: commercial.lead_days,
      delivery_terms: commercial.delivery_terms,
      notes: commercial.notes,
    },
    tech: tech ?? null,
    contacts,
  };
}
