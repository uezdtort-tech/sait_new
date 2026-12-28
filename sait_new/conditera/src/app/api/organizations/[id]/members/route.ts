// §5: список участников организации с ролями. Видят участники с orders_view;
// email других участников доступен только владельцу/администратору (ПДн).
import { query } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { orgRoleFor } from '@/lib/org-access';

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const { id } = await ctx.params;
    const myRole = await orgRoleFor(id, user.id);
    if (!myRole) return HTTP.forbidden('Доступ только у участников организации', 'NOT_MEMBER');

    const members = await query(
      `select m.id, m.user_id, m.status, m.role, m.created_at,
              pr.display_name,
              case when $2 in ('owner','admin') then au.email else null end as email
         from public.organization_members m
         join auth.users au on au.id = m.user_id
         join public.profiles pr on pr.id = m.user_id
        where m.organization_id = $1 and m.status in ('active','invited')
        order by case m.status when 'active' then 0 else 1 end, m.created_at`,
      [id, myRole]
    );
    return ok({ members, my_role: myRole });
  });
}
