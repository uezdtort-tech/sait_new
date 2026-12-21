// Позиции плана: задачи, ссылки на товары каталога, привязка уже созданного заказа.
// Владелец проверяется по плану; добавление товара — только реального из каталога.
import { withTransaction, queryOne } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';

async function assertPlanOwner(planId: string, userId: string): Promise<boolean> {
  const plan = await queryOne<{ user_id: string }>(
    `select user_id from public.event_plans where id = $1`,
    [planId]
  );
  return Boolean(plan && plan.user_id === userId);
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return apiHandler(req, { mutate: true, rate: { key: 'moments-item', limit: 60, windowMs: 60_000 } }, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const { id } = await ctx.params;
    if (!(await assertPlanOwner(id, user.id))) return HTTP.notFound('План не найден или принадлежит другому пользователю');
    const body = (await req.json().catch(() => null)) as
      { kind?: string; title?: string; catalog_product_id?: string; due_at?: string } | null;
    const kind = ['task', 'product'].includes(body?.kind ?? '') ? body!.kind! : 'task';
    const title = typeof body?.title === 'string' ? body.title.trim().slice(0, 160) : '';
    if (!title) return HTTP.badRequest('Укажите название позиции плана');
    let productId: string | null = null;
    if (kind === 'product') {
      if (!body?.catalog_product_id) return HTTP.badRequest('Укажите товар каталога');
      const product = await queryOne<{ id: string }>(
        `select id from public.products where id = $1 and is_active = true and moderation_state = 'approved'`,
        [String(body.catalog_product_id)]
      );
      if (!product) return HTTP.badRequest('Товар не найден в каталоге', 'PRODUCT_NOT_FOUND', { product_id: body.catalog_product_id });
      productId = product.id;
    }
    const dueAt = typeof body?.due_at === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.due_at) ? body.due_at : null;
    const item = await withTransaction(async (c) => {
      const res = await c.query<{ id: string }>(
        `insert into public.event_plan_items(plan_id, kind, title, catalog_product_id, due_at)
         values ($1, $2, $3, $4, $5) returning id`,
        [id, kind, title, productId, dueAt]
      );
      return res.rows[0]!.id;
    });
    return ok({ item_id: item, message: 'Позиция добавлена' }, { status: 201 });
  });
}

// Быстрая отметка позиции (done) и удаление — по id позиции в пути запроса plan/[id]/items?item_id=
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return apiHandler(req, { mutate: true }, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const { id } = await ctx.params;
    if (!(await assertPlanOwner(id, user.id))) return HTTP.notFound('План не найден или принадлежит другому пользователю');
    const body = (await req.json().catch(() => null)) as { item_id?: string; done?: boolean; title?: string } | null;
    if (!body?.item_id) return HTTP.badRequest('Укажите item_id');
    const done = typeof body.done === 'boolean' ? body.done : null;
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 160) : null;
    if (done === null && title === null) return HTTP.badRequest('Нечего обновлять');
    const res = await withTransaction(async (c) =>
      c.query(
        `update public.event_plan_items set
           done = coalesce($3, done),
           title = coalesce($4, title),
           updated_at = now()
         where id = $2 and plan_id = $1
         returning id`,
        [id, String(body.item_id), done, title]
      )
    );
    if (!res.rows[0]) return HTTP.notFound('Позиция не найдена');
    return ok({ message: 'Позиция обновлена' });
  });
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return apiHandler(req, { mutate: true }, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const { id } = await ctx.params;
    if (!(await assertPlanOwner(id, user.id))) return HTTP.notFound('План не найден или принадлежит другому пользователю');
    const itemId = new URL(req.url).searchParams.get('item_id') ?? '';
    if (!itemId) return HTTP.badRequest('Укажите item_id');
    const res = await withTransaction(async (c) =>
      c.query(`delete from public.event_plan_items where id = $1 and plan_id = $2 returning id`, [itemId, id])
    );
    if (!res.rows[0]) return HTTP.notFound('Позиция не найдена');
    return ok({ message: 'Позиция удалена' });
  });
}
