// §4/§5: назначение и смена ответственного сотрудника по заказу организации.
// Владелец заказа не меняется (conditer_id/org_id неизменны); полномочие orders_assign
// есть у owner/admin/manager. Назначить можно только активного участника той же организации.
import { withTransaction, queryOne } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { logAudit } from '@/lib/rbac';
import { orgCan } from '@/lib/org-access';

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return apiHandler(req, { mutate: true }, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const { id } = await ctx.params;
    const body = await req.json().catch(() => null);
    const assigneeId = body && typeof body.user_id === 'string' ? body.user_id.trim() : '';
    if (!assigneeId) return HTTP.badRequest('Требуется user_id сотрудника организации');

    const order = await queryOne<{ id: string; org_id: string | null; client_id: string; conditer_id: string }>(
      `select id, org_id, client_id, conditer_id from public.orders where id = $1`,
      [id]
    );
    if (!order) return HTTP.notFound('Заказ не найден');
    if (!order.org_id) return HTTP.conflict('Заказ принадлежит частному кондитеру — ответственный не назначается', 'NOT_ORG_ORDER');
    // Покупатель и чужие сотрудники организации не имеют права назначения
    if (order.client_id === user.id || order.conditer_id === user.id) {
      return HTTP.forbidden('Назначение ответственного выполняет сотрудник организации-продавца', 'WRONG_PARTY');
    }
    if (!(await orgCan(order.org_id, user.id, 'orders_assign'))) {
      return HTTP.forbidden('Назначать ответственного могут владелец, администратор или менеджер организации', 'NO_CAPABILITY');
    }

    const result = await withTransaction(async (c) => {
      // Назначаемый — активный участник той же организации (не произвольный пользователь)
      const member = (await c.query<{ user_id: string }>(
        `select user_id from public.organization_members
          where organization_id = $1 and user_id = $2::uuid and status = 'active'`,
        [order.org_id, assigneeId]
      )).rows[0];
      if (!member) return { status: 'NOT_MEMBER' as const };

      const res = await c.query<{ assigned_user_id: string }>(
        `update public.orders set assigned_user_id = $2::uuid, updated_at = now() where id = $1 returning assigned_user_id`,
        [id, assigneeId]
      );
      await c.query(
        `insert into public.order_status_history(order_id, from_status, to_status, actor_id, note)
         values ($1, (select status from public.orders where id = $1), (select status from public.orders where id = $1), $2, $3)`,
        [id, user.id, assigneeId === user.id ? 'Взял заказ в работу (ответственный)' : `Назначен ответственный сотрудник (${assigneeId.slice(0, 8)})`]
      );
      return { status: 'OK' as const, assigned: res.rows[0]!.assigned_user_id };
    });

    if (result.status === 'NOT_MEMBER') {
      return HTTP.forbidden('Назначить можно только активного участника этой организации', 'NOT_MEMBER');
    }
    await logAudit(user.id, 'order.assign', 'order', id, { org_id: order.org_id, assignee_id: assigneeId });
    return ok({ message: 'Ответственный сотрудник назначен', assigned_user_id: result.assigned });
  });
}
