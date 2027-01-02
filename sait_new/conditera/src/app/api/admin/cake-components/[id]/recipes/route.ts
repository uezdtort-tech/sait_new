// Управление связями «позиция словаря конструктора ↔ производственная карта» (админ, builder.manage).
//
// Модель данных (20270107000000): cake_component_recipes — детерминированная связь, по которой
// прямой заказ подбирает карту начинки. До этой точки связи создавались только миграцией/сидом;
// для коммерческой эксплуатации администратор управляет библиотекой через этот API.
//
// Ограничения модели (подтверждённые):
//  - связываются только начинки (kind='filling') — прямой заказ подбирает карты именно для них;
//  - привязать можно только approved + публичную карту (иначе связь никогда не сработает в прямом заказе);
//  - отвязка не трогает заказы: снимки production_spec неизменяемы, история сохраняется;
//  - дубликат связи запрещён первичным ключом (component_id, recipe_id).
import { withTransaction, queryOne } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { can } from '@/lib/rbac';

type LinkRow = {
  recipe_id: string; title: string; conditer_name: string | null;
  output_g: number | null; moderation_state: string; is_public: boolean; linked_at: string;
};

async function requireAdmin() {
  const user = await currentUser();
  if (!user) return { user: null as null, res: HTTP.unauthorized() };
  if (!can(user, 'builder.manage')) return { user: null as null, res: HTTP.forbidden() };
  return { user, res: null };
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(req, {}, async () => {
    const { user, res } = await requireAdmin();
    if (!user || res) return res!;
    const { id } = await params;
    const url = new URL(req.url);
    const q = (url.searchParams.get('q') ?? '').trim().slice(0, 120);

    const component = await queryOne<{ id: string; kind: string; name: string; price_minor: number; price_unit: string; is_active: boolean }>(
      `select id, kind, name, price_minor, price_unit, is_active from public.cake_components where id = $1`, [id]
    );
    if (!component) return HTTP.notFound('Позиция словаря не найдена');

    const links = (await withTransaction(async (c) =>
      c.query<LinkRow>(
        `select r.id as recipe_id, r.title, p.display_name as conditer_name, r.output_g,
                r.moderation_state, r.is_public, m.created_at as linked_at
         from public.cake_component_recipes m
         join public.recipes r on r.id = m.recipe_id
         left join public.profiles p on p.id = r.conditer_id
         where m.component_id = $1
         order by m.created_at desc, r.title`,
        [id]
      ))).rows;

    // Поиск карт по названию (для привязки): исключая уже связанные с этим компонентом.
    let candidates: { recipe_id: string; title: string; conditer_name: string | null; output_g: number | null; moderation_state: string }[] = [];
    if (q.length >= 2) {
      candidates = (await withTransaction(async (c) =>
        c.query(
          `select r.id as recipe_id, r.title, p.display_name as conditer_name, r.output_g, r.moderation_state
           from public.recipes r
           left join public.profiles p on p.id = r.conditer_id
           where r.title ilike '%' || $1 || '%'
             and not exists (select 1 from public.cake_component_recipes m where m.component_id = $2 and m.recipe_id = r.id)
           order by (r.moderation_state = 'approved') desc, r.title limit 12`,
          [q, id]
        ))).rows;
    }

    return ok({
      component,
      links,
      candidates,
      // Подтверждённая модель: карты связываются только с начинками.
      linkable: component.kind === 'filling',
    });
  });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(req, { mutate: true }, async () => {
    const { user, res } = await requireAdmin();
    if (!user || res) return res!;
    const { id } = await params;
    const body = (await req.json().catch(() => null)) as { recipe_id?: string } | null;
    const recipeId = body?.recipe_id?.trim() ?? '';
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(recipeId)) {
      return HTTP.badRequest('Требуется идентификатор производственной карты', 'BAD_RECIPE_ID');
    }

    const component = await queryOne<{ id: string; kind: string; name: string }>(
      `select id, kind, name from public.cake_components where id = $1`, [id]
    );
    if (!component) return HTTP.notFound('Позиция словаря не найдена');
    if (component.kind !== 'filling') {
      return HTTP.badRequest(
        `Связь с производственной картой применяется только к начинкам (позиция «${component.name}» имеет тип «${component.kind}»)`,
        'LINK_KIND_UNSUPPORTED'
      );
    }

    const recipe = await queryOne<{ id: string; title: string; moderation_state: string; is_public: boolean }>(
      `select id, title, moderation_state, is_public from public.recipes where id = $1`, [recipeId]
    );
    if (!recipe) return HTTP.notFound('Производственная карта не найдена', 'LINK_RECIPE_NOT_FOUND');
    if (recipe.moderation_state !== 'approved' || !recipe.is_public) {
      return HTTP.badRequest(
        'Карта не одобрена модерацией или не публична — такая связь не сработает в прямом заказе',
        'LINK_RECIPE_NOT_READY'
      );
    }

    const dup = await queryOne(`select 1 as x from public.cake_component_recipes where component_id = $1 and recipe_id = $2`, [id, recipeId]);
    if (dup) return HTTP.badRequest('Эта карта уже связана с позицией', 'LINK_DUPLICATE');

    await withTransaction(async (c) => {
      await c.query(
        `insert into public.cake_component_recipes(component_id, recipe_id) values ($1, $2)`,
        [id, recipeId]
      );
      await c.query(
        `insert into public.audit_log(actor_user_id, action, target_type, target_id, meta)
         values ($1, 'builder.link_create', 'cake_component', $2, $3::jsonb)`,
        [user.id, id, JSON.stringify({ recipe_id: recipeId, recipe_title: recipe.title })]
      );
    });
    return ok({ message: `Карта «${recipe.title}» привязана к позиции «${component.name}»` }, { status: 201 });
  });
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(req, { mutate: true }, async () => {
    const { user, res } = await requireAdmin();
    if (!user || res) return res!;
    const { id } = await params;
    const recipeId = (new URL(req.url).searchParams.get('recipe_id') ?? '').trim();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(recipeId)) {
      return HTTP.badRequest('Требуется идентификатор производственной карты', 'BAD_RECIPE_ID');
    }

    const link = await queryOne<{ recipe_title: string; component_name: string }>(
      `select r.title as recipe_title, c.name as component_name
       from public.cake_component_recipes m
       join public.cake_components c on c.id = m.component_id
       join public.recipes r on r.id = m.recipe_id
       where m.component_id = $1 and m.recipe_id = $2`,
      [id, recipeId]
    );
    if (!link) return HTTP.notFound('Связь не найдена');

    await withTransaction(async (c) => {
      await c.query(`delete from public.cake_component_recipes where component_id = $1 and recipe_id = $2`, [id, recipeId]);
      await c.query(
        `insert into public.audit_log(actor_user_id, action, target_type, target_id, meta)
         values ($1, 'builder.link_delete', 'cake_component', $2, $3::jsonb)`,
        [user.id, id, JSON.stringify({ recipe_id: recipeId, recipe_title: link.recipe_title })]
      );
    });
    // Существующие заказы не затрагиваются: их снимки production_spec неизменяемы.
    return ok({ message: `Связь «${link.component_name}» ↔ «${link.recipe_title}» отключена; созданные заказы сохраняют свой снимок` });
  });
}
