// Детальная партия (ТЗ §5, §7): история действий (кто/когда/что/почему), статус качества,
// списание испорченного с обязательной причиной, затронутые заказы (прослеживаемость).
// Использованная в производстве партия не удаляется — история и связи сохраняются.
import type { PoolClient } from 'pg';
import type { NextResponse } from 'next/server';
import { withTransaction } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok, clientIp } from '@/lib/http';
import { isAdminScoped, logAudit } from '@/lib/rbac';
import type { SessionUser } from '@/lib/auth/password';
import { insertWarehouseOp } from '@/lib/warehouse';
import { procurementAccess, type ProcurementAccess } from '@/lib/procurement';

type BatchLoad =
  | { error: NextResponse; batch?: undefined; access?: undefined }
  | { error?: undefined; batch: Record<string, unknown>; access: ProcurementAccess; userId: string };

async function loadBatch(c: PoolClient, batchId: string, user: SessionUser, orgId?: string | null): Promise<BatchLoad> {
  const access = await procurementAccess(c, { id: user.id, roles: user.roles, isPlatformAdmin: isAdminScoped(user) }, orgId);
  if (!access) return { error: HTTP.forbidden('Партии доступны исполнителям') };
  const { scope } = access;
  const batch = (await c.query<Record<string, unknown>>(
    `select b.*, i.name as ingredient_name, i.base_unit, s.name as supplier_name, po.number as po_number
     from public.ingredient_batches b
     join public.ingredients i on i.id = b.ingredient_id
     left join public.suppliers s on s.id = b.supplier_id
     left join public.purchase_orders po on po.id = b.po_id
     where b.id = $1 and ${scope.owner_scope === 'org' ? "b.owner_scope = 'org' and b.org_id = $2" : "b.owner_scope = 'user' and b.owner_user_id = $2"}`,
    [batchId, scope.owner_scope === 'org' ? scope.org_id : scope.owner_user_id]
  )).rows[0];
  if (!batch) return { error: HTTP.notFound('Партия не найдена') };
  return { batch, access, userId: user.id };
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const { id } = await params;
    const orgId = new URL(req.url).searchParams.get('org_id');
    return withTransaction(async (c) => {
      const loaded = await loadBatch(c, id, user, orgId);
      if (loaded.error) return loaded.error;
      const { batch, access } = loaded;
      const events = (await c.query(
        `select e.id, e.action, e.reason, e.qty_base::float8 as qty_base, e.payload, e.created_at,
                p.display_name as actor_name
         from public.batch_events e join public.profiles p on p.id = e.actor_id
         where e.batch_id = $1 order by e.created_at desc limit 100`,
        [id]
      )).rows;
      // Затронутые заказы (§7): где партия списывалась в производство
      const affectedOrders = (await c.query(
        `select distinct o.id, o.order_number, o.status, o.production_date,
                sum(wo.qty_base) over (partition by o.id)::float8 as used_total_base,
                (select min(wo2.created_at) from public.warehouse_ops wo2
                  where wo2.batch_id = $1 and wo2.order_id = o.id) as first_used_at
         from public.warehouse_ops wo
         join public.orders o on o.id = wo.order_id
         where wo.batch_id = $1 and wo.op in ('writeoff','writeoff_reserved')`,
        [id]
      )).rows;
      const ops = (await c.query(
        `select wo.id, wo.op, wo.qty_base::float8 as qty_base, wo.reason, wo.created_at,
                o.order_number, st.title as stage_title
         from public.warehouse_ops wo
         left join public.orders o on o.id = wo.order_id
         left join public.order_production_stages st on st.id = wo.stage_id
         where wo.batch_id = $1 order by wo.created_at desc limit 100`,
        [id]
      )).rows;
      return ok({ batch, events, affected_orders: affectedOrders, ops, can_act: access.canActProcurement, can_approve: access.canApprove });
    });
  });
}

const ACTIONS = new Set(['approve', 'quarantine', 'block', 'unblock', 'writeoff', 'expire_mark', 'note']);
// Разрешённые переходы статусов партии (управляемый процесс, как у закупочных документов)
const BATCH_TRANSITIONS: Record<string, string[]> = {
  pending_check: ['available', 'quarantine', 'blocked'],
  available: ['quarantine', 'blocked'],
  quarantine: ['available', 'blocked', 'written_off'],
  blocked: ['available', 'quarantine', 'written_off'],
};

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(
    req,
    { mutate: true, rate: { key: `batch-act:${clientIp(req)}`, limit: 60, windowMs: 60_000 } },
    async () => {
      const user = await currentUser();
      if (!user) return HTTP.unauthorized();
      const { id } = await params;
      const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body) return HTTP.badRequest('Некорректное тело запроса');
      const action = typeof body.action === 'string' ? body.action : '';
      if (!ACTIONS.has(action)) return HTTP.badRequest(`action: ${[...ACTIONS].join(', ')}`);
      const orgId = typeof body.org_id === 'string' && body.org_id ? body.org_id : null;
      const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : null;
      if (action !== 'note' && !reason) return HTTP.badRequest('Действие с партией требует причины (кто, почему, сколько)');

      return withTransaction(async (c) => {
        const loaded = await loadBatch(c, id, user, orgId);
        if (loaded.error) return loaded.error;
        const { batch, access, userId } = loaded;
        if (!access.canActProcurement) return HTTP.forbidden('Действия с партиями недоступны вашей роли');
        const status = String(batch.status);
        const qtyRemaining = Number(batch.remaining_base);

        // Разблокировка/выход из карантина — руководство (§12)
        if ((action === 'unblock' || action === 'approve') && !access.canApprove) {
          return HTTP.forbidden('Разблокировка партий доступна руководству организации');
        }

        const actionToStatus: Record<string, string | null> = {
          approve: 'available', quarantine: 'quarantine', block: 'blocked', unblock: 'available', expire_mark: null, writeoff: null, note: null,
        };

        if (action === 'writeoff') {
          // Списание испорченного/просроченного из доступного остатка партии (через журнал!)
          if (!['available', 'quarantine', 'blocked'].includes(status)) {
            return HTTP.conflict('Списание доступно для партий в статусе доступна/карантин/заблокирована', 'BATCH_BAD_STATUS');
          }
          let qty = Number(body.qty_base);
          if (!Number.isFinite(qty) || qty <= 0) return HTTP.badRequest('qty_base: положительное число');
          qty = Math.min(Math.round(qty * 1000) / 1000, qtyRemaining);
          if (qty <= 0) return HTTP.conflict('Остаток партии исчерпан', 'BATCH_EMPTY');
          const op = status === 'available' ? 'writeoff' : 'writeoff';
          await insertWarehouseOp(c, {
            scope: access.scope, ingredient_id: String(batch.ingredient_id), op, qty_base: qty,
            batch_id: id, batch_no: String(batch.batch_no), reason: reason ?? 'списание партии',
            actor_id: user.id, idempotency_key: typeof body.idempotency_key === 'string' && body.idempotency_key ? body.idempotency_key.slice(0, 200) : undefined,
          });
          const newStatus = qtyRemaining - qty <= 0 ? 'depleted' : status === 'quarantine' ? 'quarantine' : status === 'blocked' ? 'blocked' : status;
          await c.query(
            `update public.ingredient_batches set status = case when $2 <= 0 then 'depleted' else $3 end, updated_at = now() where id = $1`,
            [id, qtyRemaining - qty, status === 'available' ? 'available' : status]
          );
          void newStatus;
          await c.query(
            `insert into public.batch_events(batch_id, actor_id, action, reason, qty_base)
             values ($1,$2,'writeoff',$3,$4)`,
            [id, userId, reason, qty]
          );
          await logAudit(user.id, 'procurement.batch_writeoff', 'ingredient_batch', id, { qty, reason: reason?.slice(0, 100) });
          return ok({ message: `Списано из партии: ${qty} (остатки обновлены через журнал операций)` });
        }

        if (action === 'expire_mark') {
          // Пометка просрочки: доступная партия с истёкшим сроком уходит из расхода
          const newSt = 'expired';
          if (status !== 'available' && status !== 'pending_check') {
            return HTTP.conflict('Пометка просрочки доступна для доступных партий', 'BATCH_BAD_STATUS');
          }
          await c.query(`update public.ingredient_batches set status = $2, updated_at = now() where id = $1`, [id, newSt]);
          await c.query(
            `insert into public.batch_events(batch_id, actor_id, action, reason)
             values ($1,$2,'expire_mark',$3)`,
            [id, userId, reason ?? 'истёк срок годности']
          );
          return ok({ message: 'Партия помечена просроченной и исключена из доступного расхода' });
        }

        if (action === 'note') {
          await c.query(
            `insert into public.batch_events(batch_id, actor_id, action, reason)
             values ($1,$2,'note',$3)`,
            [id, userId, reason ?? 'примечание']
          );
          return ok({ message: 'Примечание зафиксировано в истории партии' });
        }

        // Смена статуса качества: approve/quarantine/block/unblock
        const target = actionToStatus[action];
        if (!target) return HTTP.badRequest('Неизвестное действие');
        if (BATCH_TRANSITIONS[status] && !BATCH_TRANSITIONS[status]?.includes(target) && status !== target) {
          return HTTP.conflict(`Недопустимый переход статуса партии: ${status} → ${target}`, 'BATCH_BAD_TRANSITION');
        }
        await c.query(
          `update public.ingredient_batches set status = $2, quality_note = coalesce($3, quality_note), updated_at = now() where id = $1`,
          [id, target, reason]
        );
        const evAction = action === 'approve' ? 'approve' : action === 'quarantine' ? 'quarantine' : action === 'block' ? 'block' : 'unblock';
        await c.query(
          `insert into public.batch_events(batch_id, actor_id, action, reason)
           values ($1,$2,$3,$4)`,
          [id, userId, evAction, reason]
        );
        await logAudit(user.id, `procurement.batch_${evAction}`, 'ingredient_batch', id, { from: status, to: target, reason: reason?.slice(0, 100) });
        return ok({ message: 'Статус партии обновлён, действие зафиксировано в истории' });
      });
    }
  );
}
