// Прослеживаемость (ТЗ §6): происхождение готового изделия и партии.
// ?order_id= — какие партии/поставщики/закупки стоят за фактическим списанием заказа,
// кто выполнял операции, когда изготовлено, какие замены применялись.
// ?batch_id= — все заказы, затронутые конкретной партией.
// История сохраняется после закрытия заказа (журнал append-only, изменения задним числом исключены).
import { withTransaction } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { isAdminScoped } from '@/lib/rbac';
import { conditerViewAccess } from '@/lib/org-access';
import { procurementAccess } from '@/lib/procurement';

export async function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const url = new URL(req.url);
    const orderId = url.searchParams.get('order_id');
    const batchId = url.searchParams.get('batch_id');

    return withTransaction(async (c) => {
      if (orderId) {
        // доступ стороны продавца (включая наблюдателя) или закупочный доступ
        const order = (await c.query<{ conditer_id: string; org_id: string | null; order_number: string; status: string }>(
          `select conditer_id, org_id, order_number, status::text as status from public.orders where id = $1`,
          [orderId]
        )).rows[0];
        if (!order) return HTTP.notFound('Заказ не найден');
        const sellerAccess = await conditerViewAccess(order, user.id);
        if (!sellerAccess) {
          const access = await procurementAccess(c, { id: user.id, roles: user.roles, isPlatformAdmin: isAdminScoped(user) }, order.org_id);
          if (!access || !access.canActProcurement) return HTTP.forbidden('Нет доступа к заказу');
        }

        const batches = (await c.query(
          `select wo.id as op_id, wo.op, wo.qty_base::float8 as qty_base, wo.created_at,
                  wo.stage_id, st.title as stage_title, st.n as stage_n,
                  b.id as batch_id, b.batch_no, b.expires_at, b.unit_price_minor, b.purchase_unit,
                  b.purchase_factor::float8 as purchase_factor, b.doc_no as batch_doc_no,
                  i.id as ingredient_id, i.name as ingredient_name, i.base_unit,
                  s.id as supplier_id, s.name as supplier_name,
                  po.number as po_number, pr.doc_no as receipt_doc_no, pr.created_at as received_at,
                  p.display_name as actor_name
           from public.warehouse_ops wo
           join public.ingredients i on i.id = wo.ingredient_id
           left join public.ingredient_batches b on b.id = wo.batch_id
           left join public.suppliers s on s.id = b.supplier_id
           left join public.purchase_orders po on po.id = b.po_id
           left join public.purchase_receipts pr on pr.id = b.receipt_id
           left join public.order_production_stages st on st.id = wo.stage_id
           join public.profiles p on p.id = wo.actor_id
           where wo.order_id = $1 and wo.op in ('writeoff','writeoff_reserved')
           order by wo.created_at`,
          [orderId]
        )).rows;
        const substitutions = (await c.query(
          `select su.id, su.qty_base::float8 as qty_base, su.reason, su.status, su.allergen_delta, su.created_at,
                  fi.name as from_name, ti.name as to_name, p.display_name as proposed_by_name
           from public.order_substitutions su
           join public.ingredients fi on fi.id = su.from_ingredient_id
           join public.ingredients ti on ti.id = su.to_ingredient_id
           join public.profiles p on p.id = su.proposed_by
           where su.order_id = $1 order by su.created_at`,
          [orderId]
        )).rows;
        const stages = (await c.query(
          `select st.id, st.n, st.title, st.done_at, st.done_by, p.display_name as done_by_name,
                  st.started_at, st.comment
           from public.order_production_stages st
           left join public.profiles p on p.id = st.done_by
           where st.order_id = $1 and st.rev = (select max(rev) from public.order_production_stages where order_id = $1)
           order by st.n`,
          [orderId]
        )).rows;
        return ok({
          order: { id: orderId, order_number: order.order_number, status: order.status },
          ingredient_usage: batches,
          substitutions,
          stages,
        });
      }

      if (batchId) {
        const access = await procurementAccess(c, { id: user.id, roles: user.roles, isPlatformAdmin: isAdminScoped(user) }, null);
        if (!access) return HTTP.forbidden('Партии доступны исполнителям');
        const { scope } = access;
        const batch = (await c.query<Record<string, unknown>>(
          `select b.*, i.name as ingredient_name, i.base_unit, s.name as supplier_name, s.id as supplier_id
           from public.ingredient_batches b
           join public.ingredients i on i.id = b.ingredient_id
           left join public.suppliers s on s.id = b.supplier_id
           where b.id = $1 and ${scope.owner_scope === 'org' ? "b.owner_scope = 'org' and b.org_id = $2" : "b.owner_scope = 'user' and b.owner_user_id = $2"}`,
          [batchId, scope.owner_scope === 'org' ? scope.org_id : scope.owner_user_id]
        )).rows[0];
        if (!batch) return HTTP.notFound('Партия не найдена');
        const orders = (await c.query(
          `select distinct o.id, o.order_number, o.status,
                  sum(wo.qty_base) over (partition by o.id)::float8 as used_base,
                  min(wo.created_at) over (partition by o.id) as first_used_at
           from public.warehouse_ops wo
           join public.orders o on o.id = wo.order_id
           where wo.batch_id = $1 and wo.op in ('writeoff','writeoff_reserved')`,
          [batchId]
        )).rows;
        const events = (await c.query(
          `select e.action, e.reason, e.qty_base::float8 as qty_base, e.created_at, p.display_name as actor_name
           from public.batch_events e join public.profiles p on p.id = e.actor_id
           where e.batch_id = $1 order by e.created_at desc limit 50`,
          [batchId]
        )).rows;
        return ok({ batch, affected_orders: orders, events });
      }

      return HTTP.badRequest('Укажите order_id или batch_id');
    });
  });
}
