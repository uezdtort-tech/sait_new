// Эко-события заказа: журнал фактов обращения с упаковкой, возвратной тарой и отходами.
// Стороны заказа фиксируют события; администратор видит всё. События не изменяют деньги.
import { query, queryOne } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';

const KINDS = ['packaging_return', 'reusable_container_return', 'waste_sorted', 'recycling_requested'];

const KIND_RU: Record<string, string> = {
  packaging_return: 'Упаковка сдана',
  reusable_container_return: 'Возвратная тара возвращена',
  waste_sorted: 'Отходы рассортированы',
  recycling_requested: 'Запрошена переработка',
};

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const { id } = await ctx.params;
    const order = await queryOne<{ client_id: string; conditer_id: string }>(
      `select client_id, conditer_id from public.orders where id = $1`,
      [id]
    );
    if (!order) return HTTP.notFound('Заказ не найден');
    const isAdmin = (user.permissions ?? []).includes('admin.panel');
    if (order.client_id !== user.id && order.conditer_id !== user.id && !isAdmin) {
      return HTTP.forbidden('Эко-события доступны только участникам заказа', 'WRONG_PARTY');
    }
    const events = await query<{ id: string; kind: string; item_title: string; note: string | null; created_at: string; actor_id: string }>(
      `select e.id, e.kind, e.item_title, e.note, e.created_at, e.actor_id,
              pr.display_name as actor_name
       from public.eco_events e join public.profiles pr on pr.id = e.actor_id
       where e.order_id = $1 order by e.created_at asc`,
      [id]
    );
    return ok({ events: events.map((e) => ({ ...e, kind_ru: KIND_RU[e.kind] ?? e.kind })) });
  });
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return apiHandler(req, { mutate: true, rate: { key: 'eco-event', limit: 30, windowMs: 60_000 } }, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const { id } = await ctx.params;
    const order = await queryOne<{ client_id: string; conditer_id: string }>(
      `select client_id, conditer_id from public.orders where id = $1`,
      [id]
    );
    if (!order) return HTTP.notFound('Заказ не найден');
    if (order.client_id !== user.id && order.conditer_id !== user.id) {
      return HTTP.forbidden('Только участник заказа фиксирует эко-событие', 'WRONG_PARTY');
    }
    const body = (await req.json().catch(() => null)) as { kind?: string; item_title?: string; note?: string } | null;
    if (!body || !KINDS.includes(body.kind ?? '')) {
      return HTTP.badRequest('Вид события: packaging_return | reusable_container_return | waste_sorted | recycling_requested');
    }
    const itemTitle = typeof body.item_title === 'string' && body.item_title.trim() ? body.item_title.trim().slice(0, 160) : 'Упаковка заказа';
    const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 500) : null;

    const evt = await queryOne<{ id: string }>(
      `insert into public.eco_events(order_id, actor_id, kind, item_title, note)
       values ($1, $2, $3, $4, $5) returning id`,
      [id, user.id, body.kind, itemTitle, note]
    );
    return ok({ event_id: evt!.id, kind_ru: KIND_RU[body.kind!], message: 'Эко-событие зафиксировано' }, { status: 201 });
  });
}
