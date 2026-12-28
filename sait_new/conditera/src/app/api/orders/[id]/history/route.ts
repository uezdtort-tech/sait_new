// §4/§5: история действий по заказу с фактическим исполнителем каждого перехода
// (order_status_history.actor_id). Видят стороны заказа и участники организации-продавца
// с orders_view; наблюдатель — без права изменения, но с правом просмотра истории.
import { query, queryOne } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { conditerViewAccess } from '@/lib/org-access';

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
    const isClient = order.client_id === user.id;
    const viewAccess = isClient ? ('owner' as const) : await conditerViewAccess(order, user.id);
    if (!viewAccess && order.conditer_id !== user.id) return HTTP.forbidden('Доступ только для участников заказа', 'WRONG_PARTY');

    const history = await query(
      `select h.from_status, h.to_status, h.note, h.created_at,
              h.actor_id,
              coalesce(actor.display_name, 'Система') as actor_name
         from public.order_status_history h
         left join public.profiles actor on actor.id = h.actor_id
        where h.order_id = $1
        order by h.created_at asc`,
      [id]
    );
    return ok({ history });
  });
}
