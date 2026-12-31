// Себестоимость заказа (ТЗ §5): серверный расчёт из потребности (производственные карты
// × коэффициент пересчёта) и закупочных цен номенклатуры. Арифметика — целые копейки
// (BigInt для деления), JavaScript Number для денег не используется.
// GET — живой расчёт (текущие цены); POST — фиксация снапшота (order_cost_plans).
// Согласованная цена покупателя (production_spec.commercial / orders.total_minor)
// расчётом никогда не перезаписывается — см. margin: agreed − cost.
import { query, queryOne, withTransaction } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { isAdminScoped } from '@/lib/rbac';
import { conditerViewAccess } from '@/lib/org-access';
import { loadOrder, computeOrderRequirements, loadIngredients } from '@/lib/production-orders';
import { computeCost, type CostOptions, type CostExtras } from '@/lib/cost';
import { parseAmountToMinorRub } from '@/lib/money';

async function loadCostOptions(orderId: string): Promise<CostOptions> {
  // Опции берутся из последнего плана (ставки/наценка — решения кондитера, не платформы).
  const last = await queryOne<{ breakdown: { options?: Partial<CostOptions> } | null }>(
    `select breakdown from public.order_cost_plans where order_id = $1 order by rev desc limit 1`,
    [orderId]
  );
  const opts = last?.breakdown?.options ?? {};
  const extras = (opts.extras as CostExtras) ?? { label: 'Прочее', minor: 0 };
  return {
    labor_minutes: opts.labor_minutes ?? null,
    labor_rate_minor_per_hour: opts.labor_rate_minor_per_hour ?? null,
    equipment_minor: opts.equipment_minor ?? 0,
    extras,
    markup_pct: opts.markup_pct ?? null,
    discount_minor: opts.discount_minor ?? 0,
    delivery_minor: opts.delivery_minor ?? 0,
  };
}

async function computeForOrder(order: Awaited<ReturnType<typeof loadOrder>>, optionsOverride?: Partial<CostOptions>) {
  if (!order) return null;
  const reqs = await computeOrderRequirements(order);
  const ids = [...reqs.byIngredient.keys()];
  const scope = order.org_id
    ? { owner_scope: 'org' as const, org_id: order.org_id, owner_user_id: null }
    : { owner_scope: 'user' as const, owner_user_id: order.conditer_id, org_id: null };
  const ingredients = await loadIngredients(ids, scope);
  const options = { ...(await loadCostOptions(order.id)), ...optionsOverride };
  const result = computeCost({
    bindings: reqs.bindings,
    recipeTitles: reqs.recipeTitles,
    maps: (await query(
      `select recipe_id, line_no, raw_name, raw_amount, ingredient_id, qty::float8 as qty, unit, is_mappable
       from public.recipe_ingredient_map
       where recipe_id = any($1::uuid[])`,
      [[...new Set(reqs.bindings.map((b) => b.recipe_id))]]
    )) as never,
    ingredients,
    options,
    agreedPriceMinor: Number(order.total_minor),
  });
  // Карты рецептур для расчёта: запрос выше возвращает все строки вовлечённых рецептур
  return { result, options, plannedMinutes: reqs.plannedMinutes };
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(req, {}, async () => {
    const { id } = await params;
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const order = await loadOrder(id);
    if (!order) return HTTP.notFound('Заказ не найден');
    const access = await conditerViewAccess(order, user.id);
    if (!access && !isAdminScoped(user)) return HTTP.forbidden('Себестоимость доступна стороне исполнителя');
    const computed = await computeForOrder(order);
    if (!computed) return HTTP.notFound('Заказ не найден');
    const lastPlan = await queryOne<{ rev: number; cost_minor: number; created_at: string; agreed_price_minor: number }>(
      `select rev, cost_minor, created_at, agreed_price_minor from public.order_cost_plans
       where order_id = $1 order by rev desc limit 1`,
      [id]
    );
    return ok({
      live: computed.result,
      options: computed.options,
      planned_minutes: computed.plannedMinutes,
      last_plan: lastPlan,
      agreed_price_minor: Number(order.total_minor),
      agreed_price_unchanged: true,
    });
  });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(req, { mutate: true }, async () => {
    const { id } = await params;
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const order = await loadOrder(id);
    if (!order) return HTTP.notFound('Заказ не найден');
    const access = await conditerViewAccess(order, user.id);
    if (!access) return HTTP.forbidden('План себестоимости фиксирует сторона исполнителя');
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return HTTP.badRequest('Некорректное тело запроса');

    // Ручные опции кондитера: ставка часа, оборудование/энергия, прочие материалы,
    // наценка, скидка, доставка. Платформа значений не придумывает.
    const optionsOverride: Partial<CostOptions> = {};
    if (body.labor_minutes != null && String(body.labor_minutes).trim() !== '') {
      const m = Math.trunc(Number(body.labor_minutes));
      if (!Number.isFinite(m) || m < 0 || m > 10000) return HTTP.badRequest('Трудозатраты: минуты от 0 до 10000');
      optionsOverride.labor_minutes = m;
    }
    if (body.labor_rate_rub != null && String(body.labor_rate_rub).trim() !== '') {
      const r = parseAmountToMinorRub(String(body.labor_rate_rub));
      if (r == null) return HTTP.badRequest('Ставка часа: некорректная сумма', 'BAD_AMOUNT');
      optionsOverride.labor_rate_minor_per_hour = r;
    }
    if (body.equipment_rub != null && String(body.equipment_rub).trim() !== '') {
      const r = parseAmountToMinorRub(String(body.equipment_rub));
      if (r == null) return HTTP.badRequest('Оборудование/энергия: некорректная сумма', 'BAD_AMOUNT');
      optionsOverride.equipment_minor = r;
    }
    if (body.markup_pct != null && String(body.markup_pct).trim() !== '') {
      const m = Number(body.markup_pct);
      if (!Number.isFinite(m) || m < 0 || m > 500) return HTTP.badRequest('Наценка: процент от 0 до 500');
      optionsOverride.markup_pct = m;
    }
    if (body.discount_rub != null && String(body.discount_rub).trim() !== '') {
      const r = parseAmountToMinorRub(String(body.discount_rub));
      if (r == null) return HTTP.badRequest('Скидка: некорректная сумма', 'BAD_AMOUNT');
      optionsOverride.discount_minor = r;
    }
    if (body.delivery_rub != null && String(body.delivery_rub).trim() !== '') {
      const r = parseAmountToMinorRub(String(body.delivery_rub));
      if (r == null) return HTTP.badRequest('Доставка: некорректная сумма', 'BAD_AMOUNT');
      optionsOverride.delivery_minor = r;
    }
    let extras: CostExtras | undefined;
    if (body.extras_rub != null && String(body.extras_rub).trim() !== '') {
      const r = parseAmountToMinorRub(String(body.extras_rub));
      if (r == null) return HTTP.badRequest('Доп. материалы: некорректная сумма', 'BAD_AMOUNT');
      const label = typeof body.extras_label === 'string' && body.extras_label.trim() ? body.extras_label.trim().slice(0, 200) : 'Доп. материалы и упаковка';
      extras = { label, minor: r };
      optionsOverride.extras = extras;
    }

    const computed = await computeForOrder(order, optionsOverride);
    if (!computed) return HTTP.notFound('Заказ не найден');
    const { result, options } = computed;
    const saved = await withTransaction(async (c) => {
      const revRow = (await c.query<{ rev: number }>(
        `select coalesce(max(rev), 0) + 1 as rev from public.order_cost_plans where order_id = $1`,
        [id]
      )).rows[0] ?? { rev: 1 };
      const ins = await c.query<{ rev: number }>(
        `insert into public.order_cost_plans(order_id, rev, breakdown, materials_minor, production_minor,
           extras_minor, cost_minor, margin_minor, suggested_price_minor, agreed_price_minor, missing_data, created_by)
         values ($1,$2,$3::jsonb,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12)
         returning rev`,
        [
          id, revRow.rev, JSON.stringify({ ...result, options }), result.materials_minor, result.production_minor,
          result.extras_minor, result.cost_minor ?? 0, result.margin_minor ?? 0, result.suggested_price_minor ?? 0,
          Number(order.total_minor), JSON.stringify(result.missing_price), user.id,
        ]
      );
      await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id, meta) values ($1,'cost.plan_saved','order',$2,$3::jsonb)`,
        [user.id, id, JSON.stringify({ rev: revRow.rev, cost_minor: result.cost_minor, materials: result.materials_minor })]);
      return ins.rows[0]?.rev ?? revRow.rev;
    });
    return ok({
      rev: saved,
      live: result,
      message: result.missing_price.length > 0
        ? `Снапшот сохранён, но расчёт неполный: нет цен для ${result.missing_price.length} позиций`
        : 'Снапшот себестоимости зафиксирован',
    }, { status: 201 });
  });
}
