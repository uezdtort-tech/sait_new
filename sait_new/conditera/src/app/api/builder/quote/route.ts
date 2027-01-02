// Котировка прямого заказа из конструктора (без записи в БД): серверная проверка
// конфигурации, подбор производственной карты начинки, проверка совместимости
// компонентов с картой и серверный расчёт цены по тарифам словаря.
// Покупателю возвращаются только публичные сведения (название карты, исполнители,
// цена/ориентир и причины согласования) — внутренние технологические данные
// (ингредиенты, этапы, техкарта) остаются контуром исполнителя.
import { withTransaction } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import {
  estimateFromComponents, parseWeightKg, hasExplicitWeight, tariffQuote,
  evaluateDirectOrder, resolveFillingRecipes, type ComponentRow,
} from '@/lib/builder-quote';

type QuoteInput = {
  guests?: number | null;
  weight_hint?: string | null;
  base_id?: string | null;
  filling_id?: string | null;
  soaking_id?: string | null;
  coating_id?: string | null;
  shape_id?: string | null;
  style_id?: string | null;
  tiers?: number | null;
  diameter_cm?: number | null;
  decorations?: { component_id?: string }[];
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: Request) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    if (!user.permissions.includes('orders.create')) return HTTP.forbidden('Котировка доступна заказчикам');

    const body = (await req.json().catch(() => null)) as QuoteInput | null;
    if (!body) return HTTP.badRequest('Ожидается конфигурация конструктора');

    const fieldPairs: [string | null | undefined, string][] = [
      [body.shape_id, 'shape'], [body.base_id, 'base'], [body.filling_id, 'filling'],
      [body.soaking_id, 'soaking'], [body.coating_id, 'coating'], [body.style_id, 'style'],
    ];
    const fieldIds = fieldPairs.map(([id]) => id).filter((x): x is string => !!x);
    const decorIds = (body.decorations ?? []).map((d) => d.component_id).filter((x): x is string => !!x);
    if (decorIds.length !== (body.decorations?.length ?? 0)) {
      return HTTP.badRequest('Каждый декоративный элемент требует позицию словаря');
    }
    if (body.guests != null && (!Number.isFinite(body.guests) || body.guests < 1 || body.guests > 500)) {
      return HTTP.badRequest('Количество гостей: от 1 до 500');
    }
    // Тот же контракт, что и при заказе: некорректные значения не оцениваются
    let diameterCm: number | null = null;
    if (body.diameter_cm != null) {
      diameterCm = Math.trunc(Number(body.diameter_cm));
      if (!Number.isFinite(diameterCm) || diameterCm < 4 || diameterCm > 200) {
        return HTTP.badRequest('Диаметр: ожидается значение от 4 до 200 см', 'BAD_DIAMETER');
      }
    }
    let tiers: number | null = null;
    if (body.tiers != null) {
      tiers = Math.trunc(Number(body.tiers));
      if (!Number.isFinite(tiers) || tiers < 1 || tiers > 5) {
        return HTTP.badRequest('Число ярусов: от 1 до 5', 'BAD_TIERS');
      }
    }

    const kg = parseWeightKg(body.weight_hint, body.guests ?? null);
    const result = await withTransaction(async (c): Promise<
      { error: true; code: string } | { error: false; quote: Record<string, unknown> }
    > => {
      const { rows } = await c.query<ComponentRow>(
        `select id, kind, name, price_minor, price_unit, allergens from public.cake_components
         where id = any($1::uuid[]) and is_active = true`,
        [[...new Set([...fieldIds, ...decorIds])]]
      );
      const compMap = new Map(rows.map((r) => [r.id, r]));
      for (const [id, kind] of fieldPairs) {
        if (!id) continue;
        const row = compMap.get(id);
        if (!row || row.kind !== kind) return { error: true, code: 'COMPONENT_UNAVAILABLE' };
      }
      for (const did of decorIds) {
        const row = compMap.get(did);
        if (!row || row.kind !== 'decor') return { error: true, code: 'COMPONENT_UNAVAILABLE' };
      }

      const selectedIds = [...fieldIds, ...decorIds];
      const estimate = estimateFromComponents(compMap, selectedIds, kg);
      const tariff = tariffQuote(compMap, selectedIds, kg);

      // Кандидаты-исполнители: производственные карты выбранной начинки (approved + публичные)
      const fillingId = body.filling_id ?? '';
      const candidates = fillingId && UUID_RE.test(fillingId) ? await resolveFillingRecipes(c, fillingId, null) : [];

      const evaluation = evaluateDirectOrder({
        compMap, selectedIds,
        weightHint: body.weight_hint ?? null, guests: body.guests ?? null,
        baseId: body.base_id ?? null, soakingId: body.soaking_id ?? null, coatingId: body.coating_id ?? null,
        fillingId: fillingId || null,
        candidates,
        isOwnExecutor: false,
        tiers,
        diameterCm,
      });

      const executors = new Map<string, { conditer_id: string; name: string | null; recipe_title: string }>();
      const shortTitle = (t: string) => t.replace(' — производственная карта', '').replace(/[«»]/g, '');
      for (const plan of candidates) {
        if (!executors.has(plan.conditer_id)) {
          executors.set(plan.conditer_id, {
            conditer_id: plan.conditer_id,
            name: plan.conditer_name,
            recipe_title: shortTitle(plan.title),
          });
        }
      }

      const directPossible = evaluation.ok && evaluation.plan != null && executors.size > 0;
      // §6: при параметрах без тарифного правила (диаметр/ярусы) тарифная сумма не выдаётся
      // даже как «полная» — параметр влияет на реальную стоимость, цену согласует кондитер.
      const unpricedParams = diameterCm != null || (tiers != null && tiers > 1);
      return {
        error: false,
        quote: {
          mode: directPossible ? 'direct' : 'offer',
          estimate_minor: estimate,
          price_minor: directPossible && evaluation.plan
            ? evaluation.plan.priceMinor
            : !unpricedParams && tariff.complete && hasExplicitWeight(body.weight_hint, body.guests ?? null) ? tariff.priceMinor : null,
          weight_kg: hasExplicitWeight(body.weight_hint, body.guests ?? null) ? kg : null,
          recipe_title: shortTitle((evaluation.plan?.recipe ?? candidates[0])?.title ?? '') || null,
          executors: [...executors.values()],
          reasons: evaluation.ok ? [] : evaluation.reasons,
          warnings: evaluation.plan ? evaluation.plan.tech.warnings : [],
          allergens: evaluation.plan ? evaluation.plan.tech.allergens : [],
        },
      };
    });

    if (result.error) return HTTP.badRequest('Позиция словаря недоступна или скрыта', result.code);
    return ok(result.quote);
  });
}
