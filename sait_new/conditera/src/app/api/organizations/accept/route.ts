// §2: принятие приглашения в организацию. Приглашённый (status='invited') активирует
// членство сам — права приглашения не действуют до принятия.
import { withTransaction, queryOne } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { logAudit } from '@/lib/rbac';

export async function POST(req: Request) {
  return apiHandler(req, { mutate: true }, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const body = (await req.json().catch(() => null)) as { organization_id?: string } | null;
    if (!body?.organization_id) return HTTP.badRequest('Требуется organization_id');

    const org = await queryOne<{ id: string; display_name: string }>(
      `select id, display_name from public.organizations where id = $1`,
      [String(body.organization_id)]
    );
    if (!org) return HTTP.notFound('Организация не найдена');

    const accepted = await withTransaction(async (c) =>
      c.query(
        `update public.organization_members
            set status = 'active'
          where organization_id = $1 and user_id = $2 and status = 'invited'
          returning id`,
        [org.id, user.id]
      )
    );
    if (accepted.rowCount === 0) {
      return HTTP.notFound('Активное приглашение в эту организацию не найдено', 'NO_INVITATION');
    }
    await logAudit(user.id, 'organization.accept_invite', 'organization', org.id);
    return ok({ message: `Вы приняли приглашение в «${org.display_name}»` });
  });
}
