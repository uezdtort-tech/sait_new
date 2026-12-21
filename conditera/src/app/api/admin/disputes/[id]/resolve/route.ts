// Разрешение спора — только администратор. Три исхода: в пользу покупателя (отмена),
// в пользу исполнителя (завершение), продолжение заказа (возврат к производству).
// Переход статуса — атомарный guard, одно разрешение на спор.
import { withTransaction, queryOne } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { can, logAudit } from '@/lib/rbac';

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return apiHandler(req, { mutate: true }, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    if (!can(user, 'admin.panel')) return HTTP.forbidden('Разрешение споров доступно администратору');
    const { id } = await ctx.params;
    const body = (await req.json().catch(() => null)) as { action?: string; resolution?: string } | null;
    const action = body?.action ?? '';
    if (!['favor_client', 'favor_conditer', 'resume'].includes(action)) {
      return HTTP.badRequest('Действие: favor_client | favor_conditer | resume');
    }
    const resolution = typeof body?.resolution === 'string' ? body.resolution.trim().slice(0, 2000) : '';
    if (resolution.length < 5) return HTTP.badRequest('Укажите решение спора (минимум 5 символов)');

    const dispute = await queryOne<{ id: string; order_id: string; prev_status: string; status: string }>(
      `select id, order_id, prev_status, status from public.order_disputes where id = $1`,
      [id]
    );
    if (!dispute) return HTTP.notFound('Спор не найден');
    if (dispute.status !== 'open') return HTTP.conflict('Спор уже разрешён', 'DISPUTE_ALREADY_RESOLVED');

    const target = action === 'favor_client' ? 'cancelled' : action === 'favor_conditer' ? 'completed' : 'in_progress';
    if (!['cancelled', 'completed', 'in_progress'].includes(dispute.prev_status) || target === dispute.prev_status) {
      // resume разрешён только если заказ до спора был в производстве
      if (action === 'resume') {
        return HTTP.conflict('Продолжение доступно, если заказ был в производстве до спора', 'RESUME_NOT_ALLOWED');
      }
    }

    await withTransaction(async (c) => {
      const res = await c.query(
        `update public.order_disputes
         set status = 'resolved', resolution = $2, resolved_by = $3, resolved_at = now(), updated_at = now()
         where id = $1 and status = 'open'
         returning id`,
        [id, `${action}: ${resolution}`, user.id]
      );
      if (!res.rows[0]) throw Object.assign(new Error('DISPUTE_RESOLVED_CONCURRENTLY'), { code: 'DISPUTE_RESOLVED' });
      await c.query(
        `update public.orders set status = $2, updated_at = now()
         where id = $1 and status = 'disputed' and public.order_transition_allowed('disputed', $2)
         returning id`,
        [dispute.order_id, target]
      );
      await c.query(
        `update public.direct_settlements set status = case when $2 in ('completed') then 'confirmed' when $2 in ('cancelled') then status else status end, updated_at = now()
         where order_id = $1`,
        [dispute.order_id, target]
      );
      await c.query(
        `insert into public.order_status_history(order_id, from_status, to_status, actor_id, note)
         values ($1, 'disputed', $2, $3, $4)`,
        [dispute.order_id, target, user.id, `Спор решён администратором (${action})`]
      );
      await c.query(
        `insert into public.outbox_events(event_type, payload) values ('dispute.resolved', $1::jsonb)`,
        [JSON.stringify({ dispute_id: id, order_id: dispute.order_id, action, resolved_by: user.id })]
      );
    });
    await logAudit(user.id, 'dispute.resolve', 'dispute', id, { action, order_id: dispute.order_id });
    return ok({ dispute_id: id, order_id: dispute.order_id, order_status: target, action });
  });
}
