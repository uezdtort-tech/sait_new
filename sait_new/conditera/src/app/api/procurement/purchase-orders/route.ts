// Закупочные документы поставщику (ТЗ §3): список со сводками и создание черновика.
// Машина статусов — в БД (purchase_order_transition_allowed + триггер) и lib/procurement.ts;
// события истории — purchase_order_events (автор, дата, причина). Реальные отправки
// поставщикам не выполняются — «отправлен» лишь фиксирует действие пользователя.
import { withTransaction } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok, clientIp } from '@/lib/http';
import { isAdminScoped } from '@/lib/rbac';
import { PO_STATUS_LABELS, createPurchaseOrder, procurementAccess, type PoLineInput } from '@/lib/procurement';

export async function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const url = new URL(req.url);
    const orgId = url.searchParams.get('org_id');
    const status = url.searchParams.get('status');
    const supplierId = url.searchParams.get('supplier_id');

    return withTransaction(async (c) => {
      const access = await procurementAccess(c, { id: user.id, roles: user.roles, isPlatformAdmin: isAdminScoped(user) }, orgId);
      if (!access) return HTTP.forbidden('Закупочные документы доступны исполнителям');
      const { scope } = access;
      const params: unknown[] = [];
      const ownerSql = scope.owner_scope === 'org'
        ? (params.push(scope.org_id), `po.owner_scope = 'org' and po.org_id = $${params.length}`)
        : (params.push(scope.owner_user_id), `po.owner_scope = 'user' and po.owner_user_id = $${params.length}`);
      let extra = '';
      if (status && ['draft', 'prepared', 'approved', 'sent', 'confirmed', 'partially_received', 'received', 'cancelled'].includes(status)) {
        params.push(status);
        extra = `and po.status = $${params.length}`;
      }
      if (supplierId) {
        params.push(supplierId);
        extra += ` and po.supplier_id = $${params.length}`;
      }
      const rows = (await c.query(
        `select po.id, po.number, po.status, po.note, po.expected_delivery_date, po.sent_at, po.confirmed_at,
                po.closed_at, po.created_at, po.updated_at,
                s.id as supplier_id, s.name as supplier_name,
                p.display_name as created_by_name,
                (select count(*)::int from public.purchase_order_items i where i.po_id = po.id) as items_count,
                (select coalesce(sum(i.line_total_minor), 0)::bigint from public.purchase_order_items i where i.po_id = po.id) as ordered_minor,
                (select coalesce(sum(l.qty_accepted_base), 0)::float8 from public.purchase_receipt_lines l
                   join public.purchase_order_items i2 on i2.id = l.po_item_id where i2.po_id = po.id) as accepted_base,
                (select coalesce(sum(i3.qty_base), 0)::float8 from public.purchase_order_items i3 where i3.po_id = po.id) as ordered_base,
                (select coalesce(sum(pp.amount_minor), 0)::bigint from public.purchase_payments pp where pp.po_id = po.id) as paid_minor,
                exists(select 1 from public.purchase_receipts r where r.po_id = po.id and r.has_discrepancy) as has_discrepancy
         from public.purchase_orders po
         join public.suppliers s on s.id = po.supplier_id
         join public.profiles p on p.id = po.created_by
         where ${ownerSql} ${extra}
         order by po.created_at desc limit 100`,
        params
      )).rows as Record<string, unknown>[];

      const summary = {
        open: rows.filter((r) => ['draft','prepared','approved','sent','confirmed','partially_received'].includes(String(r.status))).length,
        incoming: rows.filter((r) => ['sent', 'confirmed', 'partially_received'].includes(String(r.status))).length,
        total_ordered_minor: rows
          .filter((r) => !['cancelled', 'received'].includes(String(r.status)))
          .reduce((acc, r) => acc + Number(r.ordered_minor ?? 0), 0),
        total_paid_minor: rows.reduce((acc, r) => acc + Number(r.paid_minor ?? 0), 0),
      };
      return ok({ scope, orders: rows, statuses: PO_STATUS_LABELS, summary, can_act: access.canActProcurement, can_approve: access.canApprove });
    });
  });
}

export async function POST(req: Request) {
  return apiHandler(
    req,
    { mutate: true, rate: { key: `po-create:${clientIp(req)}`, limit: 30, windowMs: 60_000 } },
    async () => {
      const user = await currentUser();
      if (!user) return HTTP.unauthorized();
      const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body) return HTTP.badRequest('Некорректное тело запроса');
      const supplierId = typeof body.supplier_id === 'string' ? body.supplier_id : '';
      if (!supplierId) return HTTP.badRequest('Требуется supplier_id');

      return withTransaction(async (c) => {
        const access = await procurementAccess(c, { id: user.id, roles: user.roles, isPlatformAdmin: isAdminScoped(user) },
          typeof body.org_id === 'string' && body.org_id ? body.org_id : null);
        if (!access) return HTTP.forbidden('Закупочные документы доступны исполнителям');
        if (!access.canActProcurement) return HTTP.forbidden('Создание заказов поставщикам недоступно вашей роли');

        const rawItems = Array.isArray(body.items) ? body.items : [];
        if (!rawItems.length) return HTTP.badRequest('Добавьте хотя бы одну позицию заказа');
        const items: PoLineInput[] = [];
        for (const raw of rawItems.slice(0, 100)) {
          const rec = raw as Record<string, unknown>;
          const ingredientId = typeof rec.ingredient_id === 'string' ? rec.ingredient_id : '';
          if (!ingredientId) return HTTP.badRequest('items[].ingredient_id требуется');
          const qty = Number(rec.qty_purchase);
          if (!Number.isFinite(qty) || qty <= 0) return HTTP.badRequest('items[].qty_purchase: положительное число');
          const unit = typeof rec.purchase_unit === 'string' && rec.purchase_unit ? rec.purchase_unit : '';
          const factor = Number(rec.purchase_factor);
          items.push({
            ingredient_id: ingredientId,
            qty_purchase: Math.round(qty * 1000) / 1000,
            purchase_unit: unit,
            purchase_factor: Number.isFinite(factor) && factor > 0 ? factor : 0, // 0 → возьмётся из снапшота
            supplier_item_id: typeof rec.supplier_item_id === 'string' && rec.supplier_item_id ? rec.supplier_item_id : null,
            note: typeof rec.note === 'string' ? rec.note.slice(0, 300) : null,
          });
        }

        try {
          const created = await createPurchaseOrder(c, {
            scope: access.scope,
            supplier_id: supplierId,
            items,
            note: typeof body.note === 'string' ? body.note.trim().slice(0, 1000) : null,
            expected_delivery_date: typeof body.expected_delivery_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.expected_delivery_date)
              ? body.expected_delivery_date : null,
            created_by: user.id,
            idempotency_key: typeof body.idempotency_key === 'string' && body.idempotency_key ? body.idempotency_key.slice(0, 200) : undefined,
          });
          await c.query(
            `insert into public.audit_log(actor_user_id, action, target_type, target_id, meta)
             values ($1,'procurement.po_create','purchase_order',$2,$3::jsonb)`,
            [user.id, created.id, JSON.stringify({ number: created.number, items: items.length, created: created.created })]
          );
          return ok(
            { id: created.id, number: created.number, created: created.created, message: created.created ? 'Заказ поставщику создан (черновик)' : 'Заказ уже был создан ранее (идемпотентный повтор)' },
            { status: created.created ? 201 : 200 }
          );
        } catch (e) {
          const msg = (e as { message?: string }).message ?? '';
          if (msg === 'SUPPLIER_FOREIGN') return HTTP.forbidden('Поставщик не принадлежит этому складу');
          if (msg === 'PO_NO_ITEMS') return HTTP.badRequest('Заказ без позиций недопустим');
          throw e;
        }
      });
    }
  );
}
