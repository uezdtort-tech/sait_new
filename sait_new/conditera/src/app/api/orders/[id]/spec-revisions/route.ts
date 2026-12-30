// Изменения после согласования (ТЗ §4.7): правки оформляются ОТДЕЛЬНЫМ СОГЛАСОВАНИЕМ,
// исходный снимок orders.production_spec не перезаписывается.
// Предложение изменения: покупатель или сторона исполнителя; решение — противоположная сторона.
// kind='composition' — состав/вес/рецептуры: от исполнителя сервер пересчитывает технологию
// по производственным картам (validate доступа); от покупателя — текстовое пожелание.
// kind='price' — коммерческая цена (сервер валидирует целые копейки и статус до оплаты).
import { query, queryOne, withTransaction } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { logAudit } from '@/lib/rbac';
import { conditerAccess } from '@/lib/org-access';
import { buildOfferTech, TECH_LIMITS, type RecipeRow, type OfferTech } from '@/lib/production';

const COMPOSITION_STATUSES = ['new', 'confirmed', 'in_progress'];
const PRICE_STATUSES = ['new', 'confirmed', 'negotiating'];

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(req, { mutate: true }, async () => {
    const { id } = await params;
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const body = (await req.json().catch(() => null)) as {
      kind?: 'composition' | 'price';
      reason?: string;
      note?: string;
      price_rub?: string | number;
      price_minor?: number;
      final_weight_g?: number;
      recipes?: { recipe_id?: string; output_g?: number; target_g?: number }[];
    } | null;
    if (body?.kind !== 'composition' && body?.kind !== 'price') return HTTP.badRequest('kind: composition | price');
    if (!body.reason?.trim()) return HTTP.badRequest('Опишите причину изменения');

    const order = await queryOne<{ id: string; client_id: string; conditer_id: string; org_id: string | null; status: string; order_number: string; total_minor: number; production_spec: unknown; payment_reported_at: string | null }>(
      `select id, client_id, conditer_id, org_id, status, order_number, total_minor, production_spec, payment_reported_at
       from public.orders where id = $1`,
      [id]
    );
    if (!order) return HTTP.notFound('Заказ не найден');
    const isClient = order.client_id === user.id;
    const sellerRole = isClient ? null : await conditerAccess(order, user.id);
    if (!isClient && !sellerRole) return HTTP.forbidden('Нет доступа к заказу');
    const hasSpec = Boolean(order.production_spec && typeof order.production_spec === 'object' && Object.keys(order.production_spec as object).length > 0);
    if (!hasSpec) return HTTP.conflict('Изменения состава оформляются только для заказов с производственной спецификацией (конструктор)', 'NO_SPEC');

    const myRole = isClient ? 'client' : 'conditer';

    if (body.kind === 'price') {
      if (!PRICE_STATUSES.includes(order.status)) {
        return HTTP.conflict('Изменение цены доступно только до заявления об оплате', 'PRICE_LOCKED');
      }
      let priceMinor: number | null = null;
      if (body.price_rub != null && String(body.price_rub).trim() !== '') {
        const parsed = String(body.price_rub).replace(/\s/g, '').replace(',', '.');
        const v = Number.parseFloat(parsed);
        if (!Number.isFinite(v) || v <= 0 || v > 10_000_000) return HTTP.badRequest('Цена: некорректная сумма');
        priceMinor = Math.round(v * 100);
      } else if (body.price_minor != null) {
        priceMinor = Math.trunc(Number(body.price_minor));
      }
      if (!priceMinor || priceMinor <= 0) return HTTP.badRequest('Укажите новую цену');
      if (priceMinor === Number(order.total_minor)) return HTTP.badRequest('Новая цена совпадает с текущей');
      const changes = { price_minor: priceMinor, note: body.note?.trim().slice(0, 500) || null };
      return saveRevision(order.id, user.id, myRole, 'price', body.reason.trim().slice(0, 1000), changes, null, order.order_number);
    }

    // composition: исполнителю — пересчёт технологии на сервере; покупателю — текстовое пожелание
    if (!COMPOSITION_STATUSES.includes(order.status)) {
      return HTTP.conflict('Изменение состава недоступно в текущем статусе заказа', 'COMPOSITION_LOCKED');
    }
    let fullTech: OfferTech | null = null;
    let finalWeightG: number | null = null;
    if (myRole === 'conditer' && Array.isArray(body.recipes) && body.recipes.length > 0) {
      if (body.recipes.length > TECH_LIMITS.maxRecipes) {
        return HTTP.badRequest(`Не более ${TECH_LIMITS.maxRecipes} рецептур`, 'TOO_MANY_RECIPES');
      }
      const bindings: { recipe_id: string; output_g: number; target_g: number }[] = [];
      for (const b of body.recipes) {
        const item = (b ?? {}) as { recipe_id?: string; output_g?: number; target_g?: number };
        if (typeof item.recipe_id !== 'string' || !item.recipe_id) return HTTP.badRequest('Каждая привязка требует recipe_id');
        const output = Number(item.output_g);
        const target = Number(item.target_g);
        if (!Number.isFinite(output) || output < TECH_LIMITS.minOutputG || output > TECH_LIMITS.maxOutputG) {
          return HTTP.badRequest('Выход партии: от 50 до 20000 г');
        }
        if (!Number.isFinite(target) || target < TECH_LIMITS.minTargetG || target > TECH_LIMITS.maxTargetG) {
          return HTTP.badRequest('Масса заготовки: от 10 до 20000 г');
        }
        if (bindings.some((x) => x.recipe_id === item.recipe_id)) return HTTP.badRequest('Дублирующая привязка рецептуры');
        bindings.push({ recipe_id: item.recipe_id, output_g: Math.round(output), target_g: Math.round(target) });
      }
      if (body.final_weight_g != null && String(body.final_weight_g).trim() !== '') {
        const w = Number(body.final_weight_g);
        if (!Number.isFinite(w) || w < 100 || w > 50000) return HTTP.badRequest('Вес изделия: от 100 до 50000 г');
        finalWeightG = Math.round(w);
      }
      const recipeRows = await query<RecipeRow>(
        `select r.id, r.title, r.ingredients, r.steps, r.allergens
         from public.recipes r
         where r.id = any($1::uuid[])
           and r.moderation_state = 'approved'
           and ( r.is_public = true
              or r.conditer_id = $2
              or exists (select 1 from public.recipe_purchases rp where rp.recipe_id = r.id and rp.buyer_id = $2) )`,
        [bindings.map((b) => b.recipe_id), user.id]
      );
      const found = new Set(recipeRows.map((r) => r.id));
      if (bindings.some((b) => !found.has(b.recipe_id))) {
        return HTTP.forbidden('Закрытые или несуществующие рецептуры нельзя привязывать', 'RECIPE_ACCESS_DENIED');
      }
      // Аллергены компонентов проекта — из исходного снимка спецификации
      const specObj = order.production_spec as { project?: { base?: string; filling?: string; soaking?: string; coating?: string; decorations?: { name?: string }[] }; tech?: { allergens?: string[] } };
      const priorAllergens = Array.isArray(specObj?.tech?.allergens) ? specObj.tech!.allergens! : [];
      const built = buildOfferTech({ bindings, recipes: recipeRows, componentAllergens: priorAllergens, finalWeightG });
      if (built.errors.length > 0) return HTTP.badRequest(built.errors.join('; '), 'TECH_CALC_FAILED');
      fullTech = built.tech;
    }
    const changes = {
      note: body.note?.trim().slice(0, 1000) || null,
      final_weight_g: finalWeightG,
      recipes: fullTech ? fullTech.recipes : (Array.isArray(body.recipes) && body.recipes.length === 0 ? [] : undefined),
    };
    return saveRevision(order.id, user.id, myRole, 'composition', body.reason.trim().slice(0, 1000), changes, fullTech, order.order_number);
  });
}

// Вставка изменения с монотонным rev (сериализация — транзакция под блокировкой заказа)
async function saveRevision(
  orderId: string,
  userId: string,
  role: 'client' | 'conditer',
  kind: 'composition' | 'price',
  reason: string,
  changes: unknown,
  fullTech: OfferTech | null,
  orderNumber: string
) {
  return withTransaction(async (c) => {
    await c.query(`select id from public.orders where id = $1 for update`, [orderId]);
    const maxRev = (await c.query<{ max: number | null }>(
      `select max(rev) as max from public.order_spec_revisions where order_id = $1`, [orderId]
    )).rows[0]?.max ?? 0;
    const rev = Number(maxRev) + 1;
    const res = await c.query<{ id: string }>(
      `insert into public.order_spec_revisions(order_id, rev, proposed_by, proposed_by_role, kind, reason, changes, full_tech)
       values ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb) returning id`,
      [orderId, rev, userId, role, kind, reason, JSON.stringify(changes), fullTech ? JSON.stringify(fullTech) : null]
    );
    const revisionId = res.rows[0]?.id;
    if (!revisionId) throw new Error('REVISION_INSERT_NO_RESULT');
    await logAudit(userId, 'order.spec_revision_propose', 'order', orderId,
      { revision_id: revisionId, rev, kind, order_number: orderNumber });
    await c.query(`insert into public.outbox_events(event_type, payload) values ('order.spec_revision.proposed', $1::jsonb)`,
      [JSON.stringify({ order_id: orderId, revision_id: revisionId, rev, kind, proposed_by_role: role })]);
    return ok({
      revision_id: revisionId,
      rev,
      message: `Изменение №${rev} предложено: решение принимает противоположная сторона. Исходные условия заказа не перезаписываются.`,
    }, { status: 201 });
  });
}
