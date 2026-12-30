// Предложение исполнителя на проект (ТЗ §3.6): цена, состав, срок, доставка, условия.
// Существенное содержание предложения неизменяемо (триггер cake_offers_immutable) — правки только новой версией.
// Производственная привязка (сквозной процесс ТЗ): предложение может нести рецептуры из
// библиотеки (производственные карты) с параметрами пересчёта — сервер сам считает
// ингредиенты, этапы и аллергены (cake_offer_specs); клиентские цифры расчётом не являются.
// Лимит адресатов на заявку — до 5 (ТЗ §3.6, настраивается владельцем платформы через CAKE_OFFER_LIMIT).
import { NextResponse } from 'next/server';
import { withTransaction, queryOne, query } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok, rateLimit, clientIp } from '@/lib/http';
import { logAudit } from '@/lib/rbac';
import { parseAmountToMinorRub } from '@/lib/money';
import { buildOfferTech, TECH_LIMITS, type RecipeRow, type OfferTech } from '@/lib/production';

type OfferBinding = { recipe_id?: string; output_g?: number; target_g?: number };
type OfferBody = {
  project_id?: string;
  price_rub?: string | number;
  price_minor?: number;
  composition?: string;
  lead_days?: number;
  delivery_terms?: string;
  notes?: string;
  recipes?: OfferBinding[];
  final_weight_g?: number;
};

// Привязки рецептур: валидация формата и границ (технический расчёт выполняет buildOfferTech)
function parseBindings(raw: unknown): { bindings: { recipe_id: string; output_g: number; target_g: number }[] } | { error: string } {
  if (raw == null) return { bindings: [] };
  if (!Array.isArray(raw)) return { error: 'recipes: ожидается массив привязок рецептур' };
  if (raw.length > TECH_LIMITS.maxRecipes) return { error: `Не более ${TECH_LIMITS.maxRecipes} рецептур в одном предложении` };
  const bindings: { recipe_id: string; output_g: number; target_g: number }[] = [];
  for (const b of raw) {
    const item = (b ?? {}) as OfferBinding;
    if (typeof item.recipe_id !== 'string' || !item.recipe_id) return { error: 'Каждая привязка требует recipe_id' };
    const output = Number(item.output_g);
    const target = Number(item.target_g);
    if (!Number.isFinite(output) || output < TECH_LIMITS.minOutputG || output > TECH_LIMITS.maxOutputG) {
      return { error: `Выход партии рецептуры: от ${TECH_LIMITS.minOutputG} до ${TECH_LIMITS.maxOutputG} г` };
    }
    if (!Number.isFinite(target) || target < TECH_LIMITS.minTargetG || target > TECH_LIMITS.maxTargetG) {
      return { error: `Масса заготовки рецептуры: от ${TECH_LIMITS.minTargetG} до ${TECH_LIMITS.maxTargetG} г` };
    }
    if (bindings.some((x) => x.recipe_id === item.recipe_id)) return { error: 'Одна рецептура не может быть привязана дважды' };
    bindings.push({ recipe_id: item.recipe_id, output_g: Math.round(output), target_g: Math.round(target) });
  }
  return { bindings };
}

// Технологическая карта предложения: серверный расчёт по производственным картам.
// Возвращает либо рассчитанную карту, либо готовый HTTP-ответ с ошибкой/конфликтом доступа.
async function computeOfferTech(
  conditerId: string,
  bindings: { recipe_id: string; output_g: number; target_g: number }[],
  finalWeightG: number | null,
  componentAllergens: string[]
): Promise<{ tech: OfferTech } | { res: NextResponse }> {
  if (bindings.length === 0) {
    return { tech: { recipes: [], ingredients: [], stages: [], allergens: componentAllergens, warnings: [], total_target_g: 0 } };
  }
  const ids = bindings.map((b) => b.recipe_id);
  const recipeRows = await query<RecipeRow>(
    `select r.id, r.title, r.ingredients, r.steps, r.allergens
     from public.recipes r
     where r.id = any($1::uuid[])
       and r.moderation_state = 'approved'
       and ( r.is_public = true
          or r.conditer_id = $2
          or exists (select 1 from public.recipe_purchases rp where rp.recipe_id = r.id and rp.buyer_id = $2) )`,
    [ids, conditerId]
  );
  const found = new Set(recipeRows.map((r) => r.id));
  const missing = ids.filter((id) => !found.has(id));
  if (missing.length > 0) {
    return { res: HTTP.forbidden('Закрытые или несуществующие рецептуры нельзя привязывать к предложению', 'RECIPE_ACCESS_DENIED') };
  }
  const built = buildOfferTech({ bindings, recipes: recipeRows, componentAllergens, finalWeightG });
  if (built.errors.length > 0) {
    return { res: HTTP.badRequest(built.errors.join('; '), 'TECH_CALC_FAILED', { errors: built.errors }) };
  }
  return { tech: built.tech };
}

export async function POST(req: Request) {
  return apiHandler(
    req,
    { mutate: true, rate: { key: `builder-offer:${clientIp(req)}`, limit: 20, windowMs: 60_000 } },
    async () => {
      const user = await currentUser();
      if (!user) return HTTP.unauthorized();
      if (!user.permissions.includes('builder.offer')) return HTTP.forbidden('Отправлять предложения могут исполнители');

      const body = (await req.json().catch(() => null)) as OfferBody | null;
      if (!body?.project_id) return HTTP.badRequest('Не указан проект');
      // Цена приходит строкой в рублях и парсится сервером целочисленно (Этап D)
      let priceMinor: number | null = null;
      if (body.price_rub != null && String(body.price_rub).trim() !== '') {
        priceMinor = parseAmountToMinorRub(body.price_rub);
        if (priceMinor == null) return HTTP.badRequest('Цена предложения: некорректная сумма', 'BAD_AMOUNT');
      } else if (body.price_minor != null) {
        priceMinor = Math.trunc(Number(body.price_minor));
      }
      if (!priceMinor || priceMinor <= 0) return HTTP.badRequest('Укажите цену предложения');
      if (!body.composition?.trim()) return HTTP.badRequest('Опишите состав и объём (ТЗ §3.6: каждый исполнитель отвечает собственным предложением)');

      // Привязка рецептур и вес изделия: валидация до обращения к БД
      const parsedBindings = parseBindings(body.recipes);
      if ('error' in parsedBindings) return HTTP.badRequest(parsedBindings.error, 'BAD_RECIPES');
      let finalWeightG: number | null = null;
      if (body.final_weight_g != null && String(body.final_weight_g).trim() !== '') {
        const w = Number(body.final_weight_g);
        if (!Number.isFinite(w) || w < 100 || w > 50000) return HTTP.badRequest('Вес изделия: от 100 до 50000 г', 'BAD_WEIGHT');
        finalWeightG = Math.round(w);
      }

      const project = await queryOne<{ id: string; user_id: string; status: string }>(
        `select id, user_id, status from public.cake_projects where id = $1`, [body.project_id]
      );
      if (!project) return HTTP.notFound('Проект не найден');
      if (project.user_id === user.id) return HTTP.badRequest('Нельзя отвечать предложением на собственный проект', 'SELF_OFFER');
      if (project.status !== 'submitted' && project.status !== 'offer_received') {
        return HTTP.conflict('Проект закрыт для предложений', 'PROJECT_CLOSED');
      }
      const offerLimit = Number(process.env.CAKE_OFFER_LIMIT || 5);
      const cntRows = await withTransaction(async (c) =>
        c.query<{ n: number }>(`select count(*)::int as n from public.cake_offers where project_id = $1`, [project.id])
      );
      if ((cntRows.rows[0]?.n ?? 0) >= offerLimit) {
        return HTTP.conflict(`Достигнут лимит предложений на заявку (${offerLimit})`, 'OFFER_LIMIT');
      }

      // Аллергены выбранных в конструкторе компонентов (форма/стиль технологического значения не несут)
      const projRow = await queryOne<{ base_id: string | null; filling_id: string | null; soaking_id: string | null; coating_id: string | null; decorations: { component_id?: string }[] | null }>(
        `select base_id, filling_id, soaking_id, coating_id, decorations from public.cake_projects where id = $1`,
        [project.id]
      );
      const componentIds = [projRow?.base_id, projRow?.filling_id, projRow?.soaking_id, projRow?.coating_id,
        ...(projRow?.decorations ?? []).map((d) => d.component_id)].filter((x): x is string => !!x);
      let componentAllergens: string[] = [];
      if (componentIds.length > 0) {
        const allergenRows = await query<{ allergens: string[] }>(
          `select allergens from public.cake_components where id = any($1::uuid[])`, [componentIds]
        );
        componentAllergens = [...new Set(allergenRows.flatMap((r) => r.allergens ?? []))];
      }

      // Серверный расчёт технологической карты (пропорции только из производственных карт)
      const techResult = await computeOfferTech(user.id, parsedBindings.bindings, finalWeightG, componentAllergens);
      if ('res' in techResult) return techResult.res;
      const tech = techResult.tech;

      const offerId = await withTransaction(async (c) => {
        const res = await c.query<{ id: string }>(
          `insert into public.cake_offers(project_id, conditer_id, price_minor, composition, lead_days, delivery_terms, notes)
           values ($1,$2,$3,$4,$5,$6,$7) returning id`,
          [project.id, user.id, priceMinor, body.composition!.trim().slice(0, 2000),
           body.lead_days ?? null, body.delivery_terms?.trim().slice(0, 500) || null, body.notes?.trim().slice(0, 500) || null]
        );
        const id = res.rows[0]?.id;
        if (!id) throw new Error('OFFER_INSERT_NO_RESULT');
        if (parsedBindings.bindings.length > 0) {
          await c.query(
            `insert into public.cake_offer_specs(offer_id, final_weight_g, recipes, tech) values ($1,$2,$3::jsonb,$4::jsonb)`,
            [id, finalWeightG, JSON.stringify(tech.recipes), JSON.stringify(tech)]
          );
        }
        await c.query(`update public.cake_projects set status = 'offer_received', updated_at = now() where id = $1 and status = 'submitted'`, [project.id]);
        await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id, meta) values ($1,'builder.offer_create','cake_offer',$2,$3::jsonb)`,
          [user.id, id, JSON.stringify({ project_id: project.id, price_minor: priceMinor, recipes: tech.recipes.length, warnings: tech.warnings.length })]);
        return id;
      });

      return ok({
        offer_id: offerId,
        tech,
        message: 'Предложение отправлено покупателю. После отправки его нельзя менять задним числом.',
      }, { status: 201 });
    }
  );
}

// Мои предложения (исполнитель): статус ответа покупателя + краткая технологическая карта
export async function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    if (!user.permissions.includes('builder.offer')) return HTTP.forbidden();
    const { rows } = await withTransaction(async (c) => c.query(
      `select o.id, o.project_id, o.price_minor, o.composition, o.lead_days, o.status, o.created_at,
              p.product_type, p.occasion, p.event_date, p.status as project_status,
              pr.display_name as client_name,
              s.final_weight_g, s.recipes as spec_recipes,
              (select json_build_object('recipes', s_t.tech->'recipes', 'warnings', s_t.tech->'warnings',
                        'ingredients_count', jsonb_array_length(s_t.tech->'ingredients'),
                        'stages_count', jsonb_array_length(s_t.tech->'stages'),
                        'allergens', s_t.tech->'allergens')
               from public.cake_offer_specs s_t where s_t.offer_id = o.id) as tech
       from public.cake_offers o
       join public.cake_projects p on p.id = o.project_id
       join public.profiles pr on pr.id = p.user_id
       left join public.cake_offer_specs s on s.offer_id = o.id
       where o.conditer_id = $1 order by o.created_at desc limit 50`,
      [user.id]
    ));
    return ok({ offers: rows });
  });
}
