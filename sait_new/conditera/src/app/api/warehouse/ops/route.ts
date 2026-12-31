// Журнал складских операций (ТЗ §6): поступление/закупка, списание, корректировка с
// причиной, перемещение. Все операции — идемпотентные вставки в warehouse_ops
// (append-only); остатки меняет только триггер. Атомарность — транзакция.
// Перемещение между складами (личный ↔ организации) — пара transfer_out/transfer_in
// с общим idempotency-ключом: обе операции выполняются или не выполняются вместе.
import { withTransaction, query } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok, clientIp } from '@/lib/http';
import { hasRole, logAudit } from '@/lib/rbac';
import { insertWarehouseOp, resolveOwnerScope, type OwnerScope } from '@/lib/warehouse';
import { ApiFailure } from '@/lib/http';
import { parseQtyInput } from '@/lib/units';
import { parseAmountToMinorRub } from '@/lib/money';

const WORKSHOP_ROLES = ['conditer', 'studio', 'admin', 'super_admin'];
const OPS = new Set(['receipt', 'purchase', 'writeoff', 'adjustment']);

export async function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    if (!WORKSHOP_ROLES.some((r) => hasRole(user, r))) return HTTP.forbidden('Журнал доступен исполнителям');
    const url = new URL(req.url);
    const limit = Math.min(200, Math.max(1, Math.trunc(Number(url.searchParams.get('limit') ?? 50)) || 50));
    const ingredientId = url.searchParams.get('ingredient_id');
    const orgId = url.searchParams.get('org_id');

    return withTransaction(async (c) => {
      const scope = await resolveOwnerScope(c, { id: user.id, isPlatformAdmin: hasRole(user, 'admin') }, orgId);
      if (!scope) return HTTP.forbidden('Склад недоступен: нет участия в организации');
      const params: unknown[] = [];
      let ownerSql: string;
      if (scope.owner_scope === 'org') {
        params.push(scope.org_id);
        ownerSql = `o.owner_scope = 'org' and o.org_id = $${params.length}`;
      } else {
        params.push(scope.owner_user_id);
        ownerSql = `o.owner_scope = 'user' and o.owner_user_id = $${params.length}`;
      }
      if (ingredientId) {
        params.push(ingredientId);
        ownerSql += ` and o.ingredient_id = $${params.length}`;
      }
      const rows = await c.query(
        `select o.id, o.op, o.qty_base::float8 as qty_base, o.batch_no, o.expires_at, o.reason,
                o.order_id, o.doc_no, o.unit_price_minor, o.note, o.created_at,
                i.name as ingredient_name, i.base_unit,
                p.display_name as actor_name, s.name as supplier_name
         from public.warehouse_ops o
         join public.ingredients i on i.id = o.ingredient_id
         join public.profiles p on p.id = o.actor_id
         left join public.suppliers s on s.id = o.supplier_id
         where ${ownerSql}
         order by o.created_at desc limit ${limit}`,
        params
      );
      return ok({ scope, ops: rows.rows });
    });
  });
}

export async function POST(req: Request) {
  return apiHandler(
    req,
    { mutate: true, rate: { key: `wh-op:${clientIp(req)}`, limit: 60, windowMs: 60_000 } },
    async () => {
      const user = await currentUser();
      if (!user) return HTTP.unauthorized();
      if (!WORKSHOP_ROLES.some((r) => hasRole(user, r))) return HTTP.forbidden('Складские операции выполняют исполнители');
      const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body) return HTTP.badRequest('Некорректное тело запроса');
      const op = typeof body.op === 'string' ? body.op : '';
      // Перемещение между складами: личный склад ↔ склад организации (если участник обеих).
      const isTransfer = op === 'transfer';
      if (!OPS.has(op) && !isTransfer) return HTTP.badRequest(`op поддерживает: receipt, purchase, writeoff, adjustment, transfer`);
      const ingredientId = typeof body.ingredient_id === 'string' ? body.ingredient_id : '';
      if (!ingredientId) return HTTP.badRequest('Требуется ingredient_id');
      const qtyInput = parseQtyInput(String(body.qty ?? ''));
      if (!qtyInput) return HTTP.badRequest('Количество: число и единица (например «2.5 кг», «500 г», «3 шт»)');
      const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : null;
      if (op === 'adjustment' && !reason) return HTTP.badRequest('Корректировка требует причины');
      const batchNo = typeof body.batch_no === 'string' && body.batch_no.trim() ? body.batch_no.trim().slice(0, 100) : null;
      const expiresAt = typeof body.expires_at === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.expires_at) ? body.expires_at : null;
      const docNo = typeof body.doc_no === 'string' && body.doc_no.trim() ? body.doc_no.trim().slice(0, 100) : null;
      const supplierId = typeof body.supplier_id === 'string' && body.supplier_id ? body.supplier_id : null;
      let unitPriceMinor: number | null = null;
      if (body.unit_price_rub != null && String(body.unit_price_rub).trim() !== '') {
        unitPriceMinor = parseAmountToMinorRub(String(body.unit_price_rub));
        if (unitPriceMinor == null) return HTTP.badRequest('Цена закупки: некорректная сумма', 'BAD_AMOUNT');
      } else if (body.unit_price_minor != null) {
        const p = Math.trunc(Number(body.unit_price_minor));
        unitPriceMinor = Number.isInteger(p) && p >= 0 ? p : null;
      }
      const idempotencyKey = typeof body.idempotency_key === 'string' && body.idempotency_key ? body.idempotency_key.slice(0, 200) : undefined;
      const orgId = typeof body.org_id === 'string' && body.org_id ? body.org_id : null;

      const result = await withTransaction(async (c) => {
        const scope = await resolveOwnerScope(c, { id: user.id, isPlatformAdmin: hasRole(user, 'admin') }, orgId);
        if (!scope) throw new ApiFailure(403, 'WAREHOUSE_FORBIDDEN', 'Склад недоступен: нет участия в организации');

        if (isTransfer) {
          const targetOrgId = typeof body.target_org_id === 'string' && body.target_org_id ? body.target_org_id : null;
          let target: OwnerScope;
          if (targetOrgId) {
            const role = (await c.query<{ role: string | null }>(`select public.org_member_role($1::uuid,$2::uuid) as role`, [targetOrgId, user.id])).rows[0]?.role ?? null;
            if (!role) throw new ApiFailure(403, 'TRANSFER_FORBIDDEN', 'Перемещение доступно только между своими складами');
            target = { owner_scope: 'org', org_id: targetOrgId, owner_user_id: null };
          } else {
            if (scope.owner_scope === 'user') throw new ApiFailure(400, 'SAME_SCOPE', 'Источник и назначение совпадают (личный склад)');
            target = { owner_scope: 'user', owner_user_id: user.id, org_id: null };
          }
          if (scope.owner_scope === target.owner_scope && scope.owner_scope === 'org' && scope.org_id === target.org_id) {
            throw new ApiFailure(400, 'SAME_SCOPE', 'Источник и назначение совпадают');
          }
          const baseKey = idempotencyKey ?? `tr:${user.id}:${Date.now()}`;
          await insertWarehouseOp(c, {
            scope, ingredient_id: ingredientId, op: 'transfer_out', qty_base: qtyInput.qty,
            reason: reason ?? 'перемещение между складами', actor_id: user.id,
            idempotency_key: `${baseKey}:out`, batch_no: batchNo, expires_at: expiresAt,
          });
          const inOp = await insertWarehouseOp(c, {
            scope: target, ingredient_id: ingredientId, op: 'transfer_in', qty_base: qtyInput.qty,
            reason: reason ?? 'перемещение между складами', actor_id: user.id,
            idempotency_key: `${baseKey}:in`, batch_no: batchNo, expires_at: expiresAt,
          });
          return { created: inOp.created, id: inOp.id };
        }

        // Ингредиент должен быть видим скоупу склада
        const ing = (await c.query<{ id: string; scope: string; org_id: string | null; owner_user_id: string | null }>(
          `select id, scope, org_id, owner_user_id from public.ingredients where id = $1 and is_active`,
          [ingredientId]
        )).rows[0];
        if (!ing) throw new ApiFailure(404, 'INGREDIENT_NOT_FOUND', 'Позиция номенклатуры не найдена');
        const visible = ing.scope === 'global'
          || (ing.scope === 'user' && ing.owner_user_id === user.id)
          || (ing.scope === 'org' && scope.owner_scope === 'org' && ing.org_id === scope.org_id)
          || (ing.scope === 'user' && scope.owner_scope === 'user' && ing.owner_user_id === scope.owner_user_id);
        if (!visible) throw new ApiFailure(403, 'INGREDIENT_FOREIGN', 'Позиция не принадлежит этому складу');
        if (supplierId) {
          const sup = (await c.query<{ n: number }>(
            `select count(*)::int as n from public.suppliers
             where id = $1 and (($2::uuid is not null and org_id = $2) or ($3::uuid is not null and owner_user_id = $3))`,
            [supplierId, scope.org_id, scope.owner_user_id]
          )).rows[0]?.n ?? 0;
          if (sup === 0) throw new ApiFailure(400, 'SUPPLIER_FOREIGN', 'Поставщик не принадлежит этому складу');
        }
        const res = await insertWarehouseOp(c, {
          scope,
          ingredient_id: ingredientId,
          op: op as 'receipt' | 'purchase' | 'writeoff' | 'adjustment',
          qty_base: op === 'adjustment' ? (String(body.qty).trim().startsWith('-') ? -qtyInput.qty : qtyInput.qty) : qtyInput.qty,
          batch_no: batchNo,
          expires_at: expiresAt,
          reason,
          unit_price_minor: unitPriceMinor,
          supplier_id: supplierId,
          doc_no: docNo,
          idempotency_key: idempotencyKey,
          actor_id: user.id,
          note: typeof body.note === 'string' ? body.note.trim().slice(0, 500) : null,
        });
        return { created: res.created, id: res.id };
      });
      return ok({
        message: result.created
          ? 'Операция зафиксирована в журнале, остатки обновлены'
          : 'Операция уже была применена ранее (идемпотентный повтор)',
        op_id: (result as { id: string }).id,
        idempotent: !result.created,
      });
    }
  );
}
