// Детальный маршрут поставщика (ТЗ §2): карточка (контакты, ассортимент, история цен),
// обновление реквизитов, управление ассортиментом (артикул, единицы, минимальная партия,
// срок поставки, предложенная цена — с записью в историю supplier_item_prices).
// Ассортимент поставщика — персональные данные кондитера/организации: чужой id → 404.
import { withTransaction } from "@/lib/db";
import type { PoolClient } from "pg";
import type { NextResponse } from "next/server";
import { apiHandler, currentUser, HTTP, ok, clientIp } from '@/lib/http';
import { isAdminScoped } from '@/lib/rbac';
import type { SessionUser } from '@/lib/auth/password';
import { procurementAccess, type ProcurementAccess } from '@/lib/procurement';
import { parseAmountToMinorRub } from '@/lib/money';
import { toBase, unitGroup } from '@/lib/units';

type SupplierLoad = { error: NextResponse; sup?: undefined; access?: undefined } | { error?: undefined; sup: Record<string, unknown>; access: ProcurementAccess; userId: string };

async function loadSupplier(c: PoolClient, supplierId: string, user: SessionUser, orgId?: string | null): Promise<SupplierLoad> {
  const access = await procurementAccess(c, { id: user.id, roles: user.roles, isPlatformAdmin: isAdminScoped(user) }, orgId);
  if (!access) return { error: HTTP.forbidden('Справочник поставщиков доступен исполнителям') };
  const { scope } = access;
  const sup = (await c.query<Record<string, unknown>>(
    `select * from public.suppliers
     where id = $1 and ${scope.owner_scope === 'org' ? 'org_id = $2' : 'owner_user_id = $2'}`,
    [supplierId, scope.owner_scope === 'org' ? scope.org_id : scope.owner_user_id]
  )).rows[0];
  if (!sup) return { error: HTTP.notFound('Поставщик не найден') };
  return { sup, access, userId: user.id };
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const { id } = await params;
    const url = new URL(req.url);
    const orgId = url.searchParams.get('org_id');
    return withTransaction(async (c) => {
      const loaded = await loadSupplier(c, id, user, orgId);
      if (loaded.error) return loaded.error;
      const { sup, access } = loaded;
      const contacts = (await c.query(
        `select id, name, role, phone, email, note from public.supplier_contacts where supplier_id = $1 order by created_at`,
        [id]
      )).rows;
      const items = (await c.query(
        `select si.id, si.ingredient_id, i.name as ingredient_name, i.base_unit, i.allergens,
                si.article, si.purchase_unit, si.purchase_factor::float8 as purchase_factor,
                si.min_lot_qty::float8 as min_lot_qty, si.price_minor, si.lead_days, si.is_active, si.note, si.updated_at,
                (select p.price_minor from public.supplier_item_prices p where p.supplier_item_id = si.id order by p.effective_from desc limit 1 offset 1) as prev_price_minor
         from public.supplier_items si join public.ingredients i on i.id = si.ingredient_id
         where si.supplier_id = $1 order by i.name_lower limit 500`,
        [id]
      )).rows;
      const priceLog = (await c.query(
        `select sip.supplier_item_id, sip.price_minor, sip.effective_from, sip.note,
                i.name as ingredient_name
         from public.supplier_item_prices sip
         join public.supplier_items si on si.id = sip.supplier_item_id
         join public.ingredients i on i.id = si.ingredient_id
         where si.supplier_id = $1 order by sip.effective_from desc limit 100`,
        [id]
      )).rows;
      return ok({ supplier: sup, contacts, items, price_log: priceLog, can_manage: access.canManageSuppliers });
    });
  });
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(
    req,
    { mutate: true, rate: { key: `supplier-update:${clientIp(req)}`, limit: 60, windowMs: 60_000 } },
    async () => {
      const user = await currentUser();
      if (!user) return HTTP.unauthorized();
      const { id } = await params;
      const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body) return HTTP.badRequest('Некорректное тело запроса');
      const orgId = typeof body.org_id === 'string' && body.org_id ? body.org_id : null;

      return withTransaction(async (c) => {
        const loaded = await loadSupplier(c, id, user, orgId);
        if (loaded.error) return loaded.error;
        const { access, userId } = loaded;
        if (!access.canManageSuppliers) return HTTP.forbidden('Ведение поставщиков доступно руководству организации');
        const { scope } = access;
        const str = (v: unknown, max = 300) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
        const num = (v: unknown) => {
          const n = Number(v);
          return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : null;
        };

        // 1) Обновление реквизитов (только переданные поля)
        const fields: Record<string, unknown> = {};
        if (typeof body.name === 'string' && body.name.trim()) fields.name = body.name.trim().slice(0, 200);
        if ('supplier_type' in body && ['legal', 'individual', 'market', 'other'].includes(String(body.supplier_type))) fields.supplier_type = body.supplier_type;
        for (const key of ['legal_name', 'inn', 'phone', 'email', 'site', 'delivery_address', 'delivery_terms', 'payment_terms', 'comment']) {
          if (key in body) fields[key] = str(body[key], key === 'comment' ? 1000 : 500);
        }
        for (const key of ['lead_days_min', 'lead_days_max']) {
          if (key in body) fields[key] = num(body[key]);
        }
        if ('min_order_rub' in body) {
          if (body.min_order_rub == null || String(body.min_order_rub).trim() === '') fields.min_order_minor = null;
          else {
            const m = parseAmountToMinorRub(String(body.min_order_rub));
            if (m == null) return HTTP.badRequest('Минимальная сумма заказа: некорректная сумма', 'BAD_AMOUNT');
            fields.min_order_minor = m;
          }
        }
        if ('is_active' in body) fields.is_active = Boolean(body.is_active);
        if ('documents' in body && Array.isArray(body.documents)) {
          // только ссылки на /api/media/* (файловое хранилище, как в предыдущих этапах)
          const docs = body.documents.slice(0, 20).map((d: unknown) => {
            const rec = d as Record<string, unknown>;
            const u = typeof rec?.url === 'string' && rec.url.startsWith('/api/media/') ? rec.url.slice(0, 500) : null;
            if (!u) return null;
            return { url: u, name: typeof rec?.name === 'string' ? rec.name.slice(0, 200) : '', note: typeof rec?.note === 'string' ? rec.note.slice(0, 200) : '' };
          }).filter(Boolean);
          fields.documents = JSON.stringify(docs);
        }
        if (fields.lead_days_min != null && fields.lead_days_max != null && fields.lead_days_max < fields.lead_days_min) {
          return HTTP.badRequest('Максимальный срок поставки не может быть меньше минимального');
        }
        if (Object.keys(fields).length > 0) {
          const sets = Object.keys(fields).map((k, i) => `${k} = $${i + 2}`).join(', ');
          await c.query(
            `update public.suppliers set ${sets}, updated_at = now() where id = $1`,
            [id, ...Object.values(fields)]
          );
        }

        // 2) Контактные лица: полная замена списка (передан contacts)
        if (Array.isArray(body.contacts)) {
          await c.query(`delete from public.supplier_contacts where supplier_id = $1`, [id]);
          for (const ct of body.contacts.slice(0, 10)) {
            const rec = ct as Record<string, unknown>;
            const ctName = typeof rec?.name === 'string' ? rec.name.trim() : '';
            if (!ctName) continue;
            await c.query(
              `insert into public.supplier_contacts(supplier_id, name, role, phone, email, note) values ($1,$2,$3,$4,$5,$6)`,
              [id, ctName.slice(0, 200), str(rec.role, 100), str(rec.phone, 60), str(rec.email, 120), str(rec.note, 300)]
            );
          }
        }

        // 3) Ассортимент: add/update/remove через item-действия
        if (Array.isArray(body.items)) {
          for (const it of body.items.slice(0, 100)) {
            const rec = it as Record<string, unknown>;
            const action = typeof rec.action === 'string' ? rec.action : 'upsert';
            if (action === 'remove') {
              if (typeof rec.id !== 'string') return HTTP.badRequest('items[].id требуется для remove');
              await c.query(`delete from public.supplier_items where id = $1 and supplier_id = $2`, [rec.id, id]);
              continue;
            }
            const ingredientId = typeof rec.ingredient_id === 'string' ? rec.ingredient_id : '';
            if (!ingredientId) return HTTP.badRequest('items[].ingredient_id требуется');
            // ингредиент должен быть виден скоупу
            const ing = (await c.query<{ scope: string; owner_user_id: string | null; org_id: string | null; purchase_unit: string; purchase_factor: string; base_unit: string }>(
              `select scope, owner_user_id, org_id, purchase_unit, purchase_factor::text as purchase_factor, base_unit
               from public.ingredients where id = $1 and is_active`,
              [ingredientId]
            )).rows[0];
            if (!ing) return HTTP.badRequest('Позиция номенклатуры не найдена');
            const visible = ing.scope === 'global'
              || (ing.scope === 'user' && ing.owner_user_id === user.id)
              || (ing.scope === 'org' && scope.owner_scope === 'org' && ing.org_id === scope.org_id);
            if (!visible) return HTTP.forbidden('Позиция не принадлежит этому складу');

            const unit = typeof rec.purchase_unit === 'string' && unitGroup(rec.purchase_unit) === unitGroup(ing.base_unit)
              ? rec.purchase_unit
              : ing.purchase_unit;
            const factor = Number(rec.purchase_factor) > 0 ? Number(rec.purchase_factor) : Number(ing.purchase_factor);
            if (toBase(factor, unit) == null) return HTTP.badRequest('Закупочная единица не соответствует базовой группе единиц');
            const minLot = Number(rec.min_lot_qty) > 0 ? Math.round(Number(rec.min_lot_qty) * 1000) / 1000 : null;
            const leadDays = num(rec.lead_days);

            let priceMinor: number | null | undefined;
            if ('price_rub' in rec) {
              if (rec.price_rub == null || String(rec.price_rub).trim() === '') priceMinor = null;
              else {
                const p = parseAmountToMinorRub(String(rec.price_rub));
                if (p == null) return HTTP.badRequest('Цена поставщика: некорректная сумма', 'BAD_AMOUNT');
                priceMinor = p;
              }
            } else if ('price_minor' in rec) {
              const p = Math.trunc(Number(rec.price_minor));
              priceMinor = Number.isInteger(p) && p >= 0 ? p : undefined;
              if (priceMinor === undefined) return HTTP.badRequest('Цена поставщика: некорректная сумма', 'BAD_AMOUNT');
            }

            // upsert по паре supplier+ingredient
            const up = await c.query<{ id: string; price_minor: number | null }>(
              `insert into public.supplier_items(supplier_id, ingredient_id, article, purchase_unit, purchase_factor,
                 min_lot_qty, price_minor, lead_days, note)
               values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
               on conflict (supplier_id, ingredient_id) do update
                 set article = excluded.article, purchase_unit = excluded.purchase_unit,
                     purchase_factor = excluded.purchase_factor, min_lot_qty = excluded.min_lot_qty,
                     lead_days = excluded.lead_days, note = excluded.note,
                     price_minor = coalesce(excluded.price_minor, public.supplier_items.price_minor),
                     updated_at = now()
               returning id, price_minor`,
              [id, ingredientId, str(rec.article, 100), unit, Math.round(factor * 1000) / 1000, minLot,
               priceMinor ?? null, leadDays, str(rec.note, 300)]
            );
            const itemId = up.rows[0]?.id;
            // смена предложенной цены → запись в историю (append-only)
            if (itemId && priceMinor != null && up.rows[0]?.price_minor === priceMinor) {
              const lastPrice = (await c.query<{ price_minor: number }>(
                `select price_minor from public.supplier_item_prices where supplier_item_id = $1 order by effective_from desc limit 1`,
                [itemId]
              )).rows[0]?.price_minor;
              if (lastPrice !== priceMinor) {
                await c.query(
                  `insert into public.supplier_item_prices(supplier_item_id, price_minor, note, created_by)
                   values ($1,$2,$3,$4)`,
                  [itemId, priceMinor, 'обновление карточки поставщика', userId]
                );
              }
            }
          }
        }

        await c.query(
          `insert into public.audit_log(actor_user_id, action, target_type, target_id, meta)
           values ($1,'procurement.supplier_update','supplier',$2,$3::jsonb)`,
          [userId, id, JSON.stringify({ fields: Object.keys(fields), items: Array.isArray(body.items) ? body.items.length : 0 })]
        );
        return ok({ message: 'Поставщик обновлён', scope });
      });
    }
  );
}
