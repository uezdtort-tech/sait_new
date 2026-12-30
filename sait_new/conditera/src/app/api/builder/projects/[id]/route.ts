// Проект изделия: детали (владелец или исполнитель с builder.offer), отмена владельцем.
import { withTransaction, queryOne } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { hasRole } from '@/lib/rbac';

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(req, {}, async () => {
    const { id } = await params;
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const isExecutor = user.permissions.includes('builder.offer');
    const project = await queryOne(`select * from public.cake_projects where id = $1`, [id]);
    if (!project) return HTTP.notFound('Проект не найден');
    if (project.user_id !== user.id && !isExecutor && !hasRole(user, 'support')) return HTTP.forbidden();
    const offers = await withTransaction(async (c) =>
      c.query(
        `select o.id, o.price_minor, o.composition, o.lead_days, o.delivery_terms, o.notes, o.status, o.created_at,
                pr.display_name as conditer_name, pr.city as conditer_city,
                -- Технологическая карта предложения: покупатель видит, что именно ему изготовят
                (select json_build_object(
                          'final_weight_g', s.final_weight_g,
                          'recipes', s.tech->'recipes',
                          'ingredients', s.tech->'ingredients',
                          'stages_count', jsonb_array_length(s.tech->'stages'),
                          'allergens', s.tech->'allergens',
                          'warnings', s.tech->'warnings')
                 from public.cake_offer_specs s where s.offer_id = o.id) as tech
         from public.cake_offers o join public.profiles pr on pr.id = o.conditer_id
         where o.project_id = $1 order by o.created_at desc`,
        [id]
      )
    );
    // Словарь: вернуть названия выбранных компонентов одним запросом
    const compIds = [project.shape_id, project.base_id, project.filling_id, project.soaking_id, project.coating_id, project.style_id]
      .filter(Boolean);
    const decors: { component_id?: string }[] = (project.decorations as { component_id?: string }[] | null) ?? [];
    compIds.push(...decors.map((d) => d.component_id).filter(Boolean));
    const comps = compIds.length
      ? (await withTransaction(async (c) => c.query<{ id: string; name: string; kind: string }>(
          `select id, name, kind from public.cake_components where id = any($1::uuid[])`, [compIds]
        ))).rows
      : [];
    return ok({ project, offers: offers.rows, components: comps });
  });
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(req, { mutate: true }, async () => {
    const { id } = await params;
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const body = (await req.json().catch(() => null)) as { action?: string } | null;
    if (body?.action !== 'cancel') return HTTP.badRequest('Допустимо только action=cancel');
    const project = await queryOne<{ user_id: string; status: string; order_id: string | null }>(
      `select user_id, status, order_id from public.cake_projects where id = $1`, [id]
    );
    if (!project) return HTTP.notFound('Проект не найден');
    if (project.user_id !== user.id) return HTTP.forbidden();
    if (project.order_id) return HTTP.conflict('Проект уже превращён в заказ — отменяйте заказ', 'PROJECT_HAS_ORDER');
    if (!['submitted', 'offer_received'].includes(project.status)) {
      return HTTP.conflict('Текущий статус проекта не позволяет отмену', 'BAD_STATE');
    }
    await withTransaction(async (c) => {
      await c.query(`update public.cake_projects set status = 'cancelled', updated_at = now() where id = $1`, [id]);
      await c.query(`update public.cake_offers set status = 'declined' where project_id = $1 and status = 'sent'`, [id]);
      await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id) values ($1,'builder.project_cancel','cake_project',$2)`, [user.id, id]);
    });
    return ok({ message: 'Проект отменён' });
  });
}
