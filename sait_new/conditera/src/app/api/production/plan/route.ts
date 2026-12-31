// Производственный план мастерской (ТЗ §8): все принятые заказы продавца с
// производственной спецификацией — очередь, даты производства, исполнители, прогресс
// этапов, признак ожидания закупки. Представления: список (по датам) + интервальный
// срез для календаря + фильтры «ожидает закупки» / «готов к производству».
// Дублирующая машина статусов не создаётся: статусы и переходы — существующие
// (orders.status / order_transition_allowed). Потребность в закупке считается из
// снимка спецификации через карту рецептур, минус активные резервы и доступный остаток.
import { withTransaction } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { hasRole, isAdminScoped } from '@/lib/rbac';
import { resolveOwnerScope } from '@/lib/warehouse';

const WORKSHOP_ROLES = ['conditer', 'studio', 'admin', 'super_admin'];

export async function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    if (!WORKSHOP_ROLES.some((r) => hasRole(user, r)) && !isAdminScoped(user)) {
      return HTTP.forbidden('Производственный план доступен исполнителям');
    }
    const url = new URL(req.url);
    const from = url.searchParams.get('from');
    const to = url.searchParams.get('to');
    const orgId = url.searchParams.get('org_id');
    const view = url.searchParams.get('view') ?? 'all'; // all | waiting_purchase | ready_to_produce

    return withTransaction(async (c) => {
      const scope = await resolveOwnerScope(c, { id: user.id, isPlatformAdmin: isAdminScoped(user) }, orgId);
      if (!scope) return HTTP.forbidden('Нет активного участия в организации');

      const params: unknown[] = [];
      let ownerSql: string;
      if (scope.owner_scope === 'org') {
        params.push(scope.org_id);
        ownerSql = `(o.org_id = $${params.length})`;
      } else {
        params.push(user.id);
        ownerSql = `(o.conditer_id = $${params.length})`;
      }
      let dateSql = '';
      if (from && to && /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to)) {
        params.push(from, to);
        dateSql = ` and (coalesce(o.production_date, (o.delivery_at)::date) between $${params.length - 1} and $${params.length})`;
      }

      // Общая CTE-часть расчёта закупочной потребности по заказам выборки
      const buyCte = `
        with plan_orders as (
          select o.id, o.order_number, o.status, o.total_minor, o.production_date, o.delivery_at,
                 o.assigned_user_id, o.org_id, o.conditer_id, o.created_at, o.production_spec,
                 ap.display_name as assigned_name, cl.display_name as client_name
          from public.orders o
          join public.profiles cl on cl.id = o.client_id
          left join public.profiles ap on ap.id = o.assigned_user_id
          where ${ownerSql}
            and o.status in ('new', 'awaiting_payment', 'payment_reported', 'payment_confirmed', 'in_progress')
            and o.production_spec <> '{}'::jsonb${dateSql}
          order by coalesce(o.production_date, (o.delivery_at)::date) nulls last, o.created_at desc
          limit 200
        ),
        req as (
          select po.id as order_id, m.ingredient_id,
                 sum(m.qty * ((b->>'factor')::numeric)) as required
          from plan_orders po
          join jsonb_array_elements(po.production_spec->'tech'->'recipes') b on true
          join public.recipe_ingredient_map m on m.recipe_id = (b->>'recipe_id')::uuid and m.is_mappable
          group by po.id, m.ingredient_id
        ),
        resv as (
          select r.order_id, r.ingredient_id, sum(r.qty_base - r.consumed_base) as reserved
          from public.order_reservations r
          where r.status = 'active' and r.order_id in (select id from plan_orders)
          group by r.order_id, r.ingredient_id
        ),
        buy as (
          select r.order_id, r.ingredient_id, i.name,
                 r.required,
                 coalesce(v.reserved, 0) as reserved,
                 coalesce(st.physical_base - st.reserved_base, 0) as available,
                 greatest(0, r.required - coalesce(v.reserved, 0)
                          - greatest(0, coalesce(st.physical_base - st.reserved_base, 0) - coalesce(v.reserved, 0))) as to_buy
          from req r
          join plan_orders po on po.id = r.order_id
          join public.ingredients i on i.id = r.ingredient_id
          left join resv v on v.order_id = r.order_id and v.ingredient_id = r.ingredient_id
          left join public.ingredient_stock st on st.ingredient_id = r.ingredient_id
            and ((po.org_id is not null and st.owner_scope = 'org' and st.org_id = po.org_id)
              or (po.org_id is null and st.owner_scope = 'user' and st.owner_user_id = po.conditer_id))
        )`;

      const rows = (await c.query(
        `${buyCte}
         select po.id, po.order_number, po.status, po.total_minor::float8 as total_minor,
                po.production_date, po.delivery_at, po.assigned_user_id, po.assigned_name, po.client_name,
                po.created_at,
                (select count(*)::int from public.order_production_stages s where s.order_id = po.id and s.rev = 0) as stages_total,
                (select count(*)::int from public.order_production_stages s where s.order_id = po.id and s.rev = 0 and s.done_at is not null) as stages_done,
                (select coalesce(json_agg(json_build_object('ingredient_id', r.ingredient_id, 'name', i.name,
                                                            'reserved', (r.qty_base - r.consumed_base)::float8)
                                  order by i.name), '[]'::json)
                 from public.order_reservations r join public.ingredients i on i.id = r.ingredient_id
                 where r.order_id = po.id and r.status = 'active') as reservations,
                (select coalesce(json_agg(json_build_object('ingredient_id', b.ingredient_id, 'name', b.name,
                                                            'required', b.required::float8, 'reserved', b.reserved::float8,
                                                            'available', b.available::float8, 'to_buy', b.to_buy::float8)
                                  order by b.name), '[]'::json)
                 from buy b where b.order_id = po.id and b.to_buy > 0) as to_buy
         from plan_orders po
         order by coalesce(po.production_date, (po.delivery_at)::date) nulls last, po.created_at desc`,
        params
      )).rows as Record<string, unknown>[];

      const toBuyCount = (r: Record<string, unknown>) => (Array.isArray(r.to_buy) ? r.to_buy.length : 0);
      let filtered = rows;
      if (view === 'waiting_purchase') filtered = rows.filter((r) => toBuyCount(r) > 0);
      if (view === 'ready_to_produce') filtered = rows.filter((r) => toBuyCount(r) === 0);

      return ok({
        scope,
        orders: filtered,
        summary: {
          total: rows.length,
          waiting_purchase: rows.filter((r) => toBuyCount(r) > 0).length,
          ready_to_produce: rows.filter((r) => toBuyCount(r) === 0).length,
          in_progress: rows.filter((r) => r.status === 'in_progress').length,
        },
      });
    });
  });
}
