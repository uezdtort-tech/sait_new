// Изменение номенклатурной позиции (ТЗ §3): атрибуты, аллергены, поставщик.
// Цена меняется отдельным маршрутом /price (история обязательна). Доступ: владелец
// скоупа (частный кондитер / участник организации с orders_act) или платформенный админ.
import { queryOne, withTransaction } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { isAdminScoped } from '@/lib/rbac';
import { cleanAllergens } from '../route';
import { unitGroup, defaultPurchaseUnit, toBase } from '@/lib/units';

type Ing = {
  id: string; scope: 'global' | 'user' | 'org'; org_id: string | null; owner_user_id: string | null;
  base_unit: 'г' | 'мл' | 'шт'; purchase_unit: string; purchase_factor: number;
};

async function loadForManage(id: string, userId: string, admin: boolean): Promise<Ing | null | 'forbidden'> {
  const ing = await queryOne<Ing>(
    `select id, scope, org_id, owner_user_id, base_unit, purchase_unit, purchase_factor::float8 as purchase_factor
     from public.ingredients where id = $1`,
    [id]
  );
  if (!ing) return null;
  if (admin) return ing;
  if (ing.scope === 'user' && ing.owner_user_id === userId) return ing;
  if (ing.scope === 'org' && ing.org_id) {
    const role = (await withTransaction(async (c) =>
      (await c.query<{ role: string | null }>(`select public.org_member_role($1::uuid,$2::uuid) as role`, [ing.org_id, userId])).rows[0]?.role ?? null));
    if (role && ['owner', 'admin', 'manager'].includes(role)) return ing;
    if (role) return 'forbidden';
  }
  return null;
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(req, { mutate: true }, async () => {
    const { id } = await params;
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const ing = await loadForManage(id, user.id, isAdminScoped(user));
    if (ing === 'forbidden') return HTTP.forbidden('Изменять позицию могут владелец, администратор или менеджер организации');
    if (!ing) return HTTP.notFound('Позиция не найдена');

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return HTTP.badRequest('Некорректное тело запроса');
    const sets: string[] = [];
    const values: unknown[] = [];

    if (typeof body.name === 'string' && body.name.trim()) {
      sets.push(`name = $${values.push(body.name.trim().slice(0, 300))}`);
    }
    if (typeof body.category === 'string' && body.category.trim()) {
      sets.push(`category = $${values.push(body.category.trim().slice(0, 100))}`);
    }
    if (typeof body.storage === 'string') {
      sets.push(`storage = $${values.push(body.storage.trim().slice(0, 300) || null)}`);
    }
    if (body.shelf_life_days != null && String(body.shelf_life_days).trim() !== '') {
      const d = Math.trunc(Number(body.shelf_life_days));
      if (!Number.isFinite(d) || d <= 0) return HTTP.badRequest('Срок годности: положительное число дней');
      sets.push(`shelf_life_days = $${values.push(d)}`);
    }
    const allergens = cleanAllergens(body.allergens);
    if ('error' in allergens) return HTTP.badRequest(allergens.error);
    if (body.allergens != null) sets.push(`allergens = $${values.push(allergens)}`);
    if (typeof body.substitution_group === 'string') {
      sets.push(`substitution_group = $${values.push(body.substitution_group.trim().slice(0, 100) || null)}`);
    }
    if (body.supplier_id !== undefined) {
      const sid = typeof body.supplier_id === 'string' && body.supplier_id ? body.supplier_id : null;
      if (sid) {
        const sup = (await withTransaction(async (c) =>
          (await c.query<{ n: number }>(
            `select count(*)::int as n from public.suppliers
             where id = $1 and (($2::uuid is not null and org_id = $2) or ($3::uuid is not null and owner_user_id = $3))`,
            [sid, ing.org_id, ing.owner_user_id]
          )).rows[0]?.n ?? 0));
        if (sup === 0) return HTTP.badRequest('Поставщик не принадлежит этому складу');
      }
      sets.push(`supplier_id = $${values.push(sid)}`);
    }
    // Единицы и коэффициент: согласованность групп обязательна (масса/объём/штуки несмешиваемы)
    const newBase = body.base_unit === 'г' || body.base_unit === 'мл' || body.base_unit === 'шт' ? body.base_unit : ing.base_unit;
    let newPurchase = typeof body.purchase_unit === 'string' && body.purchase_unit ? body.purchase_unit : ing.purchase_unit;
    let newFactor = Number.isFinite(Number(body.purchase_factor)) && Number(body.purchase_factor) > 0
      ? Math.round(Number(body.purchase_factor) * 1000) / 1000
      : ing.purchase_factor;
    if (newBase !== ing.base_unit || newPurchase !== ing.purchase_unit || newFactor !== ing.purchase_factor) {
      if (unitGroup(newPurchase) !== unitGroup(newBase)) {
        return HTTP.badRequest('Закупочная единица должна соответствовать базовой группе единиц');
      }
      const baseOfPurchase = toBase(newFactor, newPurchase);
      if (!baseOfPurchase) return HTTP.badRequest('Коэффициент пересчёта некорректен');
      sets.push(`base_unit = $${values.push(newBase)}`, `purchase_unit = $${values.push(newPurchase)}`, `purchase_factor = $${values.push(newFactor)}`);
    }
    if (typeof body.is_active === 'boolean') {
      sets.push(`is_active = $${values.push(body.is_active)}`);
    }
    if (sets.length === 0) return HTTP.badRequest('Нет полей для изменения');
    sets.push(`updated_at = now()`);
    values.push(id);
    await withTransaction(async (c) => {
      await c.query(`update public.ingredients set ${sets.join(', ')} where id = $${values.length}`, values);
      await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id, meta) values ($1,'ingredient.update','ingredient',$2,$3::jsonb)`,
        [user.id, id, JSON.stringify({ fields: sets.slice(0, -1) })]);
    });
    return ok({ message: 'Позиция обновлена' });
  });
}
