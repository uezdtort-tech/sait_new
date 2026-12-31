// Потребность в закупке (ТЗ §9): свод по активным заказам продавца — какие ингредиенты
// нужны, сколько есть, зарезервировано, доступно, заказано у поставщиков (открытые
// закупочные документы), ожидается в пути, дефицит ПОСЛЕ учёта ожидаемых поставок;
// предложения поставщиков (цена/срок/минимальная партия) и предупреждение о риске
// несвоевременного поступления к дате производства. Общая потребность нескольких
// заказов агрегируется без двойного учёта резервов. Автоматических заказов нет —
// список для ручного формирования закупочного документа (§3).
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
      const scopeId = scope.owner_scope === 'org' ? scope.org_id : scope.owner_user_id;

      const rows = (await c.query(
        `with active_orders as (
           select o.id, o.order_number, o.production_spec, o.production_date
           from public.orders o
           where ${ownerSql} and o.production_spec <> '{}'::jsonb
         ),
         req as (
           select ao.id as order_id, ao.order_number, ao.production_date, m.ingredient_id,
                  sum(m.qty * ((b->>'factor')::numeric)) as required
           from active_orders ao
           join jsonb_array_elements(ao.production_spec->'tech'->'recipes') b on true
           join public.recipe_ingredient_map m on m.recipe_id = (b->>'recipe_id')::uuid and m.is_mappable
           group by ao.id, ao.order_number, ao.production_date, m.ingredient_id
         ),
         resv as (
           select r.ingredient_id, sum(r.qty_base - r.consumed_base) as reserved
           from public.order_reservations r
           where r.status = 'active' and r.order_id in (select id from active_orders)
           group by r.ingredient_id
         ),
         ordered as (
           -- открытые закупочные документы (не отменены, не получены): уже заказано у поставщиков
           select poi.ingredient_id, sum(poi.qty_base) as qty
           from public.purchase_order_items poi
           join public.purchase_orders po on po.id = poi.po_id
           where po.status in ('draft','prepared','approved','sent','confirmed','partially_received')
             and ${scope.owner_scope === 'org' ? "po.owner_scope = 'org' and po.org_id = $1" : "po.owner_scope = 'user' and po.owner_user_id = $1"}
           group by poi.ingredient_id
         ),
         incoming as (
           -- ожидаемые поступления: отправлен/подтверждён/частично получен
           select poi.ingredient_id, sum(poi.qty_base) as qty
           from public.purchase_order_items poi
           join public.purchase_orders po on po.id = poi.po_id
           where po.status in ('sent','confirmed','partially_received')
             and ${scope.owner_scope === 'org' ? "po.owner_scope = 'org' and po.org_id = $1" : "po.owner_scope = 'user' and po.owner_user_id = $1"}
           group by poi.ingredient_id
         ),
         agg as (
           select i.id as ingredient_id, i.name, i.category, i.base_unit, i.purchase_unit,
                  i.purchase_factor::float8 as purchase_factor,
                  coalesce(op.price_minor, i.price_minor) as price_minor,
                  i.price_at,
                  s.name as supplier_name, s.id as supplier_id,
                  sum(r.required) as total_required,
                  min(r.production_date) as earliest_production_date,
                  json_agg(distinct jsonb_build_object('order_id', r.order_id, 'order_number', r.order_number, 'production_date', r.production_date)) as orders,
                  max(coalesce(v.reserved, 0)) as total_reserved,
                  max(coalesce(st.physical_base - st.reserved_base, 0)) as available,
                  max(coalesce(ord.qty, 0)) as on_order,
                  max(coalesce(inc.qty, 0)) as incoming
           from req r
           join public.ingredients i on i.id = r.ingredient_id
           left join public.suppliers s on s.id = i.supplier_id
           left join resv v on v.ingredient_id = r.ingredient_id
           left join ordered ord on ord.ingredient_id = r.ingredient_id
           left join incoming inc on inc.ingredient_id = r.ingredient_id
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
                -- дефицит после учёта доступного остатка, резервов и заказанного у поставщиков
                greatest(0, total_required - total_reserved
                         - greatest(0, available - total_reserved) - on_order)::float8 as to_buy,
                greatest(0, total_required - total_reserved
                         - greatest(0, available - total_reserved) - on_order) * coalesce(price_minor, 0) / purchase_factor as est_cost_minor,
                (total_required - total_reserved - greatest(0, available - total_reserved) - on_order > 0)::bool as needs_purchase
         from agg
         where total_required - total_reserved - greatest(0, available - total_reserved) - on_order > 0
         order by name`,
        [scopeId, scope.owner_scope]
      )).rows as Record<string, unknown>[];

      // предложения поставщиков и предупреждение о риске (§9: не только минимальная цена —
      // срок поставки, минимальная партия и актуальность цены)
      for (const row of rows) {
        const ingId = String(row.ingredient_id);
        const earliest = row.earliest_production_date ? new Date(String(row.earliest_production_date)) : null;
        const supOptions = (await c.query(
          `select s.id as supplier_id, s.name as supplier_name, s.lead_days_min, s.lead_days_max,
                  si.id as supplier_item_id, si.article, si.price_minor, si.lead_days,
                  si.min_lot_qty::float8 as min_lot_qty, si.purchase_unit, si.purchase_factor::float8 as purchase_factor,
                  si.updated_at as price_updated_at
           from public.supplier_items si
           join public.suppliers s on s.id = si.supplier_id
           where si.ingredient_id = $1 and si.is_active and s.is_active
             and ${scope.owner_scope === 'org' ? 's.org_id = $2' : 's.owner_user_id = $2'}
           order by (si.price_minor is null) asc, si.price_minor asc nulls last,
                    (si.lead_days is null) asc, si.lead_days asc nulls last
           limit 4`,
          [ingId, scopeId]
        )).rows as Record<string, unknown>[];
        for (const opt of supOptions) {
          const lead = Number(opt.lead_days ?? opt.lead_days_max ?? NaN);
          opt.risk_late = Number.isFinite(lead) && earliest
            ? new Date(Date.now() + lead * 86_400_000) > earliest
            : null;
        }
        row.supplier_options = supOptions;
        // риск по текущему поставщику позиции (если выбран)
        const leadMin = row.earliest_production_date
          ? (await c.query<{ lead: number | null }>(
              `select lead_days_max as lead from public.suppliers where id = $1`,
              [row.supplier_id ?? '']
            )).rows[0]?.lead ?? null : null;
        row.risk_late = earliest && leadMin != null
          ? new Date(Date.now() + leadMin * 86_400_000) > earliest
          : null;
        row.earliest_production_date = row.earliest_production_date ?? null;
      }

      // группировка по поставщикам (§9: список потребности с группировкой)
      const bySupplier = new Map<string, { supplier_id: string | null; supplier_name: string; items: Record<string, unknown>[] }>();
      for (const r of rows) {
        const key = String(r.supplier_id ?? 'no-supplier');
        const bucket = bySupplier.get(key) ?? {
          supplier_id: (r.supplier_id as string | null) ?? null,
          supplier_name: String(r.supplier_name ?? 'Поставщик не назначен'),
          items: [],
        };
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
          on_order_minor: 0,
          at_risk: rows.filter((r) => r.risk_late === true || (Array.isArray(r.supplier_options) && (r.supplier_options as Record<string, unknown>[]).some((o) => o.risk_late === true))).length,
        },
      });
    });
  });
}
