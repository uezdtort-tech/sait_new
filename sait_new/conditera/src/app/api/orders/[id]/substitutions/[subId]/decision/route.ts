// Решение покупателя по замене ингредиента (ТЗ §10): аллергенные замены одобряет
// ТОЛЬКО покупатель (кондитер сам себе одобрить не может — сервер проверяет сторону).
// approve → статус applied + запись в историю производства + уведомление; decline → declined.
import { withTransaction, queryOne } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok, ApiFailure } from '@/lib/http';
import { logAudit } from '@/lib/rbac';
import { loadOrder } from '@/lib/production-orders';

export async function POST(req: Request, { params }: { params: Promise<{ id: string; subId: string }> }) {
  return apiHandler(req, { mutate: true }, async () => {
    const { id, subId } = await params;
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const order = await loadOrder(id);
    if (!order) return HTTP.notFound('Заказ не найден');
    // Решение принимает только покупатель (автор заказа)
    if (order.client_id !== user.id) {
      return HTTP.forbidden('Решение по аллергенной замене принимает покупатель', 'WRONG_PARTY');
    }
    const body = (await req.json().catch(() => null)) as { action?: 'approve' | 'decline' } | null;
    if (body?.action !== 'approve' && body?.action !== 'decline') return HTTP.badRequest('action: approve | decline');

    const result = await withTransaction(async (c) => {
      const sub = (await c.query<{ id: string; status: string; requires_client: boolean; from_name: string; to_name: string; allergen_delta: string[] }>(
        `select s.id, s.status, s.requires_client, fi.name as from_name, ti.name as to_name, s.allergen_delta
         from public.order_substitutions s
         join public.ingredients fi on fi.id = s.from_ingredient_id
         join public.ingredients ti on ti.id = s.to_ingredient_id
         where s.id = $1 and s.order_id = $2 for update`,
        [subId, id]
      )).rows[0];
      if (!sub) throw new ApiFailure(404, 'SUBSTITUTION_NOT_FOUND', 'Замена не найдена');
      if (!sub.requires_client) throw new ApiFailure(409, 'NOT_REQUIRED', 'Замена не требует согласования покупателя');
      if (sub.status !== 'proposed') throw new ApiFailure(409, 'SUBSTITUTION_DONE', 'Замена уже обработана');

      const newStatus = body!.action === 'approve' ? 'applied' : 'declined';
      await c.query(
        `update public.order_substitutions set status = $2, decided_by = $3, decided_at = now() where id = $1`,
        [sub.id, newStatus, user.id]
      );
      await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id, meta) values ($1,'order.substitution_decision','order',$2,$3::jsonb)`,
        [user.id, id, JSON.stringify({ substitution_id: sub.id, action: body!.action })]);
      if (newStatus === 'applied') {
        await c.query(
          `insert into public.production_stage_log(order_id, actor_id, action, payload)
           values ($1,$2,'substitution',$3::jsonb)`,
          [id, user.id, JSON.stringify({ from: sub.from_name, to: sub.to_name, allergen_delta: sub.allergen_delta, approved_by: 'client' })]
        );
        await c.query(`insert into public.outbox_events(event_type, payload) values ('order.substitution_applied', $1::jsonb)`,
          [JSON.stringify({ order_id: id, from: sub.from_name, to: sub.to_name, allergen_delta: sub.allergen_delta, client_id: order.client_id })]);
      }
      return { status: newStatus };
    });
    await logAudit(user.id, 'order.substitution_decision', 'order', id, { substitution_id: subId, action: body!.action });
    return ok({
      status: (result as { status: string }).status,
      message: (result as { status: string }).status === 'applied'
        ? 'Замена согласована и применена в производстве'
        : 'Замена отклонена — кондитер продолжит по согласованной спецификации',
    });
  });
}
