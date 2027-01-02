// Cake Project (ТЗ §3.5 + сквозной прямой заказ): создание проекта изделия из конструктора.
// Два пути:
//  1) заявка кондитерам (status=submitted) — как раньше, кондитеры присылают предложения;
//  2) прямой заказ: покупатель выбрал исполнителя, у начинки есть производственная карта,
//     тарифы словаря полны и вес задан — сервер сам считает цену и создаёт заказ
//     (status=new) с неизменяемым снимком производственной спецификации и этапами (rev=0).
//     Если прямые условия не выполняются — заказ НЕ создаётся: возвращаются причины
//     («требуется согласование»), фиктивная цена не назначается.
// Идемпотентность: client_key формы (уникальный частичный индекс) — повторная/конкурентная
// отправка не создаёт второй проект; заказ получает детерминированный ключ builder_project:<id>.
import { withTransaction } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { parseAmountToMinorRub } from '@/lib/money';
import {
  estimateFromComponents, evaluateDirectOrder, parseWeightKg, resolveFillingRecipes,
  buildProductionSpec, type ComponentRow, type SpecProject,
} from '@/lib/builder-quote';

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
  // Прямой заказ (необязательные поля):
  diameter_cm?: number | null;
  executor_id?: string | null;
  contact_name?: string | null;
  contact_phone?: string | null;
  client_key?: string | null;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Словарь: одна выборка на все выбранные позиции + строгая валидация соответствия типов
async function fetchComponentRows(c: import('pg').PoolClient, ids: string[]): Promise<Map<string, ComponentRow>> {
  if (ids.length === 0) return new Map();
  const { rows } = await c.query<ComponentRow>(
    `select id, kind, name, price_minor, price_unit, allergens from public.cake_components
     where id = any($1::uuid[]) and is_active = true`,
    [ids]
  );
  return new Map(rows.map((r) => [r.id, r]));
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
    // Серверная валидация полей, которые UI ограничивает только на клиенте:
    if (body.guests != null && (!Number.isFinite(body.guests) || body.guests < 1 || body.guests > 500)) {
      return HTTP.badRequest('Количество гостей: от 1 до 500');
    }
    if (body.delivery_method != null && !['courier', 'pickup', 'pickup_point'].includes(body.delivery_method)) {
      return HTTP.badRequest('Недопустимый способ получения заявки');
    }
    if (body.event_date != null && body.event_date !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(body.event_date)) {
      return HTTP.badRequest('Дата события: ожидается календарная дата ГГГГ-ММ-ДД');
    }
    // Диаметр — информационный параметр спецификации (тарифов на диаметр нет: на цену не влияет)
    let diameterCm: number | null = null;
    if (body.diameter_cm != null) {
      diameterCm = Math.trunc(Number(body.diameter_cm));
      if (!Number.isFinite(diameterCm) || diameterCm < 4 || diameterCm > 200) {
        return HTTP.badRequest('Диаметр: ожидается значение от 4 до 200 см', 'BAD_DIAMETER');
      }
    }
    // Идемпотентность отправки формы: client_key должен быть корректным UUID, если передан
    let clientKey: string | null = null;
    if (body.client_key != null && String(body.client_key).trim() !== '') {
      if (!UUID_RE.test(String(body.client_key))) return HTTP.badRequest('Некорректный ключ отправки формы', 'BAD_CLIENT_KEY');
      clientKey = String(body.client_key);
    }
    // Прямой заказ требует контактов покупателя (как при принятии предложения)
    const directRequested = body.executor_id != null;
    if (directRequested && (!body.contact_name?.trim() || !body.contact_phone?.trim())) {
      return HTTP.badRequest('Для прямого заказа укажите контактное имя и телефон', 'DIRECT_CONTACTS_REQUIRED');
    }
    let executorId: string | null = null;
    if (directRequested) {
      if (!UUID_RE.test(String(body.executor_id))) return HTTP.badRequest('Некорректный исполнитель', 'BAD_EXECUTOR');
      executorId = String(body.executor_id);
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

    // Идемпотентный повтор: проект с этим client_key уже существует (закрытая транзакция)
    if (clientKey) {
      const existing = await withTransaction(async (c) => {
        const res = await c.query<{ id: string; status: string; order_id: string | null }>(
          `select id, status, order_id from public.cake_projects where client_key = $1`, [clientKey]
        );
        return res.rows[0] ?? null;
      });
      if (existing) {
        return ok({
          project_id: existing.id,
          order_id: existing.order_id,
          mode: existing.order_id ? 'direct' : 'offer',
          idempotent: true,
          message: existing.order_id
            ? 'Заказ уже создан из этой конфигурации — повторная отправка не требуется.'
            : 'Заявка уже отправлена — повторная отправка не требуется.',
        });
      }
    }

    const kg = parseWeightKg(body.weight_hint, body.guests ?? null);
    const fieldPairs: [string | null | undefined, string][] = [
      [body.shape_id, 'shape'], [body.base_id, 'base'], [body.filling_id, 'filling'],
      [body.soaking_id, 'soaking'], [body.coating_id, 'coating'], [body.style_id, 'style'],
    ];
    const fieldIds = fieldPairs.map(([id]) => id).filter((x): x is string => !!x);
    const decors = (body.decorations ?? []).map((d) => ({
      component_id: d.component_id, name: null as string | null, position: d.position?.trim() || null,
      scale: d.scale?.trim() || null, rotation: Number.isFinite(d.rotation) ? d.rotation : 0,
      description: d.description?.trim() || null,
    }));

    const result = await withTransaction(async (c): Promise<
      | { kind: 'error'; response: import('next/server').NextResponse }
      | { kind: 'ok'; body: Record<string, unknown>; idempotent?: boolean }
    > => {
      // Словарь: валидация типов и цен — одна выборка
      const compMap = await fetchComponentRows(c, [...new Set([...fieldIds, ...decorIds])]);
      for (const [id, kind] of fieldPairs) {
        if (!id) continue;
        const row = compMap.get(id);
        if (!row) return { kind: 'error', response: HTTP.badRequest('Позиция словаря недоступна или скрыта', 'COMPONENT_UNAVAILABLE', { field: kind }) };
        if (row.kind !== kind) return { kind: 'error', response: HTTP.badRequest('Позиция словаря не соответствует типу поля', 'COMPONENT_KIND_MISMATCH', { field: kind }) };
      }
      for (const did of decorIds) {
        const row = compMap.get(did);
        if (!row) return { kind: 'error', response: HTTP.badRequest('Каждый декоративный элемент требует активную позицию словаря') };
        if (row.kind !== 'decor') return { kind: 'error', response: HTTP.badRequest('Декоративный элемент должен ссылаться на позицию типа «decor»', 'COMPONENT_KIND_MISMATCH') };
      }
      const estimate = estimateFromComponents(compMap, [...fieldIds, ...decorIds], kg);
      // Имя элемента берём из словаря по id (клиент шлёт только component_id)
      const nameById = new Map([...compMap].map(([cid, r]) => [cid, r.name]));
      for (const d of decors) d.name = nameById.get(d.component_id!) ?? null;

      // Прямой заказ: оценка условий ДО создания проекта — фиктивный заказ не создаётся
      let directPlan: Awaited<ReturnType<typeof evaluateDirectOrder>>['plan'] = null;
      if (directRequested && executorId) {
        const candidates = await resolveFillingRecipes(c, body.filling_id ?? '', executorId);
        const evaluation = evaluateDirectOrder({
          compMap, selectedIds: [...fieldIds, ...decorIds],
          weightHint: body.weight_hint, guests: body.guests ?? null,
          baseId: body.base_id ?? null, soakingId: body.soaking_id ?? null, coatingId: body.coating_id ?? null,
          fillingId: body.filling_id ?? null,
          candidates,
          isOwnExecutor: executorId === user.id,
          tiers: Math.min(5, Math.max(1, body.tiers ?? 1)),
          diameterCm,
        });
        if (!evaluation.ok || !evaluation.plan) {
          return { kind: 'error', response: HTTP.badRequest('Прямой заказ недоступен — требуется согласование с кондитером', 'DIRECT_UNAVAILABLE', { reasons: evaluation.reasons }) };
        }
        // Исполнитель должен иметь право делать предложения (активный продавец платформы)
        const execPerm = await c.query<{ allowed: boolean }>(
          `select exists (
             select 1 from public.user_roles ur
             join public.role_permissions rp on rp.role_id = ur.role_id
             join public.permissions pm on pm.id = rp.permission_id
             where ur.user_id = $1 and pm.slug = 'builder.offer'
           ) as allowed`,
          [executorId]
        );
        if (!execPerm.rows[0]?.allowed) {
          return { kind: 'error', response: HTTP.badRequest('Выбранный исполнитель недоступен для прямого заказа', 'DIRECT_UNAVAILABLE', { reasons: ['Исполнитель не принимает заказы платформы'] }) };
        }
        directPlan = evaluation.plan;
      }

      // Проект (идемпотентно по client_key)
      const projRes = await c.query<{ id: string }>(
        `insert into public.cake_projects
           (user_id, status, product_type, occasion, event_date, guests, shape_id, tiers, weight_hint,
            base_id, filling_id, soaking_id, coating_id, palette, style_id, inscription, decorations,
            dietary, budget_min_minor, budget_max_minor, city, address, delivery_method, delivery_window,
            ref_urls, comment, estimate_minor, diameter_cm, client_key)
         values ($1,'submitted',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28)
         on conflict (client_key) where client_key is not null do nothing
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
          (body.ref_urls ?? []).filter((u) => typeof u === 'string' && u.startsWith('http') && u.length <= 500).slice(0, 5),
          body.comment?.trim().slice(0, 2000) || null, estimate, diameterCm, clientKey,
        ]
      );
      let projectId = projRes.rows[0]?.id;
      if (!projectId) {
        // Конкурентная отправка с тем же client_key: проект уже создан параллельным запросом
        projectId = (await c.query<{ id: string }>(
          `select id from public.cake_projects where client_key = $1`, [clientKey]
        )).rows[0]?.id;
        if (!projectId) throw new Error('PROJECT_INSERT_NO_RESULT');
        const dup = (await c.query<{ order_id: string | null }>(
          `select order_id from public.cake_projects where id = $1`, [projectId]
        )).rows[0];
        return {
          kind: 'ok', idempotent: true,
          body: {
            project_id: projectId,
            order_id: dup?.order_id ?? null,
            mode: dup?.order_id ? 'direct' : 'offer',
            estimate_minor: estimate,
            idempotent: true,
            message: 'Конфигурация уже сохранена — повторная отправка не создаёт дубликат.',
          },
        };
      }
      await c.query(
        `insert into public.audit_log(actor_user_id, action, target_type, target_id, meta) values ($1,'builder.project_create','cake_project',$2,$3::jsonb)`,
        [user.id, projectId, JSON.stringify({ product_type: productType, estimate_minor: estimate, mode: directRequested ? 'direct' : 'offer' })]
      );

      // Прямой заказ: снимок спецификации → заказ kind='custom' → этапы (rev=0)
      if (directRequested && executorId && directPlan) {
        const projRow = (await c.query<SpecProject>(
          `select id, product_type, occasion, event_date, guests, shape_id, tiers, weight_hint,
                  base_id, filling_id, soaking_id, coating_id, style_id, palette, inscription, decorations, dietary,
                  budget_min_minor, budget_max_minor, city, address, delivery_method, delivery_window, ref_urls, comment, diameter_cm
           from public.cake_projects where id = $1`, [projectId]
        )).rows[0];
        if (!projRow) throw new Error('PROJECT_READ_AFTER_INSERT_FAILED');
        const compNames = [...compMap.values()].map(({ id, kind, name }) => ({ id, kind, name }));
        const compositionText = `Производственная карта «${directPlan.recipe.title.replace(' — производственная карта', '').replace(/[«»]/g, '')}». Цена рассчитана платформой по тарифам конструктора.`;
        const productionSpec = buildProductionSpec(
          projRow, compNames,
          {
            offer_id: null, pricing_source: 'component_tariffs',
            price_minor: directPlan.priceMinor, composition: compositionText,
            lead_days: null, delivery_terms: null,
            notes: 'Прямой заказ из конструктора: состав и цена зафиксированы сервером при оформлении.',
          },
          directPlan.tech,
          { contact_name: body.contact_name!.trim().slice(0, 120), contact_phone: body.contact_phone!.trim().slice(0, 40) }
        );

        // org_id — организация-продавец (первая активная принадлежность исполнителя, как в оффер-пути)
        const conditerOrg = (await c.query<{ organization_id: string }>(
          `select organization_id from public.organization_members
           where user_id = $1 and status = 'active' order by created_at desc limit 1`,
          [executorId]
        )).rows[0];
        const idempotencyKey = `builder_project:${projectId}`;
        const orderRes = await c.query<{ id: string; order_number: string }>(
          `insert into public.orders(id, client_id, conditer_id, org_id, status, total_minor, delivery_method, delivery_address,
             delivery_at, contact_name, contact_phone, comment, payment_method_hint, idempotency_key, order_number, production_spec)
           values (gen_random_uuid(), $1, $2, $12, 'new', $3, $4, $5::jsonb, $6, $7, $8, $9, 'other', $10,
             'UK-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.orders_number_seq')::text, 4, '0'), $11::jsonb)
           on conflict (idempotency_key) do nothing
           returning id, order_number`,
          [
            user.id, executorId, directPlan.priceMinor, projRow.delivery_method,
            JSON.stringify({ city: projRow.city, street: projRow.address, note: projRow.delivery_window }),
            projRow.event_date || null,
            body.contact_name!.trim(), body.contact_phone!.trim(),
            `Индивидуальный проект ${projectId} (прямой заказ из конструктора)`, idempotencyKey,
            JSON.stringify(productionSpec), conditerOrg?.organization_id ?? null,
          ]
        );
        const oid = orderRes.rows[0]?.id;
        if (!oid) throw new Error('DIRECT_ORDER_INSERT_NO_RESULT');
        await c.query(
          `insert into public.order_items(order_id, product_id, kind, title_snapshot, unit_price_minor, qty, total_minor)
           values ($1, null, 'custom', $2, $3, 1, $3)`,
          [oid, `Индивидуальный торт: ${productType} — ${compositionText.slice(0, 180)}`, directPlan.priceMinor]
        );
        for (const st of directPlan.tech.stages.slice(0, 100)) {
          if (!st?.text) continue;
          await c.query(
            `insert into public.order_production_stages(order_id, rev, n, title, minutes, recipe_title, source)
             values ($1, 0, $2, $3, $4, $5, 'spec') on conflict (order_id, rev, n) do nothing`,
            [oid, Math.min(100, Math.max(1, Math.trunc(Number(st.n) || 0)) || directPlan.tech.stages.indexOf(st) + 1),
             String(st.text).slice(0, 500), Number.isFinite(st.minutes) ? Math.round(st.minutes!) : null, String(st.recipe_title ?? '').slice(0, 200) || null]
          );
        }
        await c.query(`insert into public.order_status_history(order_id, from_status, to_status, actor_id, note)
          values ($1, null, 'new', $2, 'Прямой заказ из конструктора: состав и цена рассчитаны сервером (ТЗ §6)')`, [oid, user.id]);
        await c.query(`insert into public.outbox_events(event_type, payload) values ('order.created', $1::jsonb)`,
          [JSON.stringify({ order_id: oid, conditer_id: executorId, client_id: user.id, total_minor: directPlan.priceMinor, order_title: 'Прямой заказ (конструктор)', has_production_spec: true })]);
        const projUpd = await c.query(
          `update public.cake_projects set status = 'accepted', assigned_conditer_id = $2, order_id = $3, updated_at = now()
           where id = $1 and order_id is null`, [projectId, executorId, oid]
        );
        if ((projUpd.rowCount ?? 0) === 0) throw new Error('PROJECT_ALREADY_ORDERED');
        await c.query(
          `insert into public.audit_log(actor_user_id, action, target_type, target_id, meta) values ($1,'builder.direct_order','cake_project',$2,$3::jsonb)`,
          [user.id, projectId, JSON.stringify({ order_id: oid, executor_id: executorId, price_minor: directPlan.priceMinor, recipe_id: directPlan.recipe.recipe_id, stages: directPlan.tech.stages.length })]
        );
        return {
          kind: 'ok',
          body: {
            project_id: projectId,
            order_id: oid,
            order_number: orderRes.rows[0]?.order_number ?? null,
            mode: 'direct' as const,
            price_minor: directPlan.priceMinor,
            estimate_minor: estimate,
            message: 'Заказ создан: состав и цена зафиксированы, производственная карта передана исполнителю. Детали — в кабинете.',
          },
        };
      }

      return {
        kind: 'ok',
        body: {
          project_id: projectId,
          mode: 'offer' as const,
          estimate_minor: estimate,
          message: 'Проект отправлен кондитерам. Ориентировочная стоимость — не финальная цена; исполнители пришлют свои предложения.',
        },
      };
    });

    if (result.kind === 'error') return result.response;
    return ok(result.body, { status: result.idempotent ? 200 : 201 });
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
                p.order_id, o.order_number,
                (select count(*)::int from public.cake_offers o where o.project_id = p.id and o.status = 'sent') as offers_waiting
         from public.cake_projects p
         left join public.orders o on o.id = p.order_id
         where p.user_id = $1 order by p.created_at desc limit 50`,
        [user.id]
      )
    );
    return ok({ projects: rows });
  });
}
