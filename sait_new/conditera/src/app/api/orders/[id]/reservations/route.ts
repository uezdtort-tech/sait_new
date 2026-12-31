// Резервирование ингредиентов под заказ (ТЗ §6, сценарий §15 п.9).
// POST — резервирование доступного остатка по позициям потребности; идемпотентно
// (повторный запрос с тем же ключом не создаёт дубль, частичный резерв не удваивается);
// недостаток НЕ блокирует резерв: зарезервированное фиксируется, остаток попадает
// в потребность закупки (ответ возвращает shortfall).
// DELETE — освобождение всех активных резервов (отмена заказа, перераспределение).
// Атомарность: транзакция + блокировка строки остатка в триггере журнала.
import { randomUUID } from 'node:crypto';
import { withTransaction } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { logAudit } from '@/lib/rbac';
import { conditerAccess } from '@/lib/org-access';
import { loadOrder, orderRequirementsWithStock } from '@/lib/production-orders';
import { insertWarehouseOp, ownerScopeForOrder } from '@/lib/warehouse';

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(req, {}, async () => {
    const { id } = await params;
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const order = await loadOrder(id);
    if (!order) return HTTP.notFound('Заказ не найден');
    const access = await conditerAccess(order, user.id);
    if (!access) return HTTP.forbidden('Резервы видны стороне исполнителя');
    const rows = await withTransaction(async (c) =>
      (await c.query(
        `select r.id, r.ingredient_id, i.name, r.qty_base::float8 as qty_base, r.consumed_base::float8 as consumed_base,
                r.status, r.created_at, r.released_at, r.consumed_at
         from public.order_reservations r join public.ingredients i on i.id = r.ingredient_id
         where r.order_id = $1 order by r.created_at`,
        [id]
      )).rows
    );
    return ok({ reservations: rows });
  });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(req, { mutate: true }, async () => {
    const { id } = await params;
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const order = await loadOrder(id);
    if (!order) return HTTP.notFound('Заказ не найден');
    const access = await conditerAccess(order, user.id);
    if (!access) return HTTP.forbidden('Резервирует сторона исполнителя');
    if (['completed', 'cancelled', 'rejected'].includes(order.status)) {
      return HTTP.conflict('Заказ закрыт — резервирование недоступно', 'ORDER_CLOSED');
    }
    const body = (await req.json().catch(() => null)) as { idempotency_key?: string; ingredient_ids?: string[] } | null;
    const idempotencyBase = body?.idempotency_key?.trim() || `reserve:${id}:${randomUUID()}`;

    const reqs = await orderRequirementsWithStock(order);
    const scope = ownerScopeForOrder(order);

    const result = await withTransaction(async (c) => {
      const reserved: { ingredient_id: string; name: string; qty: number; unit: string }[] = [];
      const shortfall: { ingredient_id: string; name: string; qty: number; unit: string }[] = [];
      const skipped: string[] = [];
      for (const line of reqs.lines) {
        if (body?.ingredient_ids && !body.ingredient_ids.includes(line.ingredient_id)) continue;
        if (line.to_buy > 0 && line.available - line.reserved_for_order <= 0) {
          shortfall.push({ ingredient_id: line.ingredient_id, name: line.name, qty: line.to_buy, unit: line.unit });
          continue;
        }
        // Резервируем доступную потребность: min(требуется−уже зарезервировано, доступно)
        const stillNeeded = Math.round((line.required - line.reserved_for_order) * 1000) / 1000;
        const canReserve = Math.min(stillNeeded, Math.max(0, line.available - line.reserved_for_order));
        if (canReserve <= 0) {
          skipped.push(line.name);
          continue;
        }
        // Активный резерв уже существует → добираем только разницу (идемпотентно по операции)
        const existing = (await c.query<{ id: string; qty_base: string; consumed_base: string }>(
          `select id, qty_base::text as qty_base, consumed_base::text as consumed_base
           from public.order_reservations
           where order_id = $1 and ingredient_id = $2 and status = 'active'`,
          [id, line.ingredient_id]
        )).rows[0];
        if (existing) {
          const have = Number(existing.qty_base);
          const addQty = Math.min(canReserve, Math.round((line.required - have) * 1000) / 1000);
          if (addQty <= 0) {
            skipped.push(line.name);
            continue;
          }
          await c.query(`update public.order_reservations set qty_base = qty_base + $2 where id = $1`, [existing.id, addQty]);
          await insertWarehouseOp(c, {
            scope, ingredient_id: line.ingredient_id, op: 'reserve', qty_base: addQty,
            order_id: id, reservation_id: existing.id, reason: 'дозаказ резерва',
            actor_id: user.id, idempotency_key: `${idempotencyBase}:${line.ingredient_id}:add`,
          });
          reserved.push({ ingredient_id: line.ingredient_id, name: line.name, qty: have + addQty, unit: line.unit });
          continue;
        }
        const ins = await c.query<{ id: string }>(
          `insert into public.order_reservations(order_id, ingredient_id, owner_scope, org_id, owner_user_id, qty_base, idempotency_key, created_by)
           values ($1,$2,$3,$4,$5,$6,$7,$8)
           on conflict (order_id, ingredient_id) where status = 'active' do nothing
           returning id`,
          [id, line.ingredient_id, scope.owner_scope, scope.org_id, scope.owner_user_id, canReserve,
           `${idempotencyBase}:${line.ingredient_id}`, user.id]
        ).catch((e: { code?: string }) => {
          // Идемпотентный повтор с тем же ключом (конкурентный или повторный запрос):
          // 23505 по уникальному idempotency_key — вернуть существующий резерв
          if (e?.code === '23505') return { rows: [] as { id: string }[] };
          throw e;
        });
        if (!ins.rows[0]) {
          skipped.push(line.name); // конкурентный запрос создал резерв — не дублируем
          continue;
        }
        await insertWarehouseOp(c, {
          scope, ingredient_id: line.ingredient_id, op: 'reserve', qty_base: canReserve,
          order_id: id, reservation_id: ins.rows[0].id, reason: 'резерв под заказ',
          actor_id: user.id, idempotency_key: `${idempotencyBase}:${line.ingredient_id}`,
        });
        reserved.push({ ingredient_id: line.ingredient_id, name: line.name, qty: canReserve, unit: line.unit });
        if (line.to_buy > 0) {
          shortfall.push({ ingredient_id: line.ingredient_id, name: line.name, qty: line.to_buy, unit: line.unit });
        }
      }
      return { reserved, shortfall, skipped };
    });

    await logAudit(user.id, 'warehouse.reserve', 'order', id,
      { reserved: result.reserved.length, shortfall: result.shortfall.length, order_number: order.order_number });
    return ok({
      ...result,
      message: result.reserved.length === 0 && result.shortfall.length > 0
        ? 'Свободного остатка недостаточно — позиции включены в потребность закупки'
        : 'Резервирование выполнено',
    });
  });
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(req, { mutate: true }, async () => {
    const { id } = await params;
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const order = await loadOrder(id);
    if (!order) return HTTP.notFound('Заказ не найден');
    const access = await conditerAccess(order, user.id);
    if (!access) return HTTP.forbidden('Освобождает резервы сторона исполнителя');
    const scope = ownerScopeForOrder(order);
    const released = await withTransaction(async (c) => {
      const { releaseOrderReservations } = await import('@/lib/warehouse');
      return releaseOrderReservations(c, scope, id, user.id, 'освобождение резервов заказа');
    });
    await logAudit(user.id, 'warehouse.reserve_release', 'order', id, { released, order_number: order.order_number });
    return ok({ released, message: `Освобождено резервов: ${released}` });
  });
}
