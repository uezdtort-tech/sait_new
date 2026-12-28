// Открытие спора по заказу — любая из сторон. Спор виден и клиенту, и исполнителю.
// Атомарность: переход заказа → disputed одним guard'ом (order_transition_allowed), без двойного открытия.
import { withTransaction, queryOne, query } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { can, logAudit } from '@/lib/rbac';
import { conditerAccess, conditerViewAccess } from '@/lib/org-access';

const OPENABLE_FROM = new Set(['payment_confirmed', 'in_progress', 'ready', 'delivering', 'completed']);

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return apiHandler(req, { mutate: true, rate: { key: 'dispute-open', limit: 10, windowMs: 60_000 } }, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const { id } = await ctx.params;
    const body = (await req.json().catch(() => null)) as { category?: string; reason?: string } | null;
    const category = ['quality', 'timing', 'amount', 'communication', 'other'].includes(body?.category ?? '') ? body!.category! : 'other';
    const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
    if (reason.length < 10) return HTTP.badRequest('Опишите проблему подробнее (минимум 10 символов)');

    const order = await queryOne<{ id: string; client_id: string; conditer_id: string; org_id: string | null; status: string }>(
      `select id, client_id, conditer_id, org_id, status from public.orders where id = $1`,
      [id]
    );
    if (!order) return HTTP.notFound('Заказ не найден');
    // Стороны заказа или участник организации-продавца с orders_act (§3, §6)
    const isClient = order.client_id === user.id;
    const sellerAccess = isClient ? null : await conditerAccess(order, user.id);
    if (!isClient && !sellerAccess) {
      return HTTP.forbidden('Спор может открыть только участник заказа', 'WRONG_PARTY');
    }
    if (!OPENABLE_FROM.has(order.status)) {
      return HTTP.conflict('Спор доступен после подтверждения оплаты', 'ORDER_STATE_CONFLICT', { current_state: order.status });
    }

    const existing = await queryOne<{ id: string }>(
      `select id from public.order_disputes where order_id = $1 and status = 'open'`,
      [id]
    );
    if (existing) {
      return HTTP.conflict('Спор по этому заказу уже открыт', 'DISPUTE_ALREADY_OPEN', { dispute_id: existing.id });
    }

    const dispute = await withTransaction(async (c) => {
      const res = await c.query<{ id: string }>(
        `insert into public.order_disputes(order_id, opened_by, prev_status, category, reason)
         values ($1, $2, $3, $4, $5)
         returning id`,
        [id, user.id, order.status, category, reason.slice(0, 2000)]
      );
      const disputeId = res.rows[0]!.id;
      await c.query(
        `update public.orders set status = 'disputed', updated_at = now()
         where id = $1 and public.order_transition_allowed(status, 'disputed')
         returning id`,
        [id]
      );
      await c.query(
        `update public.direct_settlements set status = 'disputed', updated_at = now()
         where order_id = $1 and status in ('reported', 'confirmed')`,
        [id]
      );
      await c.query(
        `insert into public.order_status_history(order_id, from_status, to_status, actor_id, note)
         values ($1, $2, 'disputed', $3, $4)`,
        [id, order.status, user.id, `Открыт спор (${category})`]
      );
      await c.query(
        `insert into public.outbox_events(event_type, payload) values ('order.disputed', $1::jsonb)`,
        [JSON.stringify({ order_id: id, dispute_id: disputeId, client_id: order.client_id, conditer_id: order.conditer_id, opened_by: user.id })]
      );
      return disputeId;
    });
    await logAudit(user.id, 'order.dispute_open', 'order', id, { dispute_id: dispute, category });
    return ok({ dispute_id: dispute, order_status: 'disputed', message: 'Спор открыт. Заказ передан на рассмотрение администратору.' }, { status: 201 });
  });
}

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const { id } = await ctx.params;
    const order = await queryOne<{ client_id: string; conditer_id: string; org_id: string | null }>(
      `select client_id, conditer_id, org_id from public.orders where id = $1`,
      [id]
    );
    if (!order) return HTTP.notFound('Заказ не найден');
    // Участник организации-продавца видит спор по своим полномочиям (наблюдатель — тоже, §3)
    const orgViewer = order.org_id ? await conditerViewAccess(order, user.id) : null;
    if (order.client_id !== user.id && order.conditer_id !== user.id && !orgViewer && !can(user, 'admin.panel')) {
      return HTTP.forbidden('Доступ только для участников заказа', 'WRONG_PARTY');
    }
    const disputes = await query(
      `select id, opened_by, prev_status, category, reason, status, resolution, resolved_by, resolved_at, created_at
       from public.order_disputes where order_id = $1 order by created_at desc`,
      [id]
    );
    return ok({ disputes });
  });
}
