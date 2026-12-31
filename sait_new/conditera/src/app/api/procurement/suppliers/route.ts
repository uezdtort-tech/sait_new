// Реестр поставщиков (ТЗ §2): чтение и создание в скоупе склада кондитера/организации.
// Коммерческие условия одного кондитера не видны другому: RLS (20270106000000) + серверные
// проверки скоупа. Ассортимент (supplier_items) и контакты — через детальный маршрут /suppliers/[id].
import { withTransaction } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok, clientIp } from '@/lib/http';
import { isAdminScoped } from '@/lib/rbac';
import { procurementAccess } from '@/lib/procurement';
import { parseAmountToMinorRub } from '@/lib/money';

export async function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const url = new URL(req.url);
    const orgId = url.searchParams.get('org_id');
    const search = (url.searchParams.get('q') ?? '').trim().toLowerCase().slice(0, 100);

    return withTransaction(async (c) => {
      const access = await procurementAccess(c, { id: user.id, roles: user.roles, isPlatformAdmin: isAdminScoped(user) }, orgId);
      if (!access) return HTTP.forbidden('Справочник поставщиков доступен исполнителям');
      const { scope } = access;
      const params: unknown[] = [];
      const ownerSql = scope.owner_scope === 'org'
        ? (params.push(scope.org_id), 's.org_id = $' + params.length)
        : (params.push(scope.owner_user_id), 's.owner_user_id = $' + params.length);
      let searchSql = '';
      if (search) {
        params.push(`%${search}%`, `%${search}%`);
        searchSql = `and (lower(s.name) like $${params.length - 1} or lower(coalesce(s.legal_name,'')) like $${params.length})`;
      }
      const rows = await c.query(
        `select s.id, s.name, s.supplier_type, s.legal_name, s.phone, s.email, s.site, s.is_active,
                s.lead_days_min, s.lead_days_max, s.min_order_minor, s.payment_terms, s.delivery_terms,
                s.delivery_address, s.comment, s.updated_at,
                (select count(*)::int from public.supplier_contacts sc where sc.supplier_id = s.id) as contacts_count,
                (select count(*)::int from public.supplier_items si where si.supplier_id = s.id and si.is_active) as items_count,
                (select count(*)::int from public.supplier_items si where si.supplier_id = s.id and si.is_active and si.price_minor is not null) as priced_items
         from public.suppliers s
         where ${ownerSql} ${searchSql}
         order by s.is_active desc, s.name limit 200`,
        params
      );
      return ok({ scope, suppliers: rows.rows, can_manage: access.canManageSuppliers });
    });
  });
}

export async function POST(req: Request) {
  return apiHandler(
    req,
    { mutate: true, rate: { key: `supplier-create:${clientIp(req)}`, limit: 30, windowMs: 60_000 } },
    async () => {
      const user = await currentUser();
      if (!user) return HTTP.unauthorized();
      const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body) return HTTP.badRequest('Некорректное тело запроса');
      const name = typeof body.name === 'string' ? body.name.trim().slice(0, 200) : '';
      if (!name) return HTTP.badRequest('Укажите название поставщика');

      return withTransaction(async (c) => {
        const access = await procurementAccess(c, { id: user.id, roles: user.roles, isPlatformAdmin: isAdminScoped(user) },
          typeof body.org_id === 'string' && body.org_id ? body.org_id : null);
        if (!access) return HTTP.forbidden('Справочник поставщиков доступен исполнителям');
        if (!access.canManageSuppliers) return HTTP.forbidden('Ведение поставщиков доступно руководству организации');
        const { scope } = access;

        const str = (v: unknown, max = 300) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
        const num = (v: unknown) => {
          const n = Number(v);
          return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : null;
        };
        const supplierType = ['legal', 'individual', 'market', 'other'].includes(String(body.supplier_type))
          ? String(body.supplier_type) : 'other';
        const leadMin = num(body.lead_days_min);
        const leadMax = num(body.lead_days_max);
        if (leadMin != null && leadMax != null && leadMax < leadMin) {
          return HTTP.badRequest('Максимальный срок поставки не может быть меньше минимального');
        }
        let minOrderMinor: number | null = null;
        if (body.min_order_rub != null && String(body.min_order_rub).trim() !== '') {
          minOrderMinor = parseAmountToMinorRub(String(body.min_order_rub));
          if (minOrderMinor == null) return HTTP.badRequest('Минимальная сумма заказа: некорректная сумма', 'BAD_AMOUNT');
        }

        const ins = await c.query<{ id: string }>(
          `insert into public.suppliers(org_id, owner_user_id, name, supplier_type, legal_name, inn,
             phone, email, site, delivery_address, delivery_terms, lead_days_min, lead_days_max,
             min_order_minor, payment_terms, comment)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
           returning id`,
          [
            scope.org_id, scope.owner_user_id, name, supplierType,
            str(body.legal_name), str(body.inn, 30), str(body.phone, 60), str(body.email, 120), str(body.site, 200),
            str(body.delivery_address), str(body.delivery_terms, 500), leadMin, leadMax,
            minOrderMinor, str(body.payment_terms, 500), str(body.comment, 1000),
          ]
        );
        const id = ins.rows[0]?.id;
        if (!id) return HTTP.conflict('Поставщик не создан', 'SUPPLIER_CREATE_FAILED');

        // Контактные лица (опционально, массивом)
        if (Array.isArray(body.contacts)) {
          for (const ct of body.contacts.slice(0, 10)) {
            const rec = ct as Record<string, unknown>;
            const ctName = typeof rec?.name === 'string' ? rec.name.trim() : '';
            if (!ctName) continue;
            await c.query(
              `insert into public.supplier_contacts(supplier_id, name, role, phone, email, note) values ($1,$2,$3,$4,$5,$6)`,
              [id, ctName.slice(0, 200), str(rec.role, 100), str(rec.phone, 60),
               str(rec.email, 120), str(rec.note, 300)]
            );
          }
        }

        await c.query(
          `insert into public.audit_log(actor_user_id, action, target_type, target_id, meta)
           values ($1,'procurement.supplier_create','supplier',$2,$3::jsonb)`,
          [user.id, id, JSON.stringify({ name: name.slice(0, 120), scope: scope.owner_scope })]
        );
        return ok({ id, message: 'Поставщик создан' }, { status: 201 });
      });
    }
  );
}
