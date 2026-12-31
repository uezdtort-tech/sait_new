// Партии (ТЗ §5, §7): список с фильтрами качества/сроков годности, FEFO-порядок
// (ближайший срок годности первым среди доступных), рабочие представления:
// «приближается срок», «просрочено», «ожидает проверки», «карантин», «заблокировано».
// Просроченные/карантин/заблокированные не попадают в доступный расход (FEFO их не берёт).
import { withTransaction } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { isAdminScoped } from '@/lib/rbac';
import { procurementAccess } from '@/lib/procurement';

const VIEWS = new Set(['all', 'expiring', 'expired', 'pending_check', 'quarantine', 'blocked', 'active']);

export async function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const url = new URL(req.url);
    const orgId = url.searchParams.get('org_id');
    const view = VIEWS.has(url.searchParams.get('view') ?? '') ? (url.searchParams.get('view') ?? 'all') : 'all';
    const ingredientId = url.searchParams.get('ingredient_id');
    const search = (url.searchParams.get('q') ?? '').trim().toLowerCase().slice(0, 100);
    const limit = Math.min(300, Math.max(1, Math.trunc(Number(url.searchParams.get('limit') ?? 100)) || 100));

    return withTransaction(async (c) => {
      const access = await procurementAccess(c, { id: user.id, roles: user.roles, isPlatformAdmin: isAdminScoped(user) }, orgId);
      if (!access) return HTTP.forbidden('Партии доступны исполнителям');
      const { scope } = access;
      const params: unknown[] = [];
      const ownerSql = scope.owner_scope === 'org'
        ? (params.push(scope.org_id), `b.owner_scope = 'org' and b.org_id = $${params.length}`)
        : (params.push(scope.owner_user_id), `b.owner_scope = 'user' and b.owner_user_id = $${params.length}`);
      let extra = '';
      if (view === 'expiring') extra = `and b.status = 'available' and b.expires_at is not null and b.expires_at >= current_date and b.expires_at < current_date + interval '7 days'`;
      else if (view === 'expired') extra = `and b.expires_at is not null and b.expires_at < current_date and b.status not in ('depleted','written_off')`;
      else if (view === 'pending_check') extra = `and b.status = 'pending_check'`;
      else if (view === 'quarantine') extra = `and b.status = 'quarantine'`;
      else if (view === 'blocked') extra = `and b.status = 'blocked'`;
      else if (view === 'active') extra = `and b.status in ('available','pending_check','quarantine','blocked')`;
      if (ingredientId) {
        params.push(ingredientId);
        extra += ` and b.ingredient_id = $${params.length}`;
      }
      if (search) {
        params.push(`%${search}%`);
        extra += ` and (lower(i.name) like $${params.length} or lower(b.batch_no) like $${params.length})`;
      }
      const rows = (await c.query(
        `select b.id, b.batch_no, b.status, b.qty_base::float8 as qty_base, b.remaining_base::float8 as remaining_base,
                b.unit_price_minor, b.purchase_unit, b.purchase_factor::float8 as purchase_factor,
                b.expires_at, b.storage, b.quality_note, b.doc_no, b.created_at, b.updated_at,
                b.expires_at <= current_date as is_expired,
                (b.expires_at is not null and b.expires_at >= current_date and b.expires_at < current_date + interval '7 days') as expiring_soon,
                i.name as ingredient_name, i.base_unit, i.allergens,
                s.name as supplier_name,
                (po.number) as po_number,
                (b.remaining_base > 0 and b.status = 'available' and (b.expires_at is null or b.expires_at >= current_date))::bool as fefo_usable
         from public.ingredient_batches b
         join public.ingredients i on i.id = b.ingredient_id
         left join public.suppliers s on s.id = b.supplier_id
         left join public.purchase_orders po on po.id = b.po_id
         where ${ownerSql} ${extra}
         order by (b.status = 'available') desc,
                  (b.expires_at is null) asc, b.expires_at asc nulls last, b.created_at asc
         limit ${limit}`,
        params
      )).rows;
      const counts = (await c.query(
        `select
           count(*) filter (where b.status = 'available' and (b.expires_at is null or b.expires_at >= current_date))::int as available,
           count(*) filter (where b.status = 'available' and b.expires_at is not null and b.expires_at >= current_date and b.expires_at < current_date + interval '7 days')::int as expiring,
           count(*) filter (where b.expires_at is not null and b.expires_at < current_date and b.status not in ('depleted','written_off'))::int as expired,
           count(*) filter (where b.status = 'pending_check')::int as pending_check,
           count(*) filter (where b.status = 'quarantine')::int as quarantine,
           count(*) filter (where b.status = 'blocked')::int as blocked
         from public.ingredient_batches b
         where ${ownerSql}`,
        params.slice(0, 1)
      )).rows[0] as Record<string, number>;
      return ok({ scope, batches: rows, counts, view, can_act: access.canActProcurement, can_approve: access.canApprove });
    });
  });
}
