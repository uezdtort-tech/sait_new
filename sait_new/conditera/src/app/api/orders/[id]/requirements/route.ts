// Потребность заказа в ингредиентах (ТЗ §7): из неизменяемого снимка спецификации
// (технологические привязки рецептур) через карту связей с номенклатурой. Для каждой
// позиции: требуемое количество / физический остаток / резервы / доступно / докупить.
// Доступ: только сторона продавца (покупатель не видит внутреннюю экономику).
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { withTransaction } from '@/lib/db';
import { isAdminScoped } from '@/lib/rbac';
import { conditerViewAccess } from '@/lib/org-access';
import { loadOrder, orderRequirementsWithStock } from '@/lib/production-orders';

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(req, {}, async () => {
    const { id } = await params;
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const order = await loadOrder(id);
    if (!order) return HTTP.notFound('Заказ не найден');
    const access = await conditerViewAccess(order, user.id);
    if (!access && !isAdminScoped(user)) return HTTP.forbidden('Требования по материалам доступны стороне исполнителя');

    const result = await withTransaction(async (c) => {
      void c;
      return orderRequirementsWithStock(order);
    });
    const tech = (order.production_spec as { tech?: { warnings?: string[] } } | null)?.tech;
    return ok({
      order_id: order.id,
      order_number: order.order_number,
      status: order.status,
      has_spec: Boolean(tech),
      bindings: result.bindings,
      recipe_titles: [...result.recipeTitles.entries()],
      planned_minutes: result.plannedMinutes,
      lines: result.lines,
      unmapped: result.unmapped,
      spec_warnings: tech?.warnings ?? [],
      insufficient: result.lines.filter((l) => !l.enough).length,
    });
  });
}
