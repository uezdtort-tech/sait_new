// Админ-панель: журнал аудита (audit.read) + очередь модерации каталога (catalog.moderate).
import { withTransaction } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { can } from '@/lib/rbac';

export async function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!can(user, 'admin.panel')) return HTTP.forbidden();
    const url = new URL(req.url);
    const kind = url.searchParams.get('kind') ?? 'audit';
    if (kind === 'audit') {
      if (!can(user, 'audit.read')) return HTTP.forbidden('Недостаточно прав: audit.read');
      const { rows } = await withTransaction(async (c) =>
        c.query(
          `select a.id, a.action, a.target_type, a.target_id, a.created_at, a.meta,
                  pr.display_name as actor
           from public.audit_log a left join public.profiles pr on pr.id = a.actor_user_id
           order by a.created_at desc limit 120`
        )
      );
      return ok({ audit: rows });
    }
    if (kind === 'moderation') {
      if (!can(user, 'catalog.moderate')) return HTTP.forbidden('Недостаточно прав: catalog.moderate');
      const { rows } = await withTransaction(async (c) =>
        c.query(
          `select p.id, p.title, p.price_minor, p.created_at, p.moderation_state,
                  pr.display_name as conditer_name, p.conditer_id
           from public.products p join public.profiles pr on pr.id = p.conditer_id
           where p.moderation_state in ('pending', 'changes_requested')
           order by p.created_at desc limit 60`
        )
      );
      return ok({ pending: rows });
    }
    return HTTP.badRequest('kind: audit | moderation');
  });
}

export async function POST(req: Request) {
  return apiHandler(req, { mutate: true }, async () => {
    const user = await currentUser();
    if (!can(user, 'catalog.moderate')) return HTTP.forbidden('Недостаточно прав: catalog.moderate');
    const body = (await req.json().catch(() => null)) as { product_id?: string; action?: 'approve' | 'hide' } | null;
    if (!body?.product_id || !body.action) return HTTP.badRequest('product_id и action обязательны');
    const state = body.action === 'approve' ? 'approved' : 'hidden';
    await withTransaction(async (c) => {
      await c.query(`update public.products set moderation_state = $2, updated_at = now() where id = $1`, [body.product_id, state]);
      await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id, meta) values ($1,'moderation.product_' || $3,'product',$2,$4::jsonb)`,
        [user!.id, body.product_id, body.action, JSON.stringify({ state })]);
    });
    return ok({ message: body.action === 'approve' ? 'Карточка одобрена' : 'Карточка скрыта' });
  });
}
