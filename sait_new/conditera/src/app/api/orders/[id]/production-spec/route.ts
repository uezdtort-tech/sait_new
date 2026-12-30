// Производственная спецификация заказа: неизменяемый снимок (orders.production_spec),
// производственная инструкция (этапы с отметками) и изменения после согласования.
// Доступ: покупатель, кондитер-исполнитель, ответственный/участники организации-продавца
// с orders_view, администратор платформы. Клиентские проверки — только удобство (§9).
import { query, queryOne } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { isAdminScoped } from '@/lib/rbac';
import { conditerAccess } from '@/lib/org-access';

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(req, {}, async () => {
    const { id } = await params;
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();

    const order = await queryOne<{ id: string; client_id: string; conditer_id: string; org_id: string | null; status: string; order_number: string; total_minor: number; delivery_at: string | null; delivery_method: string; delivery_address: unknown; contact_name: string; contact_phone: string; production_spec: unknown; created_at: string }>(
      `select id, client_id, conditer_id, org_id, status, order_number, total_minor, delivery_at, delivery_method,
              delivery_address, contact_name, contact_phone, production_spec, created_at
       from public.orders where id = $1`,
      [id]
    );
    if (!order) return HTTP.notFound('Заказ не найден');

    const isClient = order.client_id === user.id;
    const sellerAccess = isClient ? null : await conditerAccess(order, user.id);
    if (!isClient && !sellerAccess && !isAdminScoped(user)) {
      return HTTP.forbidden('Нет доступа к заказу');
    }

    const spec = order.production_spec && typeof order.production_spec === 'object' && Object.keys(order.production_spec as object).length > 0
      ? order.production_spec
      : null;

    const stageRows = await query(
      `select id, rev, n, title, minutes, recipe_title, source, done_at, done_by,
              (select display_name from public.profiles p where p.id = s.done_by) as done_by_name
       from public.order_production_stages s where order_id = $1 order by rev, n`,
      [id]
    );

    const revisionRows = await query(
      `select r.id, r.rev, r.kind, r.reason, r.changes, r.full_tech, r.status, r.created_at, r.decided_at,
              pr.display_name as proposed_by_name, r.proposed_by_role,
              (select display_name from public.profiles p2 where p2.id = r.decided_by) as decided_by_name
       from public.order_spec_revisions r
       join public.profiles pr on pr.id = r.proposed_by
       where r.order_id = $1 order by r.rev desc limit 20`,
      [id]
    );

    return ok({
      order: {
        id: order.id,
        order_number: order.order_number,
        status: order.status,
        total_minor: Number(order.total_minor),
        delivery_at: order.delivery_at,
        delivery_method: order.delivery_method,
        delivery_address: order.delivery_address,
        created_at: order.created_at,
        my_role: isClient ? 'client' : 'seller',
        can_work: Boolean(sellerAccess), // сторона продавца с orders_act — отмечает этапы
      },
      spec,
      stages: stageRows,
      revisions: revisionRows,
    });
  });
}
