// Cake Project (ТЗ §3.5): создание проекта изделия из конструктора + список своих проектов.
// Конструктор формирует структурированное пожелание, НЕ финальную цену: estimate — ориентировочная.
import { withTransaction, queryOne } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { logAudit } from '@/lib/rbac';
import { parseAmountToMinorRub } from '@/lib/money';

type ProjectInput = {
  product_type?: string;
  occasion?: string;
  event_date?: string | null;
  guests?: number | null;
  shape_id?: string | null;
  tiers?: number;
  weight_hint?: string | null;
  base_id?: string | null;
  filling_id?: string | null;
  soaking_id?: string | null;
  coating_id?: string | null;
  palette?: string | null;
  style_id?: string | null;
  inscription?: string | null;
  decorations?: { component_id?: string; name?: string; position?: string; scale?: string; rotation?: number; description?: string }[];
  dietary?: string | null;
  budget_min?: string | number | null;
  budget_max?: string | number | null;
  budget_min_minor?: number | null;
  budget_max_minor?: number | null;
  city?: string | null;
  address?: string | null;
  delivery_method?: 'courier' | 'pickup' | 'pickup_point';
  delivery_window?: string | null;
  ref_urls?: string[];
  comment?: string | null;
};

// Весовой ориентир «2.5 кг / на 15 человек» → кг для расчёта ориентира цены
function parseWeightKg(hint?: string | null, guests?: number | null): number {
  if (hint) {
    const m = hint.match(/(\d+[.,]?\d*)/);
    if (m) return Math.min(30, Math.max(0.5, parseFloat(m[1]!.replace(',', '.'))));
  }
  if (guests && guests > 0) return Math.min(30, Math.max(0.5, Math.round(guests * 0.15 * 2) / 2));
  return 2;
}

// Ориентировочная стоимость: сумма фиксированных надбавок + надбавки за кг × вес.
// По ТЗ это концепция, а не цена — в UI всегда помечается как ориентир.
export async function computeEstimate(input: ProjectInput, kg: number): Promise<number> {
  const ids = [input.shape_id, input.base_id, input.filling_id, input.soaking_id, input.coating_id, input.style_id]
    .filter((x): x is string => !!x);
  const decorIds = (input.decorations ?? []).map((d) => d.component_id).filter((x): x is string => !!x);
  const all = [...ids, ...decorIds];
  if (all.length === 0) return 0;
  const { rows } = await withTransaction(async (c) =>
    c.query<{ price_minor: number; price_unit: string }>(
      `select price_minor, price_unit from public.cake_components where id = any($1::uuid[]) and is_active = true`,
      [all]
    )
  );
  let total = 0;
  for (const r of rows) total += r.price_unit === 'per_kg' ? Math.round(r.price_minor * kg) : r.price_minor;
  return Math.max(0, total);
}

export async function POST(req: Request) {
  return apiHandler(req, { mutate: true }, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    if (!user.permissions.includes('orders.create')) return HTTP.forbidden('Создавать проекты могут заказчики');

    const body = (await req.json().catch(() => null)) as ProjectInput | null;
    if (!body?.product_type?.trim()) return HTTP.badRequest('Укажите тип изделия');
    const productType = body.product_type.trim();
    if ((body.decorations?.length ?? 0) > 5) {
      return HTTP.badRequest('Не более пяти самостоятельных декоративных элементов (ТЗ §3.5)', 'TOO_MANY_DECOR');
    }
    const decorIds = (body.decorations ?? []).map((d) => d.component_id).filter((x): x is string => !!x);
    if (decorIds.length !== (body.decorations?.length ?? 0)) {
      return HTTP.badRequest('Каждый декоративный элемент требует позицию словаря');
    }
    if (body.delivery_method === 'courier' && !body.address?.trim()) {
      return HTTP.badRequest('Для доставки курьером укажите адрес');
    }
    // Бюджет приходит строкой в рублях и парсится сервером целочисленно (Этап D);
    // budget_min_minor — устаревший совместимый путь (целые копейки).
    let budgetMinMinor: number | null = null;
    let budgetMaxMinor: number | null = null;
    if (body.budget_min != null && String(body.budget_min).trim() !== '') {
      budgetMinMinor = parseAmountToMinorRub(body.budget_min);
      if (budgetMinMinor == null) return HTTP.badRequest('Бюджет «от»: некорректная сумма', 'BAD_AMOUNT', { field: 'budget_min' });
    } else if (body.budget_min_minor != null) {
      budgetMinMinor = Math.trunc(Number(body.budget_min_minor));
    }
    if (body.budget_max != null && String(body.budget_max).trim() !== '') {
      budgetMaxMinor = parseAmountToMinorRub(body.budget_max);
      if (budgetMaxMinor == null) return HTTP.badRequest('Бюджет «до»: некорректная сумма', 'BAD_AMOUNT', { field: 'budget_max' });
    } else if (body.budget_max_minor != null) {
      budgetMaxMinor = Math.trunc(Number(body.budget_max_minor));
    }
    if (budgetMinMinor != null && budgetMaxMinor != null && budgetMinMinor > budgetMaxMinor) {
      return HTTP.badRequest('Бюджет: минимум не может быть больше максимума');
    }

    const kg = parseWeightKg(body.weight_hint, body.guests ?? null);
    const estimate = await computeEstimate(body, kg);
    // Имя элемента берём из словаря по id (клиент шлёт только component_id)
    const nameRows = await withTransaction(async (c) =>
      c.query<{ id: string; name: string }>(`select id, name from public.cake_components where id = any($1::uuid[])`, [decorIds])
    );
    const nameById = new Map(nameRows.rows.map((r) => [r.id, r.name]));
    const decors = (body.decorations ?? []).map((d) => ({
      component_id: d.component_id, name: nameById.get(d.component_id!) ?? null, position: d.position?.trim() || null,
      scale: d.scale?.trim() || null, rotation: Number.isFinite(d.rotation) ? d.rotation : 0,
      description: d.description?.trim() || null,
    }));

    const projectId = await withTransaction(async (c) => {
      const res = await c.query<{ id: string }>(
        `insert into public.cake_projects
           (user_id, status, product_type, occasion, event_date, guests, shape_id, tiers, weight_hint,
            base_id, filling_id, soaking_id, coating_id, palette, style_id, inscription, decorations,
            dietary, budget_min_minor, budget_max_minor, city, address, delivery_method, delivery_window,
            ref_urls, comment, estimate_minor)
         values ($1,'submitted',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26)
         returning id`,
        [
          user.id, productType.slice(0, 120), body.occasion?.trim().slice(0, 120) || null,
          body.event_date || null, body.guests ?? null, body.shape_id || null,
          Math.min(5, Math.max(1, body.tiers ?? 1)), body.weight_hint?.trim().slice(0, 60) || null,
          body.base_id || null, body.filling_id || null, body.soaking_id || null, body.coating_id || null,
          body.palette?.trim().slice(0, 120) || null, body.style_id || null, body.inscription?.trim().slice(0, 200) || null,
          JSON.stringify(decors), body.dietary?.trim().slice(0, 500) || null,
          budgetMinMinor, budgetMaxMinor,
          body.city?.trim().slice(0, 80) || null, body.address?.trim().slice(0, 300) || null,
          body.delivery_method ?? 'pickup', body.delivery_window?.trim().slice(0, 120) || null,
          (body.ref_urls ?? []).filter((u) => typeof u === 'string' && u.startsWith('http')).slice(0, 5),
          body.comment?.trim().slice(0, 2000) || null, estimate,
        ]
      );
      const id = res.rows[0]?.id;
      if (!id) throw new Error('PROJECT_INSERT_NO_RESULT');
      await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id, meta) values ($1,'builder.project_create','cake_project',$2,$3::jsonb)`,
        [user.id, id, JSON.stringify({ product_type: productType, estimate_minor: estimate })]);
      return id;
    });

    return ok({
      project_id: projectId,
      estimate_minor: estimate,
      message: 'Проект отправлен кондитерам. Ориентировочная стоимость — не финальная цена; исполнители пришлют свои предложения.',
    }, { status: 201 });
  });
}

export async function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const { rows } = await withTransaction(async (c) =>
      c.query(
        `select p.id, p.status, p.product_type, p.occasion, p.event_date, p.guests, p.weight_hint,
                p.estimate_minor, p.budget_min_minor, p.budget_max_minor, p.created_at, p.updated_at,
                (select count(*)::int from public.cake_offers o where o.project_id = p.id and o.status = 'sent') as offers_waiting
         from public.cake_projects p where p.user_id = $1 order by p.created_at desc limit 50`,
        [user.id]
      )
    );
    return ok({ projects: rows });
  });
}
