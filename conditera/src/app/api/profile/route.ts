// Профиль: обновление личных данных и активного контекста роли (UX-переключатель;
// фактические полномочия проверяются сервером отдельно, смена назначения роли — только админом).
import { withTransaction, queryOne } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { setActiveRoleContext, logAudit } from '@/lib/rbac';

export async function PATCH(req: Request) {
  return apiHandler(req, { mutate: true }, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const body = await req.json().catch(() => null);
    if (!body) return HTTP.badRequest('Пустой запрос');

    if (body.display_name !== undefined) {
      const name = String(body.display_name).trim();
      if (!name || name.length > 120) return HTTP.badRequest('Некорректное имя');
      await withTransaction(async (c) => {
        await c.query(`update public.profiles set display_name = $2, updated_at = now() where id = $1`, [user.id, name]);
        await c.query(`update auth.users set raw_user_meta_data = raw_user_meta_data || $2::jsonb where id = $1`, [user.id, JSON.stringify({ display_name: name })]);
      });
    }
    if (body.city !== undefined) {
      const city = String(body.city).trim() || null;
      await withTransaction(async (c) => {
        await c.query(`update public.profiles set city = $2, updated_at = now() where id = $1`, [user.id, city]);
      });
    }
    if (body.phone !== undefined) {
      const phone = String(body.phone).trim() || null;
      await withTransaction(async (c) => {
        await c.query(`update public.profiles set phone = $2, updated_at = now() where id = $1`, [user.id, phone]);
      });
    }
    if (body.active_role_context !== undefined) {
      const roleSlug = String(body.active_role_context);
      const applied = await setActiveRoleContext(user.id, roleSlug);
      if (!applied) return HTTP.forbidden('Роль не назначена этому пользователю', 'ROLE_NOT_ASSIGNED');
      await logAudit(user.id, 'profile.role_context_switch', 'user', user.id, { role: roleSlug });
    }
    await logAudit(user.id, 'profile.update', 'user', user.id);
    const updated = await queryOne<{ display_name: string; city: string | null; phone: string | null; active_role_context: string }>(
      `select display_name, city, phone, active_role_context from public.profiles where id = $1`,
      [user.id]
    );
    return ok({ profile: updated, message: 'Профиль обновлён' });
  });
}
