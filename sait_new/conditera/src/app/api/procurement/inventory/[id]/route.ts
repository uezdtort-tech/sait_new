// Сессия инвентаризации (ТЗ §8): детальная карточка, ввод фактических количеств,
// подтверждение/отмена. Подтверждение создаёт корректирующие операции журнала
// атомарно и идемпотентно; расхождения фиксируются с причиной.
import { withTransaction } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok, ApiFailure, clientIp } from '@/lib/http';
import { isAdminScoped, logAudit } from '@/lib/rbac';
import { confirmInventory, procurementAccess, submitInventoryCounts } from '@/lib/procurement';

const ROUND3 = (x: number) => Math.round(x * 1000) / 1000;

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const { id } = await params;
    const orgId = new URL(req.url).searchParams.get('org_id');
    return withTransaction(async (c) => {
      const access = await procurementAccess(c, { id: user.id, roles: user.roles, isPlatformAdmin: isAdminScoped(user) }, orgId);
      if (!access) return HTTP.forbidden('Инвентаризация доступна исполнителям');
      const { scope } = access;
      const sess = (await c.query<Record<string, unknown>>(
        `select s.*, p.display_name as created_by_name, cp.display_name as confirmed_by_name
         from public.inventory_sessions s
         join public.profiles p on p.id = s.created_by
         left join public.profiles cp on cp.id = s.confirmed_by
         where s.id = $1 and ${scope.owner_scope === 'org' ? "s.owner_scope = 'org' and s.org_id = $2" : "s.owner_scope = 'user' and s.owner_user_id = $2"}`,
        [id, scope.owner_scope === 'org' ? scope.org_id : scope.owner_user_id]
      )).rows[0];
      if (!sess) return HTTP.notFound('Сессия инвентаризации не найдена');
      const lines = (await c.query(
        `select l.id, l.ingredient_id, i.name as ingredient_name, i.base_unit,
                l.expected_base::float8 as expected_base, l.counted_base::float8 as counted_base, l.reason,
                coalesce(st.physical_base, 0)::float8 as current_physical_base,
                case when l.counted_base is not null then round((l.counted_base - coalesce(st.physical_base,0)))::float8 end as delta_vs_now
         from public.inventory_lines l
         join public.inventory_sessions s on s.id = l.session_id
         join public.ingredients i on i.id = l.ingredient_id
         left join public.ingredient_stock st on st.ingredient_id = l.ingredient_id
           and ( (s.owner_scope = 'org' and st.owner_scope = 'org' and st.org_id = s.org_id)
              or (s.owner_scope = 'user' and st.owner_scope = 'user' and st.owner_user_id = s.owner_user_id) )
         where l.session_id = $1 order by i.name_lower`,
        [id]
      )).rows;
      const adjustments = (await c.query(
        `select wo.id, wo.ingredient_id, i.name as ingredient_name, wo.qty_base::float8 as qty_base, wo.reason, wo.created_at,
                p.display_name as actor_name
         from public.warehouse_ops wo
         join public.ingredients i on i.id = wo.ingredient_id
         join public.profiles p on p.id = wo.actor_id
         where wo.idempotency_key like 'inventory:' || $1 || ':%'
         order by wo.created_at`,
        [id]
      )).rows;
      return ok({ session: sess, lines, adjustments, can_act: access.canActProcurement, can_confirm: access.canApprove });
    });
  });
}

// Ввод фактических количеств
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(
    req,
    { mutate: true, rate: { key: `inventory-count:${clientIp(req)}`, limit: 60, windowMs: 60_000 } },
    async () => {
      const user = await currentUser();
      if (!user) return HTTP.unauthorized();
      const { id } = await params;
      const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body) return HTTP.badRequest('Некорректное тело запроса');
      const orgId = typeof body.org_id === 'string' && body.org_id ? body.org_id : null;
      const rawCounts = Array.isArray(body.counts) ? body.counts : [];
      if (!rawCounts.length) return HTTP.badRequest('counts: массив {ingredient_id, counted_base, reason?}');

      return withTransaction(async (c) => {
        const access = await procurementAccess(c, { id: user.id, roles: user.roles, isPlatformAdmin: isAdminScoped(user) }, orgId);
        if (!access) return HTTP.forbidden('Инвентаризация доступна исполнителям');
        if (!access.canActProcurement) return HTTP.forbidden('Ввод фактических количеств недоступен вашей роли');
        const counts: { ingredient_id: string; counted_base: number; reason?: string | null }[] = [];
        for (const raw of rawCounts.slice(0, 300)) {
          const rec = raw as Record<string, unknown>;
          const ingId = typeof rec.ingredient_id === 'string' ? rec.ingredient_id : '';
          const counted = Number(rec.counted_base);
          if (!ingId) return HTTP.badRequest('counts[].ingredient_id требуется');
          if (!Number.isFinite(counted) || counted < 0) return HTTP.badRequest('counts[].counted_base: неотрицательное число');
          counts.push({
            ingredient_id: ingId,
            counted_base: ROUND3(counted),
            reason: typeof rec.reason === 'string' && rec.reason.trim() ? rec.reason.trim().slice(0, 500) : null,
          });
        }
        try {
          const res = await submitInventoryCounts(c, id, counts);
          return ok({ message: `Введено позиций: ${res.updated}`, updated: res.updated });
        } catch (e) {
          const msg = (e as { message?: string }).message ?? '';
          if (msg === 'INVENTORY_NOT_FOUND') return HTTP.notFound('Сессия инвентаризации не найдена');
          if (msg === 'INVENTORY_ALREADY_CONFIRMED') return HTTP.conflict('Инвентаризация уже подтверждена — данные не изменяются', 'INVENTORY_CONFIRMED');
          if (msg === 'INVENTORY_CANCELLED') return HTTP.conflict('Инвентаризация отменена', 'INVENTORY_CANCELLED');
          if (msg === 'INVENTORY_BAD_COUNT') return HTTP.badRequest('Фактическое количество: неотрицательное число');
          throw e;
        }
      });
    }
  );
}

// Подтверждение (canApprove) или отмена
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(
    req,
    { mutate: true, rate: { key: `inventory-confirm:${clientIp(req)}`, limit: 30, windowMs: 60_000 } },
    async () => {
      const user = await currentUser();
      if (!user) return HTTP.unauthorized();
      const { id } = await params;
      const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body) return HTTP.badRequest('Некорректное тело запроса');
      const action = typeof body.action === 'string' ? body.action : 'confirm';
      const orgId = typeof body.org_id === 'string' && body.org_id ? body.org_id : null;

      return withTransaction(async (c) => {
        const access = await procurementAccess(c, { id: user.id, roles: user.roles, isPlatformAdmin: isAdminScoped(user) }, orgId);
        if (!access) return HTTP.forbidden('Инвентаризация доступна исполнителям');
        if (!access.canApprove) return HTTP.forbidden('Подтверждение инвентаризации доступно руководству организации');

        if (action === 'cancel') {
          const r = await c.query<{ status: string }>(
            `update public.inventory_sessions set status = 'cancelled' where id = $1 and status in ('counting','review') returning status`,
            [id]
          );
          if (!r.rows[0]) return HTTP.conflict('Сессия уже подтверждена/отменена', 'INVENTORY_STATE');
          await logAudit(user.id, 'procurement.inventory_cancel', 'inventory_session', id, {});
          return ok({ message: 'Инвентаризация отменена (корректировок не создано)' });
        }
        if (action !== 'confirm') return HTTP.badRequest('action: confirm | cancel');

        try {
          const res = await confirmInventory(c, {
            session_id: id, actor_id: user.id,
            reason: typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : null,
            idempotency_key: typeof body.idempotency_key === 'string' && body.idempotency_key ? body.idempotency_key.slice(0, 200) : undefined,
          });
          await logAudit(user.id, 'procurement.inventory_confirm', 'inventory_session', id,
            { adjustments: res.adjustments, total_delta_base: res.total_delta_base });
          return ok({
            message: res.adjustments > 0
              ? `Инвентаризация подтверждена: корректирующих операций — ${res.adjustments}`
              : 'Инвентаризация подтверждена: расхождений нет',
            confirmed: true, adjustments: res.adjustments, total_delta_base: res.total_delta_base,
          });
        } catch (e) {
          const msg = (e as { message?: string }).message ?? '';
          if (msg === 'INVENTORY_NOT_FOUND') return HTTP.notFound('Сессия инвентаризации не найдена');
          if (msg === 'INVENTORY_CANCELLED') return HTTP.conflict('Инвентаризация отменена', 'INVENTORY_CANCELLED');
          if (msg.includes('Остаток ингредиента') || msg.includes('adjustment')) {
            throw new ApiFailure(409, 'INVENTORY_CONFLICT', 'Остаток изменился во время подтверждения — повторите операцию');
          }
          throw e;
        }
      });
    }
  );
}
