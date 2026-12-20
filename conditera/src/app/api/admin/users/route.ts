// Админ-панель: пользователи (поиск, роли, блокировка). Права: admin.panel + users.grant_role/users.suspend.
// Смена назначения роли — только администратор, с записью в audit_log (ROLES.md, инвариант 3).
import { withTransaction } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { adminRemoveRole, adminSetRole, can, listRoles, logAudit } from '@/lib/rbac';

export async function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!can(user, 'admin.panel')) return HTTP.forbidden();
    const url = new URL(req.url);
    const q = (url.searchParams.get('q') ?? '').trim();
    const { rows } = await withTransaction(async (c) =>
      c.query(
        `select u.id, u.display_name, u.city, u.account_state, u.active_role_context, u.created_at,
                coalesce(array_agg(r.slug) filter (where r.slug is not null), '{}') as roles
         from public.profiles u
         left join public.user_roles ur on ur.user_id = u.id
         left join public.roles r on r.id = ur.role_id
         where ($1 = '' or u.display_name ilike '%' || $1 || '%' or u.city ilike '%' || $1 || '%')
         group by u.id
         order by u.created_at desc limit 100`,
        [q]
      )
    );
    const roles = await listRoles();
    return ok({ users: rows, all_roles: roles });
  });
}

export async function POST(req: Request) {
  return apiHandler(req, { mutate: true }, async () => {
    const actor = await currentUser();
    if (!can(actor, 'admin.panel')) return HTTP.forbidden();
    const body = (await req.json().catch(() => null)) as
      { action?: 'grant' | 'revoke' | 'suspend' | 'activate'; user_id?: string; role?: string } | null;
    if (!body?.user_id) return HTTP.badRequest('Не указан пользователь');

    switch (body.action) {
      case 'grant': {
        if (!can(actor, 'users.grant_role')) return HTTP.forbidden('Недостаточно прав: users.grant_role');
        if (!body.role) return HTTP.badRequest('Не указана роль');
        await adminSetRole(actor!.id, body.user_id, body.role);
        await logAudit(actor!.id, 'users.grant_role', 'profile', body.user_id, { role: body.role });
        return ok({ message: `Роль ${body.role} назначена` });
      }
      case 'revoke': {
        if (!can(actor, 'users.grant_role')) return HTTP.forbidden('Недостаточно прав: users.grant_role');
        if (!body.role) return HTTP.badRequest('Не указана роль');
        await adminRemoveRole(actor!.id, body.user_id, body.role);
        await logAudit(actor!.id, 'users.revoke_role', 'profile', body.user_id, { role: body.role });
        return ok({ message: `Роль ${body.role} снята` });
      }
      case 'suspend': {
        if (!can(actor, 'users.suspend')) return HTTP.forbidden('Недостаточно прав: users.suspend');
        if (body.user_id === actor!.id) return HTTP.badRequest('Нельзя заблокировать себя');
        await withTransaction(async (c) => {
          await c.query(`update public.profiles set account_state = 'suspended', updated_at = now() where id = $1`, [body.user_id]);
          // Отзыв активных сессий заблокированного пользователя
          await c.query(`update auth.sessions set revoked_at = now() where user_id = $1 and revoked_at is null`, [body.user_id]);
          await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id) values ($1,'users.suspend','profile',$2)`, [actor!.id, body.user_id]);
        });
        return ok({ message: 'Пользователь заблокирован, сессии отозваны' });
      }
      case 'activate': {
        if (!can(actor, 'users.suspend')) return HTTP.forbidden('Недостаточно прав: users.suspend');
        await withTransaction(async (c) => {
          await c.query(`update public.profiles set account_state = 'active', updated_at = now() where id = $1`, [body.user_id]);
          await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id) values ($1,'users.activate','profile',$2)`, [actor!.id, body.user_id]);
        });
        return ok({ message: 'Пользователь разблокирован' });
      }
      default:
        return HTTP.badRequest('action: grant | revoke | suspend | activate');
    }
  });
}
