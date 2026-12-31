// Решение покупателя по предложению (ТЗ §3.6): принятое предложение фиксируется
// коммерческим snapshot и превращается в заказ (прямой расчёт, escrow выключен по умолчанию).
// Производственная спецификация (сквозной процесс ТЗ): при accept в заказ в той же
// транзакции записывается НЕИЗМЕНЯЕМЫЙ снимок — конфигурация изделия (проект),
// коммерческие условия (предложение), технологическая карта (cake_offer_specs: рецепты,
// ингредиенты с расчётом, этапы, аллергены) и контакты. Снимок защищён триггером
// orders_production_spec_guard; этапы попадают в order_production_stages (rev=0) как
// производственная инструкция для рабочего места кондитера.
// Конкурентная безопасность: решения выполняются в транзакции под блокировкой строки
// проекта (SELECT … FOR UPDATE) с повторной проверкой состояния внутри транзакции —
// по одному проекту невозможно создать несколько заказов даже при параллельных запросах.
// Идемпотентность: повторный accept возвращает уже созданный заказ (200), повторный
// decline — «уже отклонено»; ключ идемпотентности заказа детерминирован
// (builder_offer:<id>) и защищён уникальным индексом orders_idempotency_key_key.
import { withTransaction, queryOne } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';

type DecisionBody = { action?: 'accept' | 'decline'; contact_name?: string; contact_phone?: string };

// Собирает неизменяемый снимок производственной спецификации заказа.
// Разделение сущностей: project — конфигурация, commercial — цена/условия,
// tech — технологическая карта, contacts — кому передавать изделие.
function buildProductionSpec(
  proj: {
    id: string; product_type: string; occasion: string | null; event_date: string | null; guests: number | null;
    shape_id: string | null; tiers: number; weight_hint: string | null; base_id: string | null;
    filling_id: string | null; soaking_id: string | null; coating_id: string | null; style_id: string | null;
    palette: string | null; inscription: string | null; decorations: unknown; dietary: string | null;
    budget_min_minor: number | null; budget_max_minor: number | null; city: string | null; address: string | null;
    delivery_method: string; delivery_window: string | null; ref_urls: string[] | null; comment: string | null;
  },
  compNames: { id: string; kind: string; name: string }[],
  offer: { id: string; price_minor: number; composition: string | null; lead_days: number | null; delivery_terms: string | null; notes: string | null },
  tech: unknown,
  contacts: { contact_name: string; contact_phone: string }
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
      offer_id: offer.id,
      price_minor: offer.price_minor,
      composition: offer.composition,
      lead_days: offer.lead_days,
      delivery_terms: offer.delivery_terms,
      notes: offer.notes,
    },
    tech: tech ?? null,
    contacts,
  };
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(req, { mutate: true }, async () => {
    const { id } = await params;
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const body = (await req.json().catch(() => null)) as DecisionBody | null;
    if (body?.action !== 'accept' && body?.action !== 'decline') return HTTP.badRequest('action: accept | decline');

    // Первичное чтение — только для 404 и проверки прав (не авторитетно: статус
    // повторно проверяется внутри транзакции после захвата блокировки).
    const offer = await queryOne<{ id: string; project_id: string; conditer_id: string; price_minor: number; status: string; composition: string | null; lead_days: number | null; delivery_terms: string | null; notes: string | null }>(
      `select id, project_id, conditer_id, price_minor, status, composition, lead_days, delivery_terms, notes from public.cake_offers where id = $1`, [id]
    );
    if (!offer) return HTTP.notFound('Предложение не найдено');
    const project = await queryOne<{ id: string; user_id: string }>(
      `select id, user_id from public.cake_projects where id = $1`, [offer.project_id]
    );
    if (!project) return HTTP.notFound('Проект не найден');
    if (project.user_id !== user.id) return HTTP.forbidden('Решение принимает автор проекта');
    // Контакты нужны только для accept — быстрый отказ до захвата блокировок
    if (body.action === 'accept' && (!body.contact_name?.trim() || !body.contact_phone?.trim())) {
      return HTTP.badRequest('Для создания заказа укажите контактное имя и телефон');
    }

    if (body.action === 'decline') {
      return withTransaction(async (c) => {
        // Блокируем строку проекта: decline/accept/отмена по одному проекту сериализуются
        const proj = (await c.query<{ user_id: string; order_id: string | null }>(
          `select user_id, order_id from public.cake_projects where id = $1 for update`, [offer.project_id]
        )).rows[0];
        if (!proj) return HTTP.notFound('Проект не найден');
        if (proj.user_id !== user.id) return HTTP.forbidden('Решение принимает автор проекта');
        if (proj.order_id) return HTTP.conflict('Проект уже превращён в заказ — решение по предложениям зафиксировано', 'PROJECT_HAS_ORDER');
        const upd = await c.query(`update public.cake_offers set status = 'declined' where id = $1 and status = 'sent'`, [id]);
        if ((upd.rowCount ?? 0) === 0) {
          const cur = (await c.query<{ status: string }>(`select status from public.cake_offers where id = $1`, [id])).rows[0];
          if (cur?.status === 'declined') return ok({ message: 'Предложение уже отклонено', idempotent: true });
          return HTTP.conflict('Предложение уже обработано', 'OFFER_DONE');
        }
        await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id) values ($1,'builder.offer_decline','cake_offer',$2)`, [user.id, id]);
        return ok({ message: 'Предложение отклонено' });
      });
    }

    // accept: snapshot предложения + производственная спецификация → заказ kind='custom'
    const idempotencyKey = `builder_offer:${id}`; // детерминированный ключ — повторный запрос не создаёт второй заказ
    return withTransaction(async (c) => {
      // 1. Блокировка строки проекта: параллельные accept-ы выстраиваются в очередь
      const proj = (await c.query<{
        id: string; user_id: string; status: string; order_id: string | null; product_type: string; occasion: string | null;
        event_date: string | null; guests: number | null; shape_id: string | null; tiers: number; weight_hint: string | null;
        base_id: string | null; filling_id: string | null; soaking_id: string | null; coating_id: string | null; style_id: string | null;
        palette: string | null; inscription: string | null; decorations: unknown; dietary: string | null;
        budget_min_minor: number | null; budget_max_minor: number | null; city: string | null; address: string | null;
        delivery_method: string; delivery_window: string | null; ref_urls: string[] | null; comment: string | null;
      }>(
        `select id, user_id, status, order_id, product_type, occasion, event_date, guests, shape_id, tiers, weight_hint,
                base_id, filling_id, soaking_id, coating_id, style_id, palette, inscription, decorations, dietary,
                budget_min_minor, budget_max_minor, city, address, delivery_method, delivery_window, ref_urls, comment
         from public.cake_projects where id = $1 for update`, [offer.project_id]
      )).rows[0];
      if (!proj) return HTTP.notFound('Проект не найден');
      if (proj.user_id !== user.id) return HTTP.forbidden('Решение принимает автор проекта');

      // 2. Повторная проверка состояния ВНУТРИ транзакции (после захвата блокировки):
      // статусы перечитываются — решения конкурентных запросов, зафиксированные
      // пока мы ждали блокировку проекта, здесь видны.
      const curOffer = (await c.query<{ status: string }>(`select status from public.cake_offers where id = $1`, [id])).rows[0];
      if (!curOffer) return HTTP.notFound('Предложение не найдено');
      if (proj.order_id) {
        if (curOffer.status === 'accepted') {
          // Идемпотентный повтор: заказ уже создан именно из этого предложения
          return ok({ order_id: proj.order_id, message: 'Предложение уже принято — заказ создан ранее', idempotent: true });
        }
        return HTTP.conflict('Проект уже превращён в заказ', 'PROJECT_HAS_ORDER');
      }
      if (curOffer.status !== 'sent') return HTTP.conflict('Предложение уже обработано', 'OFFER_DONE');
      if (proj.status !== 'submitted' && proj.status !== 'offer_received') {
        return HTTP.conflict('Проект закрыт для принятия предложений', 'BAD_STATE');
      }

      // 3. Неизменяемый снимок производственной спецификации:
      //    проект (конфигурация) + предложение (коммерческие условия) + технологическая карта.
      const specRow = (await c.query<{ final_weight_g: number | null; recipes: unknown; tech: unknown }>(
        `select final_weight_g, recipes, tech from public.cake_offer_specs where offer_id = $1`, [id]
      )).rows[0];
      const compRows = (await c.query<{ id: string; kind: string; name: string }>(
        `select id, kind, name from public.cake_components
         where id in (select unnest(array[base_id, filling_id, soaking_id, coating_id, style_id, shape_id]::uuid[]) from public.cake_projects where id = $1)
            or id = any (select (d->>'component_id')::uuid from public.cake_projects, jsonb_array_elements(decorations) d where id = $1)`,
        [proj.id]
      )).rows;
      const productionSpec = buildProductionSpec(
        proj, compRows, offer, specRow?.tech ?? null,
        { contact_name: body.contact_name!.trim(), contact_phone: body.contact_phone!.trim() }
      );

      // 4. Заказ: on conflict по детерминированному ключу — дубль невозможен и на уровне БД.
      //    org_id — организация-продавец (первая активная принадлежность кондитера, как у
      //    товаров): заказ организации ведёт склад организации, частного кондитера — личный склад.
      const conditerOrg = (await c.query<{ organization_id: string }>(
        `select organization_id from public.organization_members
         where user_id = $1 and status = 'active' order by created_at desc limit 1`,
        [offer.conditer_id]
      )).rows[0];
      const orderOrgId = conditerOrg?.organization_id ?? null;
      const orderRes = await c.query<{ id: string; order_number: string }>(
        `insert into public.orders(id, client_id, conditer_id, org_id, status, total_minor, delivery_method, delivery_address,
           delivery_at, contact_name, contact_phone, comment, payment_method_hint, idempotency_key, order_number, production_spec)
         values (gen_random_uuid(), $1, $2, $12, 'new', $3, $4, $5::jsonb, $6, $7, $8, $9, 'other', $10,
           'UK-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.orders_number_seq')::text, 4, '0'), $11::jsonb)
         on conflict (idempotency_key) do nothing
         returning id, order_number`,
        [
          user.id, offer.conditer_id, offer.price_minor, proj.delivery_method,
          JSON.stringify({ city: proj.city, street: proj.address, note: proj.delivery_window }),
          proj.event_date || null,
          body.contact_name!.trim(), body.contact_phone!.trim(),
          `Индивидуальный проект ${proj.id} (из конструктора)`, idempotencyKey,
          JSON.stringify(productionSpec), orderOrgId,
        ]
      );
      let oid = orderRes.rows[0]?.id;
      if (!oid) {
        // Сбой после частичного дубликата (retry): заказ с этим ключом уже существует
        oid = (await c.query<{ id: string }>(`select id from public.orders where idempotency_key = $1`, [idempotencyKey])).rows[0]?.id;
        if (oid) return ok({ order_id: oid, message: 'Предложение уже принято — заказ создан ранее', idempotent: true });
        throw new Error('ORDER_INSERT_NO_RESULT');
      }
      await c.query(
        `insert into public.order_items(order_id, product_id, kind, title_snapshot, unit_price_minor, qty, total_minor)
         values ($1, null, 'custom', $2, $3, 1, $3)`,
        [oid, `Индивидуальный торт: ${proj.product_type} — ${offer.composition?.slice(0, 180) ?? ''}`, offer.price_minor]
      );
      // 5. Производственная инструкция: этапы из технологической карты (rev=0).
      //    Если карта не привязана — заказ всё равно создаётся; кондитер увидит
      //    «спецификация без рецептур» и сможет предложить изменение состава.
      const techStages = Array.isArray((specRow?.tech as { stages?: { n: number; text: string; minutes: number | null; recipe_title: string }[] })?.stages)
        ? (specRow!.tech as { stages: { n: number; text: string; minutes: number | null; recipe_title: string }[] }).stages
        : [];
      for (const st of techStages.slice(0, 100)) {
        if (!st?.text) continue;
        await c.query(
          `insert into public.order_production_stages(order_id, rev, n, title, minutes, recipe_title, source)
           values ($1, 0, $2, $3, $4, $5, 'spec') on conflict (order_id, rev, n) do nothing`,
          [oid, Math.min(100, Math.max(1, Math.trunc(Number(st.n) || 0)) || techStages.indexOf(st) + 1),
           String(st.text).slice(0, 500), Number.isFinite(st.minutes) ? Math.round(st.minutes!) : null, String(st.recipe_title ?? '').slice(0, 200) || null]
        );
      }
      await c.query(`insert into public.order_status_history(order_id, from_status, to_status, actor_id, note)
        values ($1, null, 'new', $2, 'Заказ из принятого предложения конструктора (snapshot ТЗ §3.6)')`, [oid, user.id]);
      await c.query(`insert into public.outbox_events(event_type, payload) values ('order.created', $1::jsonb)`,
        [JSON.stringify({ order_id: oid, conditer_id: offer.conditer_id, client_id: user.id, total_minor: offer.price_minor, order_title: 'Индивидуальный проект (конструктор)', has_production_spec: true })]);
      // 6. Фиксация решения: проект (с защитой от дубля), принятое предложение,
      //    остальные активные предложения — declined, каждое — в историю аудита.
      const projUpd = await c.query(
        `update public.cake_projects set status = 'accepted', assigned_conditer_id = $2, order_id = $3, updated_at = now()
         where id = $1 and order_id is null`, [proj.id, offer.conditer_id, oid]
      );
      if ((projUpd.rowCount ?? 0) === 0) throw new Error('PROJECT_ALREADY_ORDERED');
      await c.query(`update public.cake_offers set status = 'accepted' where id = $1 and status = 'sent'`, [id]);
      const others = await c.query<{ id: string }>(
        `update public.cake_offers set status = 'declined' where project_id = $1 and id <> $2 and status = 'sent' returning id`,
        [proj.id, id]
      );
      for (const other of others.rows) {
        await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id, meta) values ($1,'builder.offer_auto_decline','cake_offer',$2,$3::jsonb)`,
          [user.id, other.id, JSON.stringify({ reason: 'accepted_other_offer', accepted_offer_id: id, order_id: oid })]);
      }
      await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id, meta) values ($1,'builder.offer_accept','cake_offer',$2,$3::jsonb)`,
        [user.id, id, JSON.stringify({ order_id: oid, price_minor: offer.price_minor, production_spec_recipes: techStages.length > 0, stages: techStages.length })]);
      return ok({
        order_id: oid,
        order_number: orderRes.rows[0]?.order_number ?? null,
        message: 'Предложение принято: зафиксированы коммерческие условия и производственная спецификация. Заказ создан — детали в кабинете.',
      }, { status: 201 });
    });
  });
}
