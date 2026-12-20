// Словарь конструктора: правка и (де)активация позиции. Удаление запрещено —
// словарь ссылается из проектов; вместо удаления используется is_active = false.
import { withTransaction, queryOne } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { can, logAudit } from '@/lib/rbac';

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(req, { mutate: true }, async () => {
    const { id } = await params;
    const user = await currentUser();
    if (!can(user, 'builder.manage')) return HTTP.forbidden();
    const body = (await req.json().catch(() => null)) as
      { name?: string; description?: string; price_minor?: number; price_unit?: string; allergens?: string[]; is_active?: boolean; sort?: number } | null;
    if (!body) return HTTP.badRequest('Пустой запрос');
    const existing = await queryOne(`select id from public.cake_components where id = $1`, [id]);
    if (!existing) return HTTP.notFound('Позиция не найдена');
    await withTransaction(async (c) => {
      await c.query(
        `update public.cake_components set
           name = coalesce($2, name),
           description = coalesce($3, description),
           price_minor = coalesce($4, price_minor),
           price_unit = coalesce($5, price_unit),
           allergens = coalesce($6, allergens),
           is_active = coalesce($7, is_active),
           sort = coalesce($8, sort),
           updated_at = now()
         where id = $1`,
        [id, body.name?.trim() || null, body.description?.trim() || null,
         body.price_minor != null ? Math.max(0, Math.round(body.price_minor)) : null,
         body.price_unit === 'per_kg' || body.price_unit === 'fixed' ? body.price_unit : null,
         Array.isArray(body.allergens) ? body.allergens.map((a) => String(a).trim()).filter(Boolean) : null,
         typeof body.is_active === 'boolean' ? body.is_active : null,
         body.sort != null ? Math.min(999, Math.max(0, Math.round(body.sort))) : null]
      );
      await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id) values ($1,'builder.component_update','cake_component',$2)`, [user!.id, id]);
    });
    return ok({ message: 'Позиция обновлена' });
  });
}
