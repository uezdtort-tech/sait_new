// Потребность в закупке (ТЗ §7): свод по всем активным заказам продавца — какие
// ингредиенты нужны, сколько есть, сколько зарезервировано, сколько доступно, сколько
// докупить; группировка по ингредиентам и поставщикам. Общая потребность нескольких
// заказов агрегируется БЕЗ двойного учёта резервов (резерв вычитается один раз).
// Автоматические заказы поставщикам не создаются — список для ручного подтверждения.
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
      return HTTP.forbidden('Потребность в закупке доступна исполнителям');
    }
    const url = new URL(req.url);
    const orgId = url.searchParams.get('org_id');

    return withTransaction(async (c) => {
      const scope = await resolveOwnerScope(c, { id: user.id, isPlatformAdmin: isAdminScoped(user) }, orgId);
      if (!scope) return HTTP.forbidden('Нет активного участия в организации');

      const ownerSql = scope.owner_scope === 'org'
        ? `o.org_id = $1 and o.status in ('new','payment_confirmed','in_progress')`
        : `o.conditer_id = $1 and o.org_id is null and o.status in ('new','payment_confirmed','in_progress')`;
      const stockJoin = scope.owner_scope === 'org'
        ? `st.owner_scope = 'org' and st.org_id = $1`
        : `st.owner_scope = 'user' and st.owner_user_id = $1`;

      const rows = (await c.query(
        `with active_orders as (
           select o.id, o.order_number, o.production_spec
           from public.orders o
           where ${ownerSql} and o.production_spec <> '{}'::jsonb
         ),
         req as (
           select ao.id as order_id, ao.order_number, m.ingredient_id,
                  sum(m.qty * ((b->>'factor')::numeric)) as required
           from active_orders ao
           join jsonb_array_elements(ao.production_spec->'tech'->'recipes') b on true
           join public.recipe_ingredient_map m on m.recipe_id = (b->>'recipe_id')::uuid and m.is_mappable
           group by ao.id, ao.order_number, m.ingredient_id
         ),
         resv as (
           select r.ingredient_id, sum(r.qty_base - r.consumed_base) as reserved
           from public.order_reservations r
           where r.status = 'active' and r.order_id in (select id from active_orders)
           group by r.ingredient_id
         ),
         agg as (
           select i.id as ingredient_id, i.name, i.category, i.base_unit, i.purchase_unit,
                  i.purchase_factor::float8 as purchase_factor,
                  coalesce(op.price_minor, i.price_minor) as price_minor,
                  i.price_at,
                  s.name as supplier_name, s.id as supplier_id,
                  sum(r.required) as total_required,
                  max(coalesce(v.reserved, 0)) as total_reserved,
                  max(coalesce(st.physical_base - st.reserved_base, 0)) as available,
                  json_agg(distinct jsonb_build_object('order_id', r.order_id, 'order_number', r.order_number)) as orders
           from req r
           join public.ingredients i on i.id = r.ingredient_id
           left join public.suppliers s on s.id = i.supplier_id
           left join resv v on v.ingredient_id = r.ingredient_id
           left join public.ingredient_stock st on st.ingredient_id = r.ingredient_id and ${stockJoin}
           left join lateral (
             select p.price_minor from public.ingredient_prices p
             where p.ingredient_id = i.id and p.owner_scope = $2
               and (${scope.owner_scope === 'org' ? 'p.org_id = $1::uuid' : 'p.owner_user_id = $1::uuid'})
             order by p.effective_from desc limit 1
           ) op on true
           group by i.id, i.name, i.category, i.base_unit, i.purchase_unit, i.purchase_factor, i.price_minor, i.price_at, s.name, s.id, op.price_minor
         )
         select *,
                greatest(0, total_required - total_reserved
                         - greatest(0, available - total_reserved))::float8 as to_buy,
                greatest(0, total_required - total_reserved
                         - greatest(0, available - total_reserved)) * coalesce(price_minor, 0) / purchase_factor as est_cost_minor
         from agg
         where total_required - total_reserved - greatest(0, available - total_reserved) > 0
         order by name`,
        [scope.owner_scope === 'org' ? scope.org_id : scope.owner_user_id, scope.owner_scope]
      )).rows as Record<string, unknown>[];

      // группировка по поставщикам (§7: список потребности с группировкой по ингредиентам и поставщикам)
      const bySupplier = new Map<string, { supplier_id: string | null; supplier_name: string; items: Record<string, unknown>[] }>();
      for (const r of rows) {
        const key = String(r.supplier_id ?? 'no-supplier');
        const bucket = bySupplier.get(key) ?? { supplier_id: (r.supplier_id as string | null) ?? null, supplier_name: String(r.supplier_name ?? 'Поставщик не назначен'), items: [] as Record<string, unknown>[] };
        bucket.items.push(r);
        bySupplier.set(key, bucket);
      }

      return ok({
        scope,
        items: rows,
        suppliers: [...bySupplier.values()],
        summary: {
          positions: rows.length,
          estimated_cost_minor: rows.reduce((acc, r) => acc + Math.round(Number(r.est_cost_minor ?? 0)), 0),
        },
      });
    });
  });
}
