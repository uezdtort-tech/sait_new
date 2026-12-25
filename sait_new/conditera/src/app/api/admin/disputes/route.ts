// Список открытых споров для административной панели
import { query } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { can } from '@/lib/rbac';

export async function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    if (!can(user, 'admin.panel')) return HTTP.forbidden('Доступно администратору');
    const status = new URL(req.url).searchParams.get('status') || 'open';
    const disputes = await query(
      `select d.id, d.order_id, d.prev_status, d.category, d.reason, d.status, d.resolution,
              d.created_at, d.opened_by, op.display_name as opened_by_name,
              o.order_number, o.total_minor, o.status as order_status,
              oc.display_name as client_name, od.display_name as conditer_name
       from public.order_disputes d
       join public.orders o on o.id = d.order_id
       join public.profiles op on op.id = d.opened_by
       join public.profiles oc on oc.id = o.client_id
       join public.profiles od on od.id = o.conditer_id
       where ($1 = 'all' or d.status = $1)
       order by d.created_at desc
       limit 100`,
      [status]
    );
    return ok({ disputes });
  });
}
