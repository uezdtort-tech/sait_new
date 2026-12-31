// Единая номенклатура ингредиентов (ТЗ §3). Чтение: кондитер/студия/админ — глобальные
// позиции и скоуп своей организации/личный. Создание: частный кондитер → user-скоуп,
// участник организации → org-скоуп, платформенный админ → global. Записи и разграничение
// — серверные; RLS — дополнительная линия (20270105000000).
import { query, withTransaction } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok, clientIp } from '@/lib/http';
import { hasRole, isAdminScoped } from '@/lib/rbac';
import { parseAmountToMinorRub } from '@/lib/money';
import { toBase, unitGroup, defaultPurchaseUnit } from '@/lib/units';

const WORKSHOP_ROLES = ['conditer', 'studio', 'admin', 'super_admin'];
const ALLERGEN_WHITELIST = new Set([
  'глютен', 'яйцо', 'молоко', 'орехи', 'арахис', 'соя', 'рыба', 'морепродукты', 'кунжут', 'сульфиты',
]);

export function cleanAllergens(raw: unknown): string[] | { error: string } {
  if (raw == null) return [];
  if (!Array.isArray(raw)) return { error: 'allergens: ожидается массив строк' };
  const out: string[] = [];
  for (const a of raw.slice(0, 20)) {
    if (typeof a !== 'string') return { error: 'allergens: ожидается массив строк' };
    const v = a.trim().toLowerCase();
    if (!v) continue;
    if (!ALLERGEN_WHITELIST.has(v)) return { error: `Аллерген «${v}» не входит в справочник платформы (глютен, яйцо, молоко, орехи, арахис, соя, рыба, морепродукты, кунжут, сульфиты)` };
    out.push(v);
  }
  return [...new Set(out)];
}

export async function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    if (!WORKSHOP_ROLES.some((r) => hasRole(user, r))) return HTTP.forbidden('Номенклатура доступна исполнителям');
    const url = new URL(req.url);
    const search = (url.searchParams.get('q') ?? '').trim().toLowerCase().slice(0, 100);
    const params: unknown[] = [user.id];
    let scopeSql = `(i.scope = 'global' or (i.scope = 'user' and i.owner_user_id = $1))`;
    if (url.searchParams.get('org_id')) {
      params.push(url.searchParams.get('org_id'));
      scopeSql = `(i.scope = 'global' or (i.scope = 'user' and i.owner_user_id = $1) or (i.scope = 'org' and i.org_id = $2 and public.org_member_can($2::uuid, $1::uuid, 'orders_view')))`;
    }
    if (search) {
      params.push(`%${search}%`);
      scopeSql += ` and i.name_lower like $${params.length}`;
    }
    const rows = await query(
      `select i.id, i.name, i.category, i.base_unit, i.purchase_unit, i.purchase_factor::float8 as purchase_factor,
              i.storage, i.shelf_life_days, i.allergens, i.substitution_group, i.supplier_id,
              s.name as supplier_name, i.price_minor, i.price_at, i.scope, i.org_id, i.owner_user_id, i.is_active,
              coalesce(st.physical_base, 0)::float8 as physical_base,
              coalesce(st.reserved_base, 0)::float8 as reserved_base,
              (coalesce(st.physical_base, 0) - coalesce(st.reserved_base, 0))::float8 as available_base
       from public.ingredients i
       left join public.suppliers s on s.id = i.supplier_id
       left join public.ingredient_stock st on st.ingredient_id = i.id
         and ( (i.scope = 'user' and st.owner_scope = 'user' and st.owner_user_id = i.owner_user_id)
            or (i.scope = 'org' and st.owner_scope = 'org' and st.org_id = i.org_id) )
       where ${scopeSql} and i.is_active = true
       order by (coalesce(st.physical_base, 0) > 0) desc, i.name_lower limit 600`,
      params
    );
    return ok({ ingredients: rows });
  });
}

export async function POST(req: Request) {
  return apiHandler(
    req,
    { mutate: true, rate: { key: `ing-create:${clientIp(req)}`, limit: 30, windowMs: 60_000 } },
    async () => {
      const user = await currentUser();
      if (!user) return HTTP.unauthorized();
      if (!WORKSHOP_ROLES.some((r) => hasRole(user, r))) return HTTP.forbidden('Создавать номенклатуру могут исполнители');
      const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body) return HTTP.badRequest('Некорректное тело запроса');

      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (!name || name.length > 300) return HTTP.badRequest('Укажите наименование ингредиента (до 300 символов)');
      const baseUnit = body.base_unit === 'мл' || body.base_unit === 'шт' || body.base_unit === 'г' ? body.base_unit : null;
      if (!baseUnit) return HTTP.badRequest("base_unit: 'г' | 'мл' | 'шт'");
      const purchaseUnit = typeof body.purchase_unit === 'string' && unitGroup(body.purchase_unit) === unitGroup(baseUnit)
        ? body.purchase_unit
        : defaultPurchaseUnit(baseUnit);
      let factor = Number(body.purchase_factor);
      if (!Number.isFinite(factor) || factor <= 0) factor = baseUnit === 'г' ? 1000 : baseUnit === 'мл' ? 1000 : 1;
      factor = Math.round(factor * 1000) / 1000;
      if (toBase(factor, purchaseUnit) == null || unitGroup(purchaseUnit) !== unitGroup(baseUnit)) {
        return HTTP.badRequest('Закупочная единица должна соответствовать базовой группе единиц (масса/объём/штуки)');
      }

      const allergens = cleanAllergens(body.allergens);
      if ('error' in allergens) return HTTP.badRequest(allergens.error);

      const category = typeof body.category === 'string' && body.category.trim() ? body.category.trim().slice(0, 100) : 'общее';
      const storage = typeof body.storage === 'string' ? body.storage.trim().slice(0, 300) : null;
      const shelfLife = Number(body.shelf_life_days);
      const shelfLifeDays = Number.isFinite(shelfLife) && shelfLife > 0 ? Math.trunc(shelfLife) : null;
      const subGroup = typeof body.substitution_group === 'string' && body.substitution_group.trim() ? body.substitution_group.trim().slice(0, 100) : null;
      const supplierId = typeof body.supplier_id === 'string' && body.supplier_id ? body.supplier_id : null;

      // Цена: строка в рублях (целочисленный парсинг) или minor
      let priceMinor: number | null = null;
      if (body.price_rub != null && String(body.price_rub).trim() !== '') {
        priceMinor = parseAmountToMinorRub(String(body.price_rub));
        if (priceMinor == null) return HTTP.badRequest('Закупочная цена: некорректная сумма', 'BAD_AMOUNT');
      } else if (body.price_minor != null) {
        const p = Math.trunc(Number(body.price_minor));
        if (!Number.isInteger(p) || p < 0) return HTTP.badRequest('Закупочная цена: некорректная сумма', 'BAD_AMOUNT');
        priceMinor = p;
      }

      // Скоуп: admin → global по явному запросу; участник организации → org; частный → user
      const requestedScope = typeof body.scope === 'string' ? body.scope : '';
      let scope: 'global' | 'user' | 'org' = 'user';
      let orgId: string | null = null;
      let ownerUserId: string | null = user.id;
      if (requestedScope === 'global' && isAdminScoped(user)) {
        scope = 'global';
        orgId = null;
        ownerUserId = null;
      } else {
        const orgRow = await withTransaction(async (c) => {
          if (requestedScope === 'org' || hasRole(user, 'studio')) {
            if (typeof body.org_id === 'string' && body.org_id) {
              const r = (await c.query<{ role: string | null }>(`select public.org_member_role($1::uuid,$2::uuid) as role`, [body.org_id, user.id])).rows[0];
              return r?.role ? { org_id: body.org_id, role: r.role } : null;
            }
            const own = (await c.query<{ organization_id: string }>(
              `select organization_id from public.organization_members where user_id = $1 and status = 'active' order by created_at desc limit 1`,
              [user.id]
            )).rows[0];
            return own ? { org_id: own.organization_id, role: 'owner' } : null;
          }
          return null;
        });
        if (orgRow) {
          scope = 'org';
          orgId = orgRow.org_id;
          ownerUserId = null;
        }
      }

      const created = await withTransaction(async (c) => {
        if (supplierId) {
          const sup = (await c.query<{ n: number }>(
            `select count(*)::int as n from public.suppliers
             where id = $1 and (($2::uuid is not null and org_id = $2) or ($3::uuid is not null and owner_user_id = $3))`,
            [supplierId, orgId, ownerUserId]
          )).rows[0]?.n ?? 0;
          if (sup === 0) return { error: 'Поставщик не принадлежит этому складу' };
        }
        const res = await c.query<{ id: string }>(
          `insert into public.ingredients(name, category, base_unit, purchase_unit, purchase_factor, storage,
             shelf_life_days, allergens, substitution_group, supplier_id, price_minor, price_at, scope, org_id, owner_user_id)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,case when $11 is not null then now() end,$12,$13,$14)
           returning id`,
          [name, category, baseUnit, purchaseUnit, factor, storage, shelfLifeDays, allergens, subGroup, supplierId, priceMinor, scope, orgId, ownerUserId]
        );
        const id = res.rows[0]?.id;
        if (!id) return { error: 'Позиция не создана' };
        if (priceMinor != null) {
          await c.query(
            `insert into public.ingredient_prices(ingredient_id, price_minor, purchase_unit, purchase_factor, source, created_by)
             values ($1,$2,$3,$4,'создание позиции',$5)`,
            [id, priceMinor, purchaseUnit, factor, user.id]
          );
        }
        await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id, meta) values ($1,'ingredient.create','ingredient',$2,$3::jsonb)`,
          [user.id, id, JSON.stringify({ name: name.slice(0, 120), scope, base_unit: baseUnit })]);
        return { id };
      });
      if ('error' in created) return HTTP.conflict(String(created.error), 'INGREDIENT_CONFLICT');
      return ok({ id: created.id }, { status: 201 });
    }
  );
}
