// Заявление покупателя о прямом переводе (payment_reported).
// Создаёт ЗАПИСЬ-ЗАЯВЛЕНИЕ, а не факт оплаты. Деньги идут напрямую кондитеру (СБП/карта).
// Кондитер обязан отдельно подтвердить получение после фактической проверки.
import { withTransaction, queryOne } from '@/lib/db';
import { apiHandler, clientIp, currentUser, HTTP, ok, rateLimit, ApiFailure } from '@/lib/http';

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return apiHandler(
    req,
    { mutate: true, rate: { key: `pay-report:${clientIp(req)}`, limit: 20, windowMs: 60_000 } },
    async () => {
      const user = await currentUser();
      if (!user) return HTTP.unauthorized();
      const { id } = await ctx.params;
      const body = await req.json().catch(() => null);
      const evidence = {
        comment: typeof body?.comment === 'string' ? body.comment.trim() : '',
        reported_at_iso: new Date().toISOString(),
      };
      if (!evidence.comment) return HTTP.badRequest('Опишите перевод: время, банк, сумма');

      const order = await queryOne<{ id: string; client_id: string; conditer_id: string; status: string; total_minor: string; payment_method_hint: string; delivery_method: string }>(
        `select id, client_id, conditer_id, status, total_minor, payment_method_hint, delivery_method from public.orders where id = $1`,
        [id]
      );
      if (!order) return HTTP.notFound('Заказ не найден');
      if (order.client_id !== user.id) return HTTP.forbidden('Заявление об оплате делает только покупатель заказа');
      // Два легальных исходных состояния (единая модель, ТЗ §11):
      // 'awaiting_payment' — товарный заказ (принят кондитером без предложения);
      // 'confirmed' — услуга/индивидуальный заказ после decision accept (состав, цена
      // и срок согласованы через order_proposals). Заявление о переводе легально из обоих.
      if (order.status !== 'awaiting_payment' && order.status !== 'confirmed') {
        return HTTP.conflict('Заказ не находится в состоянии ожидания оплаты', 'ORDER_STATE_CONFLICT', { current_state: order.status });
      }

      await withTransaction(async (c) => {
        // Заявление о переводе = переход статуса заказа. Атомарный guard: при гонке двух
        // параллельных отчётов проигравший получает честный 409, а история, события и
        // аудит не дублируются (ранее вставка истории выполнялась безусловно).
        const transition = await c.query(
          `update public.orders set status = 'payment_reported', payment_reported_at = now(), updated_at = now()
           where id = $1 and status in ('awaiting_payment', 'confirmed')
           returning id`,
          [id]
        );
        if (!transition.rows[0]) {
          throw new ApiFailure(409, 'ORDER_STATE_CONFLICT', 'Заказ уже обработан другим запросом: перевод уже заявлен', { current_state: 'payment_reported' });
        }
        // Идемпотентность: settlement уже создан → не дублируем
        await c.query(
          `insert into public.direct_settlements(order_id, payer_id, payee_id, amount_minor, method, status, evidence, idempotency_key)
           values ($1,$2,$3,$4,$5,'reported',$6::jsonb,$7)
           on conflict (order_id) do update
             set status = 'reported',
                 evidence = public.direct_settlements.evidence || $6::jsonb,
                 method = $5,
                 updated_at = now()
           where public.direct_settlements.status = 'awaiting_payment'`,
          [id, user.id, order.conditer_id, order.total_minor, order.payment_method_hint || 'sbp', JSON.stringify(evidence), `report:${id}:${user.id}`]
        );
        await c.query(
          `insert into public.order_status_history(order_id, from_status, to_status, actor_id, note)
           values ($1,'awaiting_payment','payment_reported',$2,'Покупатель заявил о прямом переводе')`,
          [id, user.id]
        );
        await c.query(
          `insert into public.outbox_events(event_type, payload) values ('payment.reported', $1::jsonb)`,
          [JSON.stringify({ order_id: id, payee_id: order.conditer_id, amount_minor: order.total_minor })]
        );
        await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id) values ($1::uuid,'payment.reported','order',$2::text)`, [user.id, id]);
      });

      return ok({
        order_id: id,
        status: 'payment_reported',
        message: 'Заявление о переводе передано кондитеру. Оплата станет подтверждённой только после его проверки поступления.',
      });
    }
  );
}
