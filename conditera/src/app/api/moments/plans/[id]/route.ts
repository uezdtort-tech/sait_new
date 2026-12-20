// Управление планом: переименование, дата, статус; удаление. Владелец — только автор.
import { withTransaction, queryOne } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return apiHandler(req, { mutate: true }, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const { id } = await ctx.params;
    const body = (await req.json().catch(() => null)) as
      { title?: string; event_date?: string | null; guests?: number | null; notes?: string; status?: string } | null;
    const plan = await queryOne<{ user_id: string }>(
      `select user_id from public.event_plans where id = $1`,
      [id]
    );
    if (!plan) return HTTP.notFound('План не найден');
    if (plan.user_id !== user.id) return HTTP.forbidden('План принадлежит другому пользователю', 'WRONG_OWNER');

    if (body?.status && !['planning', 'completed', 'cancelled'].includes(body.status)) {
      return HTTP.badRequest('Статус: planning | completed | cancelled');
    }
    const title = body?.title != null ? String(body.title).trim().slice(0, 120) : null;
    if (title !== null && !title) return HTTP.badRequest('Название не может быть пустым');
    const guests = body?.guests != null ? Math.trunc(Number(body.guests)) : null;
    if (guests != null && (!Number.isSafeInteger(guests) || guests < 1 || guests > 500)) {
      return HTTP.badRequest('Гостей: целое число от 1 до 500');
    }
    const eventDate = body?.event_date === null
      ? null
      : typeof body?.event_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.event_date) ? body.event_date : undefined;

    await withTransaction(async (c) => {
      await c.query(
        `update public.event_plans set
           title = coalesce($2, title),
           event_date = case when $3::boolean then $4::date else event_date end,
           guests = coalesce($5, guests),
           notes = coalesce($6, notes),
           status = coalesce($7, status),
           updated_at = now()
         where id = $1 and user_id = $8`,
        [id, title, eventDate !== undefined, eventDate ?? null, guests, body?.notes?.trim().slice(0, 2000) ?? null, body?.status ?? null, user.id]
      );
    });
    return ok({ message: 'План обновлён' });
  });
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return apiHandler(req, { mutate: true }, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const { id } = await ctx.params;
    const res = await withTransaction(async (c) =>
      c.query(`delete from public.event_plans where id = $1 and user_id = $2 returning id`, [id, user.id])
    );
    if (!res.rows[0]) return HTTP.notFound('План не найден или принадлежит другому пользователю');
    return ok({ message: 'План удалён' });
  });
}
