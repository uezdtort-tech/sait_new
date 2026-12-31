// Производственный план заказа (ТЗ §8): плановая дата производства. Исполнитель
// назначается существующим маршрутом /api/orders/[id]/assign (полномочия организации);
// здесь — только дата. Права: частный кондитер (свой заказ) или участник организации
// с orders_assign (планирование — функция руководителя).
import { withTransaction } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { logAudit } from '@/lib/rbac';
import { conditerAccess, orgCan } from '@/lib/org-access';
import { loadOrder } from '@/lib/production-orders';

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(req, { mutate: true }, async () => {
    const { id } = await params;
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const order = await loadOrder(id);
    if (!order) return HTTP.notFound('Заказ не найден');
    const body = (await req.json().catch(() => null)) as { production_date?: string | null } | null;
    if (!body) return HTTP.badRequest('Некорректное тело запроса');
    let date: string | null = null;
    if (body.production_date != null && String(body.production_date).trim() !== '') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(body.production_date))) return HTTP.badRequest('Дата: формат YYYY-MM-DD');
      date = String(body.production_date);
    }

    // Право планирования: частный кондитер — владелец заказа; организация — orders_assign
    const access = await conditerAccess(order, user.id);
    let canPlan = access === 'owner';
    if (!canPlan && order.org_id && access) canPlan = await orgCan(order.org_id, user.id, 'orders_assign');
    if (!canPlan) return HTTP.forbidden('Планировать дату может кондитер-владелец или руководитель с правом назначения');

    await withTransaction(async (c) => {
      await c.query(`update public.orders set production_date = $2, updated_at = now() where id = $1`, [id, date]);
      await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id, meta) values ($1,'production.plan_date','order',$2,$3::jsonb)`,
        [user.id, id, JSON.stringify({ production_date: date, order_number: order.order_number })]);
    });
    return ok({ production_date: date, message: date ? 'Дата производства установлена' : 'Дата производства снята' });
  });
}
