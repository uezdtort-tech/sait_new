// Детальный закупочный документ (ТЗ §3): карточка с позициями, историей событий,
// приёмками и платежами; редактирование позиций — только в черновике (guard в БД).
import type { PoolClient } from 'pg';
import type { NextResponse } from 'next/server';
import { withTransaction } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok, clientIp } from '@/lib/http';
import { isAdminScoped } from '@/lib/rbac';
import type { SessionUser } from '@/lib/auth/password';
import { procurementAccess, type ProcurementAccess } from '@/lib/procurement';
import { toBase, unitGroup } from '@/lib/units';

type PoLoad =
  | { error: NextResponse; po?: undefined; access?: undefined }
  | { error?: undefined; po: Record<string, unknown>; access: ProcurementAccess; userId: string };

async function loadPo(c: PoolClient, poId: string, user: SessionUser, orgId?: string | null): Promise<PoLoad> {
  const access = await procurementAccess(c, { id: user.id, roles: user.roles, isPlatformAdmin: isAdminScoped(user) }, orgId);
  if (!access) return { error: HTTP.forbidden('Закупочные документы доступны исполнителям') };
  const { scope } = access;
  const po = (await c.query<Record<string, unknown>>(
    `select po.*, s.name as supplier_name, s.lead_days_min, s.lead_days_max, s.min_order_minor,
            s.payment_terms, p.display_name as created_by_name
     from public.purchase_orders po
     join public.suppliers s on s.id = po.supplier_id
     join public.profiles p on p.id = po.created_by
     where po.id = $1 and ${scope.owner_scope === 'org' ? "po.owner_scope = 'org' and po.org_id = $2" : "po.owner_scope = 'user' and po.owner_user_id = $2"}`,
    [poId, scope.owner_scope === 'org' ? scope.org_id : scope.owner_user_id]
  )).rows[0];
  if (!po) return { error: HTTP.notFound('Закупочный документ не найден') };
  return { po, access, userId: user.id };
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const { id } = await params;
    const url = new URL(req.url);
    const orgId = url.searchParams.get('org_id');
    return withTransaction(async (c) => {
      const loaded = await loadPo(c, id, user, orgId);
      if (loaded.error) return loaded.error;
      const { po, access } = loaded;
      const items = (await c.query(
        `select i.id, i.ingredient_id, i.name as ingredient_name, i.base_unit,
                i.supplier_item_id, si.article as supplier_article,
                i.qty_purchase::float8 as qty_purchase, i.purchase_unit,
                i.purchase_factor::float8 as purchase_factor, i.qty_base::float8 as qty_base,
                i.unit_price_minor, i.line_total_minor, i.note,
                (select coalesce(sum(l.qty_accepted_base),0)::float8 from public.purchase_receipt_lines l where l.po_item_id = i.id) as accepted_base
         from public.purchase_order_items i
         left join public.supplier_items si on si.id = i.supplier_item_id
         where i.po_id = $1 order by i.ingredient_id`,
        [id]
      )).rows;
      const events = (await c.query(
        `select e.id, e.action, e.from_status, e.to_status, e.reason, e.payload, e.created_at,
                p.display_name as actor_name
         from public.purchase_order_events e join public.profiles p on p.id = e.actor_id
         where e.po_id = $1 order by e.created_at desc limit 100`,
        [id]
      )).rows;
      const receipts = (await c.query(
        `select r.id, r.doc_no, r.doc_date, r.note, r.has_discrepancy, r.created_at,
                (select count(*)::int from public.purchase_receipt_lines l where l.receipt_id = r.id) as lines_count
         from public.purchase_receipts r where r.po_id = $1 order by r.created_at desc limit 50`,
        [id]
      )).rows;
      const payments = (await c.query(
        `select pp.id, pp.amount_minor, pp.paid_at, pp.method, pp.note, pp.created_at, p.display_name as created_by_name
         from public.purchase_payments pp join public.profiles p on p.id = pp.created_by
         where pp.po_id = $1 order by pp.paid_at desc limit 50`,
        [id]
      )).rows;
      const totals = {
        ordered_minor: items.reduce((acc, it) => acc + Number((it as Record<string, unknown>).line_total_minor ?? 0), 0),
        received_base: items.reduce((acc, it) => acc + Number((it as Record<string, unknown>).accepted_base ?? 0), 0),
        ordered_base: items.reduce((acc, it) => acc + Number((it as Record<string, unknown>).qty_base ?? 0), 0),
        paid_minor: payments.reduce((acc, pp) => acc + Number((pp as Record<string, unknown>).amount_minor ?? 0), 0),
      };
      return ok({
        order: po, items, events, receipts, payments, totals,
        can_act: access.canActProcurement, can_approve: access.canApprove,
        editable: String(po.status) === 'draft' && access.canActProcurement,
      });
    });
  });
}

// Редактирование черновика: позиции (замена списка), примечание, ожидаемая дата.
// Позиции заблокированы для всех остальных статусов (триггер purchase_order_items_guard).
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(
    req,
    { mutate: true, rate: { key: `po-update:${clientIp(req)}`, limit: 60, windowMs: 60_000 } },
    async () => {
      const user = await currentUser();
      if (!user) return HTTP.unauthorized();
      const { id } = await params;
      const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body) return HTTP.badRequest('Некорректное тело запроса');
      const orgId = typeof body.org_id === 'string' && body.org_id ? body.org_id : null;

      return withTransaction(async (c) => {
        const loaded = await loadPo(c, id, user, orgId);
        if (loaded.error) return loaded.error;
        const { po, access, userId } = loaded;
        if (!access.canActProcurement) return HTTP.forbidden('Недоступно вашей роли');
        if (String(po.status) !== 'draft') return HTTP.conflict('Позиции редактируются только в черновике', 'PO_NOT_DRAFT');

        if ('note' in body) {
          await c.query(`update public.purchase_orders set note = $2 where id = $1`,
            [id, typeof body.note === 'string' ? body.note.trim().slice(0, 1000) : null]);
        }
        if ('expected_delivery_date' in body) {
          const d = typeof body.expected_delivery_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.expected_delivery_date)
            ? body.expected_delivery_date : null;
          await c.query(`update public.purchase_orders set expected_delivery_date = $2 where id = $1`, [id, d]);
        }
        if (Array.isArray(body.items)) {
          if (!body.items.length) return HTTP.badRequest('Заказ без позиций недопустим');
          await c.query(`delete from public.purchase_order_items where po_id = $1`, [id]);
          for (const raw of body.items.slice(0, 100)) {
            const rec = raw as Record<string, unknown>;
            const ingredientId = typeof rec.ingredient_id === 'string' ? rec.ingredient_id : '';
            if (!ingredientId) return HTTP.badRequest('items[].ingredient_id требуется');
            const ing = (await c.query<{ purchase_unit: string; purchase_factor: string; base_unit: string; supplier_id: string }>(
              `select purchase_unit, purchase_factor::text as purchase_factor, base_unit, supplier_id
               from public.ingredients where id = $1 and is_active`,
              [ingredientId]
            )).rows[0];
            if (!ing) return HTTP.badRequest('Позиция номенклатуры не найдена');
            const unit = typeof rec.purchase_unit === 'string' && unitGroup(rec.purchase_unit) === unitGroup(ing.base_unit)
              ? rec.purchase_unit : ing.purchase_unit;
            const factor = Number(rec.purchase_factor) > 0 ? Number(rec.purchase_factor) : Number(ing.purchase_factor);
            if (toBase(factor, unit) == null) return HTTP.badRequest('Закупочная единица не соответствует базовой группе единиц');
            const qty = Number(rec.qty_purchase);
            if (!Number.isFinite(qty) || qty <= 0) return HTTP.badRequest('items[].qty_purchase: положительное число');
            // цена — снапшот предложенной цены поставщика (если есть)
            const snap = (await c.query<{ price_minor: number | null; supplier_item_id: string }>(
              `select price_minor, id as supplier_item_id from public.supplier_items
               where supplier_id = $1 and ingredient_id = $2 and is_active order by updated_at desc limit 1`,
              [po.supplier_id, ingredientId]
            )).rows[0];
            const priceMinor = snap?.price_minor ?? null;
            const qtyBase = Math.round(qty * factor * 1000) / 1000;
            await c.query(
              `insert into public.purchase_order_items(po_id, ingredient_id, supplier_item_id, qty_purchase, purchase_unit,
                 purchase_factor, qty_base, unit_price_minor, line_total_minor, note)
               values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
              [id, ingredientId, snap?.supplier_item_id ?? null, Math.round(qty * 1000) / 1000, unit,
               Math.round(factor * 1000) / 1000, qtyBase, priceMinor,
               priceMinor != null ? Math.round(qty * priceMinor) : null,
               typeof rec.note === 'string' ? rec.note.slice(0, 300) : null]
            );
          }
        }
        await c.query(
          `insert into public.purchase_order_events(po_id, actor_id, action, reason)
           values ($1,$2,'update',$3)`,
          [id, userId, typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : 'редактирование черновика']
        );
        await c.query(
          `insert into public.audit_log(actor_user_id, action, target_type, target_id, meta)
           values ($1,'procurement.po_update','purchase_order',$2,$3::jsonb)`,
          [userId, id, JSON.stringify({ items: Array.isArray(body.items) ? body.items.length : 0 })]
        );
        return ok({ message: 'Черновик обновлён' });
      });
    }
  );
}
