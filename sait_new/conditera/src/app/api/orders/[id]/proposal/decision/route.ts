// Решение покупателя по предложению кондитера (§6: «Согласование → Заказ подтверждён»).
// accept: цена и условия предложения ФИКСИРУЮТСЯ в заказе (total_minor, order_items snapshot,
// service_request.agreed_*), статус → confirmed. Идемпотентные повторные запросы возвращают
// тот же результат; конкурентные — сериализуются блокировкой строки заказа.
// decline: предложение отклонено, заявка отменяется (заказ → cancelled).
import { withTransaction, queryOne } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(req, { mutate: true }, async () => {
    const { id } = await params;
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const body = (await req.json().catch(() => null)) as { action?: 'accept' | 'decline'; proposal_id?: string } | null;
    if (body?.action !== 'accept' && body?.action !== 'decline') return HTTP.badRequest('action: accept | decline');

    const order = await queryOne<{ id: string; client_id: string; conditer_id: string; status: string; kind: string; title: string }>(
      `select o.id, o.client_id, o.conditer_id, o.status, o.kind,
              coalesce((select string_agg(oi.title_snapshot, ', ') from public.order_items oi where oi.order_id = o.id), 'Заказ') as title
       from public.orders o where o.id = $1`,
      [id]
    );
    if (!order) return HTTP.notFound('Заказ не найден');
    if (order.client_id !== user.id) return HTTP.forbidden('Условия подтверждает автор заявки', 'WRONG_PARTY');
    if (order.kind !== 'service') return HTTP.conflict('Согласование доступно только для заявок на услуги', 'NOT_SERVICE_ORDER');

    const result = await withTransaction(async (c): Promise<{ kind: 'ok' | 'conflict' | 'idempotent' | 'not_found'; status?: string; message?: string }> => {
      // 1. Блокировка строки заказа: serialize с контроффером и отменой
      const locked = (await c.query<{ client_id: string; status: string }>(
        `select client_id, status from public.orders where id = $1 for update`, [id]
      )).rows[0];
      if (!locked) return { kind: 'not_found' };
      if (locked.client_id !== user.id) return { kind: 'conflict', message: 'Условия подтверждает автор заявки' };

      const openProposals = (await c.query<{ id: string; price_minor: number; lead_note: string | null; terms: string; message: string | null; status: string }>(
        `select id, price_minor, lead_note, terms, message, status from public.order_proposals
         where order_id = $1 order by created_at desc limit 5`,
        [id]
      )).rows;
      const target = body.proposal_id
        ? openProposals.find((p) => p.id === body.proposal_id)
        : openProposals.find((p) => p.status === 'open');

      if (body.action === 'accept') {
        // Идемпотентный повтор: предложение уже принято, заказ подтверждён (или идёт дальше)
        const accepted = openProposals.find((p) => p.status === 'accepted' && (!body.proposal_id || p.id === body.proposal_id));
        if (accepted && ['confirmed', 'awaiting_payment', 'payment_reported', 'payment_confirmed', 'in_progress', 'ready', 'delivering', 'completed'].includes(locked.status)) {
          return { kind: 'idempotent', status: locked.status };
        }
        if (locked.status !== 'negotiating') return { kind: 'conflict', message: 'Заказ уже вышел из этапа согласования' };
        if (!target || target.status !== 'open') return { kind: 'conflict', message: 'Открытого предложения кондитера нет — дождитесь нового предложения' };

        // Фиксация согласования: предложение accepted, остальные superseded, цена/условия — в заказ
        await c.query(`update public.order_proposals set status = 'accepted', decided_at = now() where id = $1`, [target.id]);
        await c.query(`update public.order_proposals set status = 'superseded' where order_id = $1 and status = 'open' and id <> $2`, [id, target.id]);
        const upd = await c.query<{ status: string }>(
          `update public.orders set status = 'confirmed', total_minor = $2, updated_at = now()
           where id = $1 and public.order_transition_allowed(status, 'confirmed') returning status`,
          [id, target.price_minor]
        );
        if ((upd.rowCount ?? 0) === 0) throw Object.assign(new Error('ORDER_STATE_CONFLICT'), { code: 'ORDER_STATE_CONFLICT' });
        // Snapshot условий в позиции заказа (kind=service) и в заявке
        await c.query(
          `update public.order_items set unit_price_minor = $2, total_minor = $2,
             config = config || $3::jsonb
           where order_id = $1 and kind = 'service'`,
          [id, target.price_minor, JSON.stringify({ agreed: true, proposal_id: target.id, agreed_terms: target.terms, agreed_lead: target.lead_note })]
        );
        await c.query(
          `update public.orders set service_request = coalesce(service_request, '{}'::jsonb) || $2::jsonb where id = $1`,
          [id, JSON.stringify({ agreed_price_minor: target.price_minor, agreed_terms: target.terms, agreed_lead: target.lead_note, agreed_message: target.message, agreed_at: new Date().toISOString() })]
        );
        await c.query(
          `insert into public.order_status_history(order_id, from_status, to_status, actor_id, note)
           values ($1, 'negotiating', 'confirmed', $2, $3)`,
          [id, user.id, `Условия подтверждены покупателем: ${target.price_minor / 100} ₽. ${target.lead_note ?? ''}`.trim()]
        );
        await c.query(
          `insert into public.outbox_events(event_type, payload) values ('order.status_changed', $1::jsonb)`,
          [JSON.stringify({ order_id: id, conditer_id: order.conditer_id, client_id: user.id, to_status: 'confirmed', order_title: order.title })]
        );
        await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id, meta) values ($1,'order.proposal_accept','order',$2,$3::jsonb)`,
          [user.id, id, JSON.stringify({ proposal_id: target.id, price_minor: target.price_minor })]);
        return { kind: 'ok', status: 'confirmed' };
      }

      // decline: предложение отклонено — заявка отменяется
      const alreadyCancelled = locked.status === 'cancelled';
      if (alreadyCancelled) return { kind: 'idempotent', status: 'cancelled' };
      if (locked.status !== 'negotiating') return { kind: 'conflict', message: 'Заказ уже вышел из этапа согласования' };
      if (target) await c.query(`update public.order_proposals set status = 'declined', decided_at = now() where id = $1`, [target.id]);
      const upd = await c.query<{ status: string }>(
        `update public.orders set status = 'cancelled', cancelled_at = now(), updated_at = now()
         where id = $1 and public.order_transition_allowed(status, 'cancelled') returning status`,
        [id]
      );
      if ((upd.rowCount ?? 0) === 0) throw Object.assign(new Error('ORDER_STATE_CONFLICT'), { code: 'ORDER_STATE_CONFLICT' });
      await c.query(
        `insert into public.order_status_history(order_id, from_status, to_status, actor_id, note)
         values ($1, 'negotiating', 'cancelled', $2, 'Покупатель отклонил предложенные условия')`,
        [id, user.id]
      );
      await c.query(
        `insert into public.outbox_events(event_type, payload) values ('order.status_changed', $1::jsonb)`,
        [JSON.stringify({ order_id: id, conditer_id: order.conditer_id, client_id: user.id, to_status: 'cancelled', order_title: order.title })]
      );
      await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id, meta) values ($1,'order.proposal_decline','order',$2,$3::jsonb)`,
        [user.id, id, JSON.stringify({ proposal_id: target?.id ?? null })]);
      return { kind: 'ok', status: 'cancelled' };
    });

    if (result.kind === 'not_found') return HTTP.notFound('Заказ не найден');
    if (result.kind === 'conflict') return HTTP.conflict(result.message ?? 'Конфликт состояния заказа', 'BAD_STATE');
    if (result.kind === 'idempotent') {
      return ok({ order_id: id, status: result.status, duplicated: true, message: 'Решение уже зафиксировано ранее (идемпотентный повтор)' });
    }
    return ok({
      order_id: id,
      status: result.status,
      message: body.action === 'accept'
        ? 'Условия подтверждены: цена и срок зафиксированы в заказе. Кондитер откроет этап оплаты.'
        : 'Предложение отклонено, заявка отменена.',
    }, { status: 201 });
  });
}
