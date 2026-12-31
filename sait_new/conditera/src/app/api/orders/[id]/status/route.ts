// Смена статуса заказа по машине состояний (public.order_transition_allowed).
// Ключевой инвариант M4: payment_reported (заявление покупателя) ≠ оплата;
// payment_confirmed ставит ТОЛЬКО кондитер после фактической проверки поступления.
import { withTransaction, queryOne } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { conditerAccess } from '@/lib/org-access';

const ALLOWED_ACTORS: Record<string, { party: 'client' | 'conditer' | 'both'; note?: string }> = {
  awaiting_payment: { party: 'conditer', note: 'Заказ принят, ожидаются деньги' },
  payment_reported: { party: 'client', note: 'Покупатель заявил о переводе' },
  payment_confirmed: { party: 'conditer', note: 'Кондитер подтвердил получение оплаты' },
  in_progress: { party: 'conditer', note: 'Производство начато' },
  ready: { party: 'conditer', note: 'Изделие готово' },
  delivering: { party: 'conditer', note: 'Передан в доставку' },
  completed: { party: 'both', note: 'Заказ завершён' },
  cancelled: { party: 'both', note: 'Заказ отменён' },
  rejected: { party: 'conditer', note: 'Заказ отклонён исполнителем' },
  disputed: { party: 'client', note: 'Открыт спор' },
};

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return apiHandler(req, { mutate: true }, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const { id } = await ctx.params;
    const body = await req.json().catch(() => null);
    if (!body || typeof body.status !== 'string') return HTTP.badRequest('Требуется поле status');
    const toStatus = body.status;
    // Этапы согласования заявки на услугу ставятся ТОЛЬКО специализированными API
    // (negotiate / proposal decision) — иначе цена могла бы «подтвердиться» без фиксации суммы.
    if (toStatus === 'confirmed') {
      return HTTP.conflict('Подтверждение условий выполняется через /api/orders/{id}/proposal/decision — фиксирует согласованную цену', 'USE_PROPOSAL_DECISION');
    }
    if (toStatus === 'negotiating') {
      return HTTP.conflict('Предложение условий выполняется через /api/orders/{id}/negotiate', 'USE_NEGOTIATE');
    }
    const rule = ALLOWED_ACTORS[toStatus];
    if (!rule) return HTTP.badRequest(`Неизвестный целевой статус: ${toStatus}`);

    const order = await queryOne<{ id: string; client_id: string; conditer_id: string; org_id: string | null; status: string; title: string }>(
      `select o.id, o.client_id, o.conditer_id, o.org_id, o.status,
              coalesce((select string_agg(oi.title_snapshot, ', ') from public.order_items oi where oi.order_id = o.id), 'Заказ') as title
       from public.orders o where o.id = $1`,
      [id]
    );
    if (!order) return HTTP.notFound('Заказ не найден');
    // Доступ: покупатель, владелец-кондитер или участник организации-продавца с orders_act (§3)
    const isClient = order.client_id === user.id;
    const sellerAccess = isClient ? null : await conditerAccess(order, user.id);
    if (!isClient && !sellerAccess) return HTTP.forbidden('Нет доступа к заказу');

    const myParty: 'client' | 'conditer' = isClient ? 'client' : 'conditer';
    if (rule.party !== 'both' && rule.party !== myParty) {
      return HTTP.forbidden(`Действие доступно только стороне «${rule.party === 'client' ? 'покупатель' : 'кондитер'}»`, 'WRONG_PARTY');
    }

    // Фотографии готового изделия (Этап 3): прикладывает ТОЛЬКО кондитер и ТОЛЬКО при переводе
    // в 'ready'; ссылки — только на собственные загрузки /api/media/ или статику платформы.
    let fulfilmentPhotos: { url: string; alt: string }[] | null = null;
    if (Array.isArray(body.fulfilment_photos)) {
      if (toStatus !== 'ready' || myParty !== 'conditer') {
        return HTTP.badRequest('Фотографии готового изделия прикладывает кондитер при переводе в «Готов»');
      }
      fulfilmentPhotos = (body.fulfilment_photos as unknown[])
        .slice(0, 3)
        .map((p) => {
          const rec = p as { url?: unknown; alt?: unknown };
          const url = typeof rec?.url === 'string' ? rec.url : '';
          const alt = typeof rec?.alt === 'string' ? rec.alt : '';
          return url.startsWith('/api/media/') || url.startsWith('/products/')
            ? { url: url.slice(0, 500), alt: alt.slice(0, 120) }
            : null;
        })
        .filter((x): x is { url: string; alt: string } => x != null);
      if (fulfilmentPhotos.length === 0) return HTTP.badRequest('Ссылки на фото недопустимы: используйте загруженные снимки');
    }

    // Контроль готовности (ТЗ §11): заказ с производственной спецификацией переводится в
    // «Готов» только при выполнении обязательных производственных условий: все этапы
    // актуальной редакции отмечены выполненными; фотографии готового изделия приложены.
    const hasSpec = (await queryOne<{ has: boolean }>(
      `select (production_spec <> '{}'::jsonb) as has from public.orders where id = $1`, [id]
    ))?.has;
    if (toStatus === 'ready' && myParty === 'conditer' && hasSpec) {
      if (!fulfilmentPhotos || fulfilmentPhotos.length === 0) {
        return HTTP.badRequest('Перевод в «Готов» требует фотографий готового изделия (fulfilment_photos)', 'PHOTOS_REQUIRED');
      }
      const stages = await queryOne<{ total: number; done: number }>(
        `select count(*)::int as total,
                count(done_at)::int as done
         from public.order_production_stages where order_id = $1 and rev = (select max(rev) from public.order_production_stages where order_id = $1)`,
        [id]
      );
      if (!stages || stages.total === 0) {
        return HTTP.conflict('Производственная инструкция не сформирована — этапы не заведены', 'NO_STAGES');
      }
      if (stages.done < stages.total) {
        return HTTP.conflict(`Не все обязательные этапы выполнены (${stages.done} из ${stages.total}) — перевод в «Готов» невозможен`, 'STAGES_INCOMPLETE');
      }
    }

    try {
      const result = await withTransaction(async (c) => {
        // Атомарный переход с проверкой машины состояний в SQL
        const res = await c.query<{ status: string }>(
          `update public.orders o
           set status = $2, updated_at = now(),
               payment_reported_at = case when $2 = 'payment_reported' then now() else o.payment_reported_at end,
               payment_confirmed_at = case when $2 = 'payment_confirmed' then now() else o.payment_confirmed_at end,
               completed_at = case when $2 = 'completed' then now() else o.completed_at end,
               cancelled_at = case when $2 = 'cancelled' then now() else o.cancelled_at end,
               fulfilment_photos = case when $2 = 'ready' and $3::jsonb <> '[]'::jsonb then $3::jsonb else o.fulfilment_photos end
           where o.id = $1 and public.order_transition_allowed(o.status, $2)
           returning status`,
          [id, toStatus, JSON.stringify(fulfilmentPhotos ?? [])]
        );
        if (res.rowCount === 0) {
          throw Object.assign(new Error('ORDER_STATE_CONFLICT'), { code: 'ORDER_STATE_CONFLICT' });
        }
        await c.query(
          `insert into public.order_status_history(order_id, from_status, to_status, actor_id, note)
           values ($1, $2, $3, $4, $5)`,
          [id, order.status, toStatus, user.id, body.note?.trim() || rule.note || null]
        );
        // Отмена заказа освобождает активные резервы склада (ТЗ §6, сценарий §15)
        if (toStatus === 'cancelled') {
          const { releaseOrderReservations, ownerScopeForOrder } = await import('@/lib/warehouse');
          const released = await releaseOrderReservations(
            c, ownerScopeForOrder(order), id, user.id, 'отмена заказа'
          );
          if (released > 0) {
            await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id, meta)
              values ($1,'warehouse.reserve_auto_release','order',$2,$3::jsonb)`,
              [user.id, id, JSON.stringify({ released, reason: 'order_cancelled' })]);
          }
        }
        await c.query(
          `insert into public.outbox_events(event_type, payload)
           values ('order.status_changed', $1::jsonb)`,
          [JSON.stringify({ order_id: id, from_status: order.status, to_status: toStatus, actor_id: user.id, order_title: order.title, conditer_id: order.conditer_id, client_id: order.client_id })]
        );
        await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id, meta) values ($1,'order.status_change','order',$2,$3::jsonb)`, [user.id, id, JSON.stringify({ from: order.status, to: toStatus })]);
        return toStatus;
      });
      return ok({ order_id: id, status: result, message: `Статус изменён: ${toStatus}` });
    } catch (e) {
      if ((e as { code?: string }).code === 'ORDER_STATE_CONFLICT') {
        return HTTP.conflict('Заказ уже перешёл в другое состояние', 'ORDER_STATE_CONFLICT', { current_state: order.status });
      }
      throw e;
    }
  });
}

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const { id } = await ctx.params;
    const order = await queryOne(
      `select o.*, pr_client.display_name as client_name, pr_cond.display_name as conditer_name
       from public.orders o
       join public.profiles pr_client on pr_client.id = o.client_id
       join public.profiles pr_cond on pr_cond.id = o.conditer_id
       where o.id = $1 and ($2 = o.client_id or $2 = o.conditer_id)`,
      [id, user.id]
    );
    if (!order) return HTTP.notFound('Заказ не найден');
    const items = await withTransaction(async (c) => (await c.query(`select * from public.order_items where order_id = $1`, [id])).rows);
    const history = await withTransaction(async (c) => (await c.query(`select from_status, to_status, note, created_at, actor_id from public.order_status_history where order_id = $1 order by created_at`, [id])).rows);
    const settlement = await queryOne(`select * from public.direct_settlements where order_id = $1`, [id]);
    return ok({ order, items, history, settlement });
  });
}
