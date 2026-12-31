// Закупочная цена ингредиента (ТЗ §5): история обязательна, дата актуальности фиксируется.
// Ownership цен: для позиций скоупа user/org цена ведётся владельцем в самой позиции;
// для ГЛОБАЛЬНЫХ позиций кондитер/организация ведёт СВОЮ закупочную цену (перекрытие
// в ingredient_prices с owner_scope) — у каждого исполнителя свои поставщики.
// Ранее согласованные цены заказов не пересчитываются задним числом.
import { query, queryOne, withTransaction } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { hasRole, isAdminScoped } from '@/lib/rbac';
import { parseAmountToMinorRub } from '@/lib/money';

const WORKSHOP_ROLES = ['conditer', 'studio', 'admin', 'super_admin'];

type Ing = {
  id: string; scope: 'global' | 'user' | 'org'; org_id: string | null; owner_user_id: string | null;
  purchase_unit: string; purchase_factor: number;
};

async function loadIng(id: string, userId: string, admin: boolean): Promise<Ing | null> {
  return queryOne<Ing>(
    `select id, scope, org_id, owner_user_id, purchase_unit, purchase_factor::float8 as purchase_factor
     from public.ingredients where id = $1`,
    [id]
  );
}

// Право управления ценой: владелец позиции (user/org) или админ для global;
// для global — также любой исполнитель (своё перекрытие).
async function canManage(ing: Ing, userId: string, admin: boolean): Promise<'global_default' | 'own' | false> {
  if (admin) return 'global_default';
  if (ing.scope === 'user' && ing.owner_user_id === userId) return 'own';
  if (ing.scope === 'global') return 'own'; // своё перекрытие цены
  if (ing.scope === 'org' && ing.org_id) {
    const role = (await withTransaction(async (c) =>
      (await c.query<{ role: string | null }>(`select public.org_member_role($1::uuid,$2::uuid) as role`, [ing.org_id, userId])).rows[0]?.role ?? null));
    if (role && ['owner', 'admin', 'manager'].includes(role)) return 'own';
  }
  return false;
}

async function ownerScopeFor(c: import('pg').PoolClient, userId: string, explicitOrgId?: string | null) {
  if (explicitOrgId) {
    const role = (await c.query<{ role: string | null }>(`select public.org_member_role($1::uuid,$2::uuid) as role`, [explicitOrgId, userId])).rows[0]?.role ?? null;
    return role ? { owner_scope: 'org' as const, org_id: explicitOrgId, owner_user_id: null } : null;
  }
  const own = (await c.query<{ organization_id: string }>(
    `select organization_id from public.organization_members where user_id = $1 and status = 'active' order by created_at desc limit 1`,
    [userId]
  )).rows[0];
  return own
    ? { owner_scope: 'org' as const, org_id: own.organization_id, owner_user_id: null }
    : { owner_scope: 'user' as const, org_id: null, owner_user_id: userId };
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(req, {}, async () => {
    const { id } = await params;
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const ing = await loadIng(id, user.id, isAdminScoped(user));
    if (!ing) return HTTP.notFound('Позиция не найдена');
    const url = new URL(req.url);
    const orgId = url.searchParams.get('org_id');
    const scope = await withTransaction(async (c) => ownerScopeFor(c, user.id, orgId));
    const rows = await query(
      `select price_minor, purchase_unit, purchase_factor::float8 as purchase_factor, source, doc_no,
              owner_scope, org_id, owner_user_id, effective_from, created_at
       from public.ingredient_prices
       where ingredient_id = $1
         and (owner_scope is null
              or (${scope ? (scope.owner_scope === 'org' ? 'org_id = $2::uuid' : 'owner_user_id = $2::uuid') : 'false'}))
       order by effective_from desc limit 50`,
      scope ? [id, scope.owner_scope === 'org' ? scope.org_id : scope.owner_user_id] : [id]
    );
    const eff = await queryOne<{ price_minor: number | null }>(
      `select coalesce(
         (select p.price_minor from public.ingredient_prices p
          where p.ingredient_id = $1 and p.owner_scope = $2
            and (${scope?.owner_scope === 'org' ? 'p.org_id = $3::uuid' : 'p.owner_user_id = $3::uuid'})
          order by p.effective_from desc limit 1),
         i.price_minor) as price_minor
       from public.ingredients i where i.id = $1`,
      scope ? [id, scope.owner_scope, scope.owner_scope === 'org' ? scope.org_id : scope.owner_user_id] : [id, 'user', null]
    );
    return ok({ prices: rows, effective_price_minor: eff?.price_minor ?? null, scope: ing.scope });
  });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(req, { mutate: true }, async () => {
    const { id } = await params;
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const ing = await loadIng(id, user.id, isAdminScoped(user));
    if (!ing) return HTTP.notFound('Позиция не найдена');
    const right = await canManage(ing, user.id, isAdminScoped(user));
    if (!right) return HTTP.forbidden('Цену ведут владелец позиции или исполнитель для своей закупки');

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return HTTP.badRequest('Некорректное тело запроса');
    let priceMinor: number | null = null;
    if (body.price_rub != null && String(body.price_rub).trim() !== '') {
      priceMinor = parseAmountToMinorRub(String(body.price_rub));
      if (priceMinor == null) return HTTP.badRequest('Цена: некорректная сумма', 'BAD_AMOUNT');
    } else if (body.price_minor != null) {
      const p = Math.trunc(Number(body.price_minor));
      if (!Number.isInteger(p) || p < 0) return HTTP.badRequest('Цена: некорректная сумма', 'BAD_AMOUNT');
      priceMinor = p;
    }
    if (priceMinor == null) return HTTP.badRequest('Укажите закупочную цену');
    const source = typeof body.source === 'string' && body.source.trim() ? body.source.trim().slice(0, 200) : 'ручной ввод';
    const docNo = typeof body.doc_no === 'string' && body.doc_no.trim() ? body.doc_no.trim().slice(0, 100) : null;

    // Куда пишем цену:
    //  - админ с scope=global → глобальная цена по умолчанию (обновляет ingredients.price_minor);
    //  - позиция user/org → цена владельца позиции;
    //  - позиция global + исполнитель → своё перекрытие (скоуп пользователя/организации).
    const wantGlobal = isAdminScoped(user) && body.scope === 'global';
    const result = await withTransaction(async (c) => {
      if (wantGlobal || ing.scope !== 'global') {
        await c.query(
          `insert into public.ingredient_prices(ingredient_id, price_minor, purchase_unit, purchase_factor, source, doc_no, created_by)
           values ($1,$2,$3,$4,$5,$6,$7)`,
          [id, priceMinor, ing.purchase_unit, ing.purchase_factor, source, docNo, user.id]
        );
        await c.query(`update public.ingredients set price_minor = $2, price_at = now(), updated_at = now() where id = $1`, [id, priceMinor]);
        await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id, meta) values ($1,'ingredient.price_change','ingredient',$2,$3::jsonb)`,
          [user.id, id, JSON.stringify({ price_minor: priceMinor, target: wantGlobal ? 'global_default' : ing.scope })]);
        return { target: wantGlobal ? 'global_default' : ing.scope };
      }
      const scope = await ownerScopeFor(c, user.id, typeof body.org_id === 'string' && body.org_id ? body.org_id : null);
      if (!scope) return HTTP.forbidden('Нет активного участия в организации для цены склада организации');
      await c.query(
        `insert into public.ingredient_prices(ingredient_id, price_minor, purchase_unit, purchase_factor, source, doc_no,
           owner_scope, org_id, owner_user_id, created_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [id, priceMinor, ing.purchase_unit, ing.purchase_factor, source, docNo,
         scope.owner_scope, scope.org_id, scope.owner_user_id, user.id]
      );
      await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id, meta) values ($1,'ingredient.price_override','ingredient',$2,$3::jsonb)`,
        [user.id, id, JSON.stringify({ price_minor: priceMinor, owner_scope: scope.owner_scope })]);
      return { target: scope.owner_scope };
    });
    if ('status' in (result as object)) return result as never;
    return ok({
      message: 'Цена зафиксирована, история сохранена; согласованные цены заказов не пересчитываются',
      price_minor: priceMinor,
      target: (result as { target: string }).target,
    });
  });
}
