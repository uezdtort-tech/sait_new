// Personal Moments: планы мероприятий пользователя. Владелец — только автор плана.
// Все операции проверяют ownership на сервере (RLS + фильтр в SQL).
import { query, queryOne } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';

export async function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const plans = await query(
      `select p.id, p.title, p.event_date, p.guests, p.notes, p.status, p.created_at,
              coalesce(jsonb_agg(jsonb_build_object(
                'id', i.id, 'kind', i.kind, 'title', i.title, 'done', i.done,
                'catalog_product_id', i.catalog_product_id, 'order_id', i.order_id,
                'due_at', i.due_at, 'sort', i.sort
              ) order by i.sort nulls last, i.created_at) filter (where i.id is not null), '[]') as items
       from public.event_plans p
       left join public.event_plan_items i on i.plan_id = p.id
       where p.user_id = $1
       group by p.id
       order by p.created_at desc`,
      [user.id]
    );
    return ok({ plans });
  });
}

export async function POST(req: Request) {
  return apiHandler(req, { mutate: true, rate: { key: 'moments-create', limit: 20, windowMs: 60_000 } }, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const body = (await req.json().catch(() => null)) as
      { title?: string; event_date?: string; guests?: number; notes?: string } | null;
    const title = typeof body?.title === 'string' ? body.title.trim().slice(0, 120) : '';
    if (!title) return HTTP.badRequest('Укажите название события');
    const guests = body?.guests != null ? Math.trunc(Number(body.guests)) : null;
    if (guests != null && (!Number.isSafeInteger(guests) || guests < 1 || guests > 500)) {
      return HTTP.badRequest('Гостей: целое число от 1 до 500');
    }
    const eventDate = typeof body?.event_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.event_date) ? body.event_date : null;
    const plan = await queryOne<{ id: string }>(
      `insert into public.event_plans(user_id, title, event_date, guests, notes)
       values ($1, $2, $3::date, $4, $5) returning id`,
      [user.id, title, eventDate, guests, typeof body?.notes === 'string' ? body.notes.trim().slice(0, 2000) : null]
    );
    return ok({ plan_id: plan!.id, message: 'План создан' }, { status: 201 });
  });
}
