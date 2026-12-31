// Задачи исполнителя (ТЗ §8, §12): только назначенные ему заказы с производственной
// спецификацией (или заказы частного кондитера без организации). Руководитель видит
// распределение через /api/production/plan; исполнитель — только своё.
import { withTransaction } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { hasRole } from '@/lib/rbac';

const WORKSHOP_ROLES = ['conditer', 'studio', 'admin', 'super_admin'];

export async function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    if (!WORKSHOP_ROLES.some((r) => hasRole(user, r))) return HTTP.forbidden('Доступно исполнителям');
    const url = new URL(req.url);
    const orgId = url.searchParams.get('org_id');

    return withTransaction(async (c) => {
      const params: unknown[] = [user.id];
      let orgCond = '';
      if (orgId) {
        const role = (await c.query<{ role: string | null }>(`select public.org_member_role($1::uuid,$2::uuid) as role`, [orgId, user.id])).rows[0]?.role ?? null;
        if (!role) return HTTP.forbidden('Нет доступа к организации');
        params.push(orgId);
        orgCond = ` and o.org_id = $${params.length}`;
      }
      const rows = (await c.query(
        `select o.id, o.order_number, o.status, o.production_date, o.delivery_at,
                cl.display_name as client_name, o.total_minor::float8 as total_minor,
                (select count(*)::int from public.order_production_stages s where s.order_id = o.id and s.rev = 0) as stages_total,
                (select count(*)::int from public.order_production_stages s where s.order_id = o.id and s.rev = 0 and s.done_at is not null) as stages_done,
                (select count(*)::int from public.order_production_stages s
                  where s.order_id = o.id and s.rev = 0 and s.done_at is null and s.assignee_id = $1) as my_open_stages,
                exists (select 1 from public.order_reservations r where r.order_id = o.id and r.status = 'active') as has_reservations
         from public.orders o
         join public.profiles cl on cl.id = o.client_id
         where (o.assigned_user_id = $1
                or (o.conditer_id = $1 and o.org_id is null))${orgCond}
           and o.status in ('new', 'payment_confirmed', 'in_progress')
           and o.production_spec <> '{}'::jsonb
         order by coalesce(o.production_date, (o.delivery_at)::date) nulls last, o.created_at desc
         limit 100`,
        params
      )).rows;
      return ok({ tasks: rows });
    });
  });
}
