// Складские остатки (ТЗ §6): физический остаток, зарезервировано, доступный.
// Остатки — свёртка журнала (триггер warehouse_ops_apply), произвольное редактирование
// чисел в интерфейсе невозможно. Доступ: только сторона продавца (личный склад
// кондитера или склад своей организации). Покупатель склад не видит.
import { withTransaction } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { hasRole } from '@/lib/rbac';
import { resolveOwnerScope, stockRows } from '@/lib/warehouse';

const WORKSHOP_ROLES = ['conditer', 'studio', 'admin', 'super_admin'];

export async function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    if (!WORKSHOP_ROLES.some((r) => hasRole(user, r))) return HTTP.forbidden('Склад доступен исполнителям');
    const url = new URL(req.url);
    const orgId = url.searchParams.get('org_id');
    const search = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
    const onlyWithStock = url.searchParams.get('with_stock') === '1';

    return withTransaction(async (c) => {
      const scope = await resolveOwnerScope(c, { id: user.id, isPlatformAdmin: hasRole(user, 'admin') || hasRole(user, 'super_admin') }, orgId);
      if (!scope) return HTTP.forbidden('Склад недоступен: нет участия в организации');
      const list = await stockRows(c, scope, { search, onlyWithStock });
      return ok({ scope, stock: list });
    });
  });
}
