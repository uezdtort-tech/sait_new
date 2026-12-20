// Организации: создание (владелец), список своих, детали с сотрудниками.
// Приглашение сотрудника — только по реальному email пользователя платформы (без регистрации извне).
import { query, queryOne, withTransaction } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { logAudit } from '@/lib/rbac';

const ORG_TYPES = ['individual_business', 'company', 'studio', 'supplier', 'service_provider', 'venue', 'courier_company', 'franchise'];

export async function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const orgs = await query(
      `select o.id, o.org_type, o.legal_name, o.display_name, o.verification_status, o.owner_user_id,
              o.owner_user_id = $1::uuid as is_owner,
              (select count(*)::int from public.organization_members m where m.organization_id = o.id and m.status = 'active') as members_count,
              (select count(*)::int from public.products p where p.org_id = o.id) as products_count
       from public.organizations o
       where o.owner_user_id = $1::uuid
          or exists (select 1 from public.organization_members m where m.organization_id = o.id and m.user_id = $1::uuid and m.status = 'active')
       order by o.created_at desc`,
      [user.id]
    );
    return ok({ organizations: orgs });
  });
}

export async function POST(req: Request) {
  return apiHandler(req, { mutate: true, rate: { key: 'org-create', limit: 5, windowMs: 60_000 } }, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const body = (await req.json().catch(() => null)) as { org_type?: string; display_name?: string; legal_name?: string; inn?: string } | null;
    const orgType = ORG_TYPES.includes(body?.org_type ?? '') ? body!.org_type! : 'studio';
    const displayName = typeof body?.display_name === 'string' ? body.display_name.trim().slice(0, 120) : '';
    if (displayName.length < 3) return HTTP.badRequest('Название организации: минимум 3 символа');
    const legalName = typeof body?.legal_name === 'string' && body.legal_name.trim() ? body.legal_name.trim().slice(0, 200) : displayName;

    const org = await withTransaction(async (c) => {
      const res = await c.query<{ id: string }>(
        `insert into public.organizations(org_type, legal_name, display_name, owner_user_id, verification_status)
         values ($1, $2, $3, $4, 'unverified') returning id`,
        [orgType, legalName, displayName, user.id]
      );
      const orgId = res.rows[0]!.id;
      await c.query(
        `insert into public.organization_members(organization_id, user_id, status, invited_by)
         values ($1, $2, 'active', $2)`,
        [orgId, user.id]
      );
      await c.query(
        `insert into public.audit_log(actor_user_id, action, target_type, target_id, meta)
         values ($1, 'organization.create', 'organization', $2, $3::jsonb)`,
        [user.id, orgId, JSON.stringify({ org_type: orgType, display_name: displayName })]
      );
      return orgId;
    });
    return ok({ organization_id: org, message: 'Организация создана. Проверку реквизитов проведёт администратор.' }, { status: 201 });
  });
}

// Приглашение сотрудника: POST /api/organizations?invite=<org_id>&email=<email>
export async function PUT(req: Request) {
  return apiHandler(req, { mutate: true, rate: { key: 'org-invite', limit: 20, windowMs: 60_000 } }, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const body = (await req.json().catch(() => null)) as { organization_id?: string; email?: string } | null;
    if (!body?.organization_id || !body?.email) return HTTP.badRequest('Требуются organization_id и email');

    const org = await queryOne<{ id: string; owner_user_id: string }>(
      `select id, owner_user_id from public.organizations where id = $1`,
      [String(body.organization_id)]
    );
    if (!org) return HTTP.notFound('Организация не найдена');
    if (org.owner_user_id !== user.id) return HTTP.forbidden('Приглашает только владелец организации', 'WRONG_OWNER');

    const invitee = await queryOne<{ id: string; email: string }>(
      `select id, email from auth.users where email = $1`,
      [String(body.email).trim().toLowerCase()]
    );
    if (!invitee) return HTTP.badRequest('Пользователь с таким email не зарегистрирован на платформе', 'USER_NOT_FOUND');
    if (invitee.id === org.owner_user_id) return HTTP.badRequest('Владелец уже участник организации');

    const res = await withTransaction(async (c) =>
      c.query(
        `insert into public.organization_members(organization_id, user_id, status, invited_by)
         values ($1, $2, 'active', $3)
         on conflict (organization_id, user_id) do update set status = 'active', invited_by = $3
         returning id`,
        [org.id, invitee.id, user.id]
      )
    );
    await logAudit(user.id, 'organization.invite_member', 'organization', org.id, { invitee: invitee.email });
    return ok({ member_id: res.rows[0]!.id, message: 'Сотрудник добавлен к организации' }, { status: 201 });
  });
}
