// Отметка выполнения технологического этапа заказа (производственная инструкция).
// Доступ: только сторона продавца с orders_act (кондитер-владелец или участник организации).
// Покупатель этапы не отмечает — он видит прогресс в read-only.
import { query, queryOne } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { logAudit } from '@/lib/rbac';
import { conditerAccess } from '@/lib/org-access';

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(req, { mutate: true }, async () => {
    const { id } = await params;
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const body = (await req.json().catch(() => null)) as { rev?: number; n?: number; done?: boolean } | null;
    const rev = Math.trunc(Number(body?.rev));
    const n = Math.trunc(Number(body?.n));
    if (!Number.isFinite(rev) || rev < 0) return HTTP.badRequest('Требуется номер редакции (rev)');
    if (!Number.isFinite(n) || n < 1) return HTTP.badRequest('Требуется номер этапа (n)');
    const done = body?.done !== false;

    const order = await queryOne<{ id: string; client_id: string; conditer_id: string; org_id: string | null; status: string; order_number: string }>(
      `select id, client_id, conditer_id, org_id, status, order_number from public.orders where id = $1`,
      [id]
    );
    if (!order) return HTTP.notFound('Заказ не найден');
    const sellerAccess = await conditerAccess(order, user.id);
    if (!sellerAccess) return HTTP.forbidden('Отмечать этапы может только сторона исполнителя');

    if (['completed', 'cancelled', 'rejected'].includes(order.status)) {
      return HTTP.conflict('Заказ закрыт — отметки этапов недоступны', 'ORDER_CLOSED');
    }

    const stage = await queryOne<{ id: string; title: string; done_at: string | null }>(
      `select id, title, done_at from public.order_production_stages where order_id = $1 and rev = $2 and n = $3`,
      [id, rev, n]
    );
    if (!stage) return HTTP.notFound('Этап не найден');

    const upd = done
      ? await queryOne<{ id: string }>(
          `update public.order_production_stages set done_at = now(), done_by = $2 where id = $1 and done_at is null returning id`,
          [stage.id, user.id]
        )
      : await queryOne<{ id: string }>(
          `update public.order_production_stages set done_at = null, done_by = null where id = $1 and done_at is not null returning id`,
          [stage.id]
        );
    if (!upd) {
      return ok({ message: done ? 'Этап уже отмечен выполненным' : 'Этап уже снят с выполнения', idempotent: true });
    }
    await logAudit(user.id, done ? 'production.stage_done' : 'production.stage_undo', 'order', id,
      { rev, n, title: stage.title.slice(0, 120), order_number: order.order_number });
    return ok({ message: done ? 'Этап выполнен' : 'Отметка выполнения снята', rev, n, done });
  });
}
