// Удаление собственного желания из истории (ТЗ §5 «История желаний»): только владелец.
// Серверная проверка владельца обязательна; RLS — последняя линия защиты.
import { withTransaction, queryOne } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return apiHandler(req, { mutate: true }, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const { id } = await ctx.params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) return HTTP.badRequest('Некорректный идентификатор желания');

    const wish = await queryOne<{ id: string; user_id: string }>(
      `select id, user_id from public.wishes where id = $1`,
      [id]
    );
    if (!wish) return HTTP.notFound('Желание не найдено');
    if (wish.user_id !== user.id) return HTTP.forbidden('Удалять можно только свои желания', 'WRONG_OWNER');

    await withTransaction(async (c) => {
      await c.query(`delete from public.wishes where id = $1 and user_id = $2`, [id, user.id]);
      await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id) values ($1::uuid,'wish.deleted','wish',$2)`, [user.id, id]);
    });
    return ok({ deleted: true, id });
  });
}
