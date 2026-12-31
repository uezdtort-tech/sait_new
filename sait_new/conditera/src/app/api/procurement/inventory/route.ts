// Инвентаризация (ТЗ §8): создание со снапшотом учётных остатков, ввод фактических
// количеств, подтверждение с созданием корректирующих операций журнала.
// Повторное подтверждение не дублирует корректировки (idempotency_key на строку);
// ожидаемый остаток при подтверждении пересчитывается по текущему физическому
// (учёт параллельных операций склада между снапшотом и подтверждением).
import { withTransaction } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok, clientIp } from '@/lib/http';
import { isAdminScoped, logAudit } from '@/lib/rbac';
import { confirmInventory, createInventorySession, procurementAccess, submitInventoryCounts } from '@/lib/procurement';

const ROUND3 = (x: number) => Math.round(x * 1000) / 1000;

export async function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const url = new URL(req.url);
    const orgId = url.searchParams.get('org_id');
    return withTransaction(async (c) => {
      const access = await procurementAccess(c, { id: user.id, roles: user.roles, isPlatformAdmin: isAdminScoped(user) }, orgId);
      if (!access) return HTTP.forbidden('Инвентаризация доступна исполнителям');
      const { scope } = access;
      const rows = (await c.query(
        `select s.id, s.title, s.filter_note, s.status, s.created_at, s.confirmed_at,
                p.display_name as created_by_name, cp.display_name as confirmed_by_name,
                (select count(*)::int from public.inventory_lines l where l.session_id = s.id) as lines_count,
                (select count(*)::int from public.inventory_lines l where l.session_id = s.id and l.counted_base is not null) as counted,
                (select count(*)::int from public.inventory_lines l where l.session_id = s.id and l.counted_base is not null
                   and abs(l.counted_base - coalesce((select physical_base from public.ingredient_stock st
                       where st.owner_scope = s.owner_scope and coalesce(st.org_id::text, st.owner_user_id::text) = coalesce(s.org_id::text, s.owner_user_id::text)
                       and st.ingredient_id = l.ingredient_id), 0)) > 0.0005) as discrepancies
         from public.inventory_sessions s
         join public.profiles p on p.id = s.created_by
         left join public.profiles cp on cp.id = s.confirmed_by
         where ${scope.owner_scope === 'org' ? "s.owner_scope = 'org' and s.org_id = $1" : "s.owner_scope = 'user' and s.owner_user_id = $1"}
         order by s.created_at desc limit 50`,
        [scope.owner_scope === 'org' ? scope.org_id : scope.owner_user_id]
      )).rows;
      return ok({ scope, sessions: rows, can_act: access.canActProcurement, can_approve: access.canApprove });
    });
  });
}

export async function POST(req: Request) {
  return apiHandler(
    req,
    { mutate: true, rate: { key: `inventory-create:${clientIp(req)}`, limit: 20, windowMs: 60_000 } },
    async () => {
      const user = await currentUser();
      if (!user) return HTTP.unauthorized();
      const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body) return HTTP.badRequest('Некорректное тело запроса');
      const orgId = typeof body.org_id === 'string' && body.org_id ? body.org_id : null;
      const ingredientIds = Array.isArray(body.ingredient_ids)
        ? body.ingredient_ids.filter((x): x is string => typeof x === 'string').slice(0, 300)
        : null;

      return withTransaction(async (c) => {
        const access = await procurementAccess(c, { id: user.id, roles: user.roles, isPlatformAdmin: isAdminScoped(user) }, orgId);
        if (!access) return HTTP.forbidden('Инвентаризация доступна исполнителям');
        if (!access.canActProcurement) return HTTP.forbidden('Создание инвентаризации недоступно вашей роли');
        try {
          const res = await createInventorySession(c, {
            scope: access.scope,
            title: typeof body.title === 'string' ? body.title : undefined,
            filter_note: typeof body.filter_note === 'string' ? body.filter_note.trim().slice(0, 300) : null,
            ingredient_ids: ingredientIds,
            created_by: user.id,
            idempotency_key: typeof body.idempotency_key === 'string' && body.idempotency_key ? body.idempotency_key.slice(0, 200) : undefined,
          });
          await logAudit(user.id, 'procurement.inventory_create', 'inventory_session', res.id, { lines: res.lines });
          return ok({
            message: res.created
              ? `Инвентаризация создана: позиций в снапшоте — ${res.lines}`
              : 'Инвентаризация уже была создана ранее (идемпотентный повтор)',
            id: res.id, lines: res.lines, created: res.created,
          }, { status: res.created ? 201 : 200 });
        } catch (e) {
          const msg = (e as { message?: string }).message ?? '';
          if (msg === 'INVENTORY_EMPTY_SCOPE') return HTTP.badRequest('Нет позиций с остатками для инвентаризации');
          throw e;
        }
      });
    }
  );
}
