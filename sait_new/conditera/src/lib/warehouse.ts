// Складской контур (ТЗ §6) — серверные операции поверх журнала warehouse_ops.
// Остатки изменяет ТОЛЬКО триггер public.warehouse_ops_apply (единственная точка правды);
// здесь — валидация доступа/скоупа, идемпотентные вставки журнала и резервы заказов.
// Все функции принимают клиент транзакции (withTransaction) — атомарность обеспечивают
// транзакции вызывающих маршрутов; блокировка строки остатка внутри триггера сериализует
// конкурентные операции одного ингредиента.
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';

export type OwnerScope =
  | { owner_scope: 'user'; owner_user_id: string; org_id: null }
  | { owner_scope: 'org'; org_id: string; owner_user_id: null };

export type ScopeIdentity = { id: string; isPlatformAdmin: boolean };

// Скоуп склада для пользователя: организация (если участник) или личный склад кондитера.
// Частный кондитер ведёт ЛИЧНЫЙ склад (user), мастерская — склад организации (org).
// Роль в организации проверяется SQL-функцией org_member_role (источник истины — БД).
export async function resolveOwnerScope(
  c: PoolClient,
  identity: ScopeIdentity,
  explicitOrgId?: string | null
): Promise<OwnerScope | null> {
  if (explicitOrgId) {
    const r = await c.query<{ role: string | null }>(
      `select public.org_member_role($1::uuid, $2::uuid) as role`,
      [explicitOrgId, identity.id]
    );
    const role = r.rows[0]?.role ?? null;
    if (!role) return null;
    return { owner_scope: 'org', org_id: explicitOrgId, owner_user_id: null };
  }
  // организации, где пользователь — активный участник (для выбора контура склада)
  const orgs = await c.query<{ org_id: string }>(
    `select om.organization_id as org_id from public.organization_members om
     where om.user_id = $1 and om.status = 'active'
     order by om.created_at desc limit 1`,
    [identity.id]
  );
  const orgId = orgs.rows[0]?.org_id ?? null;
  if (orgId) return { owner_scope: 'org', org_id: orgId, owner_user_id: null };
  return { owner_scope: 'user', owner_user_id: identity.id, org_id: null };
}

export function scopeWhere(scope: OwnerScope, alias = ''): { sql: string; params: unknown[] } {
  const p = alias ? `${alias}.` : '';
  return scope.owner_scope === 'org'
    ? { sql: `${p}owner_scope = 'org' and ${p}org_id = $`, params: [scope.org_id] }
    : { sql: `${p}owner_scope = 'user' and ${p}owner_user_id = $`, params: [scope.owner_user_id] };
}

export type WarehouseOpInput = {
  scope: OwnerScope;
  ingredient_id: string;
  op: 'receipt' | 'purchase' | 'writeoff' | 'writeoff_reserved' | 'reserve' | 'unreserve' | 'transfer_in' | 'transfer_out' | 'adjustment';
  qty_base: number;                       // положительное, для adjustment — со знаком
  batch_no?: string | null;
  batch_id?: string | null;               // партия (§6 прослеживаемость: списание по партии)
  expires_at?: string | null;             // YYYY-MM-DD
  reason?: string | null;
  order_id?: string | null;
  reservation_id?: string | null;
  stage_id?: string | null;
  unit_price_minor?: number | null;
  supplier_id?: string | null;
  doc_no?: string | null;
  idempotency_key?: string;
  actor_id: string;
  note?: string | null;
};

export type WarehouseOpResult = { id: string; created: boolean };

// Идемпотентная вставка операции журнала: повторный вызов с тем же idempotency_key
// возвращает существующую операцию (created=false) и НЕ применяет количество повторно
// (триггер срабатывает только при фактической вставке).
export async function insertWarehouseOp(c: PoolClient, op: WarehouseOpInput): Promise<WarehouseOpResult> {
  const key = op.idempotency_key ?? `${op.actor_id}:${op.op}:${op.ingredient_id}:${randomUUID()}`;
  const existing = await c.query<{ id: string }>(
    `select id from public.warehouse_ops where idempotency_key = $1`,
    [key]
  );
  if (existing.rows[0]) return { id: existing.rows[0].id, created: false };
  const ins = await c.query<{ id: string }>(
    `insert into public.warehouse_ops(owner_scope, owner_user_id, org_id, ingredient_id, op, qty_base,
       batch_no, expires_at, reason, order_id, reservation_id, stage_id, unit_price_minor, supplier_id, doc_no,
       batch_id, idempotency_key, actor_id, note)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
     returning id`,
    [
      op.scope.owner_scope, op.scope.owner_user_id, op.scope.org_id, op.ingredient_id, op.op, op.qty_base,
      op.batch_no ?? null, op.expires_at ?? null, op.reason ?? null, op.order_id ?? null,
      op.reservation_id ?? null, op.stage_id ?? null, op.unit_price_minor ?? null, op.supplier_id ?? null,
      op.doc_no ?? null, op.batch_id ?? null, key, op.actor_id, op.note ?? null,
    ]
  );
  const id = ins.rows[0]?.id;
  if (!id) throw new Error('WAREHOUSE_OP_INSERT_NO_RESULT');
  return { id, created: true };
}

// Остатки с информацией об ингредиенте (физический / зарезервировано / доступный)
export async function stockRows(c: PoolClient, scope: OwnerScope, opts?: { search?: string; onlyWithStock?: boolean }) {
  const params: unknown[] = [];
  const join = scope.owner_scope === 'org'
    ? `left join public.ingredient_stock s on s.ingredient_id = i.id and s.owner_scope = 'org' and s.org_id = $1`
    : `left join public.ingredient_stock s on s.ingredient_id = i.id and s.owner_scope = 'user' and s.owner_user_id = $1`;
  params.push(scope.owner_scope === 'org' ? scope.org_id : scope.owner_user_id);
  const conditions: string[] = ['i.is_active = true'];
  if (opts?.search) {
    params.push(`%${opts.search.toLowerCase()}%`);
    conditions.push(`i.name_lower like $${params.length}`);
  }
  const rows = await c.query(
    `select i.id as ingredient_id, i.name, i.category, i.base_unit, i.purchase_unit, i.purchase_factor,
            i.allergens, i.storage, i.shelf_life_days, i.price_minor, i.price_at, i.supplier_id,
            coalesce(s.physical_base, 0)::float8 as physical_base,
            coalesce(s.reserved_base, 0)::float8 as reserved_base,
            (coalesce(s.physical_base, 0) - coalesce(s.reserved_base, 0))::float8 as available_base,
            s.updated_at
     from public.ingredients i
     ${join}
     where ${conditions.join(' and ')}
       ${opts?.onlyWithStock ? 'and s.id is not null' : ''}
     order by (coalesce(s.physical_base,0) > 0) desc nulls last, i.name_lower
     limit 500`,
    params
  );
  return rows.rows;
}

// Активный резерв заказа по ингредиенту
export async function activeReservation(c: PoolClient, orderId: string, ingredientId: string) {
  const r = await c.query<{ id: string; qty_base: string; consumed_base: string; status: string }>(
    `select id, qty_base::text as qty_base, consumed_base::text as consumed_base, status
     from public.order_reservations
     where order_id = $1 and ingredient_id = $2 and status = 'active'`,
    [orderId, ingredientId]
  );
  return r.rows[0] ?? null;
}

// Освободить активные резервы заказа (отмена заказа, явное освобождение).
// Идемпотентно: неактивные резервы пропускаются; операции unreserve получают
// детерминированный ключ release:<reservationId> — повтор не применяет количество.
export async function releaseOrderReservations(
  c: PoolClient,
  scope: OwnerScope,
  orderId: string,
  actorId: string,
  reason: string
): Promise<number> {
  const active = await c.query<{ id: string; ingredient_id: string; qty_base: string; consumed_base: string }>(
    `select id, ingredient_id, qty_base::text as qty_base, consumed_base::text as consumed_base
     from public.order_reservations
     where order_id = $1 and status = 'active' for update`,
    [orderId]
  );
  let released = 0;
  for (const r of active.rows) {
    const remaining = Math.round((Number(r.qty_base) - Number(r.consumed_base)) * 1000) / 1000;
    await c.query(
      `update public.order_reservations set status = 'released', released_at = now()
       where id = $1 and status = 'active'`,
      [r.id]
    );
    if (remaining > 0) {
      await insertWarehouseOp(c, {
        scope, ingredient_id: r.ingredient_id, op: 'unreserve',
        qty_base: remaining, order_id: orderId, reservation_id: r.id,
        reason, actor_id: actorId, idempotency_key: `release:${r.id}`,
      });
    }
    released++;
  }
  return released;
}

// Параметры склада для заказа: скоуп владельца заказа (частный кондитер → user, организация → org)
export function ownerScopeForOrder(order: { conditer_id: string; org_id: string | null }): OwnerScope {
  if (order.org_id) return { owner_scope: 'org', org_id: order.org_id, owner_user_id: null };
  return { owner_scope: 'user', owner_user_id: order.conditer_id, org_id: null };
}

// Проверка: пользователь может вести склад заказа (сторона продавца с orders_act)
// или это его личный склад.
export function canManageWarehouseScope(scope: OwnerScope, user: { id: string }, orgRole: string | null): boolean {
  if (scope.owner_scope === 'user') return scope.owner_user_id === user.id;
  return orgRole != null; // участник организации с любой активной ролью видит склад; запись проверяется маршрутом
}
