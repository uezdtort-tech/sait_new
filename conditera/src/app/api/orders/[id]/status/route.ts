// Смена статуса заказа по машине состояний (public.order_transition_allowed).
// Ключевой инвариант M4: payment_reported (заявление покупателя) ≠ оплата;
// payment_confirmed ставит ТОЛЬКО кондитер после фактической проверки поступления.
import { withTransaction, queryOne } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';

const ALLOWED_ACTORS: Record<string, { party: 'client' | 'conditer' | 'both'; note?: string }> = {
  awaiting_payment: { party: 'conditer', note: 'Заказ принят, ожидаются деньги' },
  payment_reported: { party: 'client', note: 'Покупатель заявил о переводе' },
  payment_confirmed: { party: 'conditer', note: 'Кондитер подтвердил получение оплаты' },
  in_progress: { party: 'conditer', note: 'Производство начато' },
  ready: { party: 'conditer', note: 'Изделие готово' },
  delivering: { party: 'conditer', note: 'Передан в доставку' },
  completed: { party: 'both', note: 'Заказ завершён' },
  cancelled: { party: 'both', note: 'Заказ отменён' },
  rejected: { party: 'conditer', note: 'Заказ отклонён исполнителем' },
  disputed: { party: 'client', note: 'Открыт спор' },
};

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return apiHandler(req, { mutate: true }, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const { id } = await ctx.params;
    const body = await req.json().catch(() => null);
    if (!body || typeof body.status !== 'string') return HTTP.badRequest('Требуется поле status');
    const toStatus = body.status;
    // Этапы согласования заявки на услугу ставятся ТОЛЬКО специализированными API
    // (negotiate / proposal decision) — иначе цена могла бы «подтвердиться» без фиксации суммы.
    if (toStatus === 'confirmed') {
      return HTTP.conflict('Подтверждение условий выполняется через /api/orders/{id}/proposal/decision — фиксирует согласованную цену', 'USE_PROPOSAL_DECISION');
    }
    if (toStatus === 'negotiating') {
      return HTTP.conflict('Предложение условий выполняется через /api/orders/{id}/negotiate', 'USE_NEGOTIATE');
    }
    const rule = ALLOWED_ACTORS[toStatus];
    if (!rule) return HTTP.badRequest(`Неизвестный целевой статус: ${toStatus}`);

    const order = await queryOne<{ id: string; client_id: string; conditer_id: string; status: string; title: string }>(
      `select o.id, o.client_id, o.conditer_id, o.status,
              coalesce((select string_agg(oi.title_snapshot, ', ') from public.order_items oi where oi.order_id = o.id), 'Заказ') as title
       from public.orders o where o.id = $1`,
      [id]
    );
    if (!order) return HTTP.notFound('Заказ не найден');
    if (order.client_id !== user.id && order.conditer_id !== user.id) return HTTP.forbidden('Нет доступа к заказу');

    const myParty: 'client' | 'conditer' = user.id === order.client_id ? 'client' : 'conditer';
    if (rule.party !== 'both' && rule.party !== myParty) {
      return HTTP.forbidden(`Действие доступно только стороне «${rule.party === 'client' ? 'покупатель' : 'кондитер'}»`, 'WRONG_PARTY');
    }

    try {
      const result = await withTransaction(async (c) => {
        // Атомарный переход с проверкой машины состояний в SQL
        const res = await c.query<{ status: string }>(
          `update public.orders o
           set status = $2, updated_at = now(),
               payment_reported_at = case when $2 = 'payment_reported' then now() else o.payment_reported_at end,
               payment_confirmed_at = case when $2 = 'payment_confirmed' then now() else o.payment_confirmed_at end,
               completed_at = case when $2 = 'completed' then now() else o.completed_at end,
               cancelled_at = case when $2 = 'cancelled' then now() else o.cancelled_at end
           where o.id = $1 and public.order_transition_allowed(o.status, $2)
           returning status`,
          [id, toStatus]
        );
        if (res.rowCount === 0) {
          throw Object.assign(new Error('ORDER_STATE_CONFLICT'), { code: 'ORDER_STATE_CONFLICT' });
        }
        await c.query(
          `insert into public.order_status_history(order_id, from_status, to_status, actor_id, note)
           values ($1, $2, $3, $4, $5)`,
          [id, order.status, toStatus, user.id, body.note?.trim() || rule.note || null]
        );
        await c.query(
          `insert into public.outbox_events(event_type, payload)
           values ('order.status_changed', $1::jsonb)`,
          [JSON.stringify({ order_id: id, from_status: order.status, to_status: toStatus, actor_id: user.id, order_title: order.title, conditer_id: order.conditer_id, client_id: order.client_id })]
        );
        await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id, meta) values ($1,'order.status_change','order',$2,$3::jsonb)`, [user.id, id, JSON.stringify({ from: order.status, to: toStatus })]);
        return toStatus;
      });
      return ok({ order_id: id, status: result, message: `Статус изменён: ${toStatus}` });
    } catch (e) {
      if ((e as { code?: string }).code === 'ORDER_STATE_CONFLICT') {
        return HTTP.conflict('Заказ уже перешёл в другое состояние', 'ORDER_STATE_CONFLICT', { current_state: order.status });
      }
      throw e;
    }
  });
}

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const { id } = await ctx.params;
    const order = await queryOne(
      `select o.*, pr_client.display_name as client_name, pr_cond.display_name as conditer_name
       from public.orders o
       join public.profiles pr_client on pr_client.id = o.client_id
       join public.profiles pr_cond on pr_cond.id = o.conditer_id
       where o.id = $1 and ($2 = o.client_id or $2 = o.conditer_id)`,
      [id, user.id]
    );
    if (!order) return HTTP.notFound('Заказ не найден');
    const items = await withTransaction(async (c) => (await c.query(`select * from public.order_items where order_id = $1`, [id])).rows);
    const history = await withTransaction(async (c) => (await c.query(`select from_status, to_status, note, created_at, actor_id from public.order_status_history where order_id = $1 order by created_at`, [id])).rows);
    const settlement = await queryOne(`select * from public.direct_settlements where order_id = $1`, [id]);
    return ok({ order, items, history, settlement });
  });
}
