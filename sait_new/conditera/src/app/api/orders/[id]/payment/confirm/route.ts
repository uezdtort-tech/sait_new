// Подтверждение получения прямого расчёта — ТОЛЬКО кондитер (payee), только после фактической проверки.
// Это единственный переход к производству. Повторный вызов не создаёт второй заказ и не меняет статус.
import { randomUUID } from 'node:crypto';
import { withTransaction, queryOne } from '@/lib/db';
import { orgRoleFor } from '@/lib/org-access';
import { apiHandler, currentUser, HTTP, ok, ApiFailure } from '@/lib/http';

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return apiHandler(req, { mutate: true }, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const { id } = await ctx.params;
    const body = await req.json().catch(() => null);
    const note = typeof body?.note === 'string' ? body.note.trim() : '';

    const order = await queryOne<{ id: string; client_id: string; conditer_id: string; org_id: string | null; status: string; total_minor: string }>(
      `select id, client_id, conditer_id, org_id, status, total_minor from public.orders where id = $1`,
      [id]
    );
    if (!order) return HTTP.notFound('Заказ не найден');
    // Деньги подтверждает уполномоченный: владелец-кондитер с платформенным правом
    // orders.confirm_payment ИЛИ участник организации-продавца уровня manager+ (§3:
    // менеджер обрабатывает заказы; исполнитель — только производственные операции)
    const orgRole = order.org_id ? await orgRoleFor(order.org_id, user.id) : null;
    const moneyAllowed =
      (order.conditer_id === user.id && user.permissions.includes('orders.confirm_payment')) ||
      (orgRole !== null && ['owner', 'admin', 'manager'].includes(orgRole));
    if (!moneyAllowed) {
      return HTTP.forbidden('Подтвердить получение оплаты может кондитер этого заказа или менеджер/администратор организации-продавца', 'WRONG_PARTY');
    }
    if (order.status !== 'payment_reported') {
      return HTTP.conflict('Заказ не в состоянии «заявлен перевод»', 'ORDER_STATE_CONFLICT', { current_state: order.status });
    }

    // Состояние расчёта проверяется ЯВНО: подтверждение допустимо только из «reported»
    // (покупатель заявил перевод, кондитер ещё не подтверждал). Любое иное состояние —
    // честный 409 с объяснением, никаких переходов «мимо» записи расчёта.
    const settlement = await queryOne<{ id: string; status: string; amount_minor: string }>(
      `select id, status, amount_minor from public.direct_settlements where order_id = $1`,
      [id]
    );
    if (!settlement) {
      return HTTP.conflict('Запись расчёта не найдена: покупатель ещё не сообщал о переводе', 'SETTLEMENT_MISSING', { current_state: order.status });
    }
    if (settlement.status !== 'reported') {
      const reason =
        settlement.status === 'awaiting_payment'
          ? 'Покупатель ещё не сообщил о переводе — подтверждать нечего'
          : settlement.status === 'confirmed'
            ? 'Расчёт уже подтверждён ранее'
            : 'Расчёт отклонён или в споре — подтверждение невозможно';
      return HTTP.conflict(reason, 'SETTLEMENT_STATE_CONFLICT', { settlement_state: settlement.status });
    }
    // Сумма расчёта обязана совпадать с суммой заказа: защита от рассинхронизации
    // и от подтверждения «не той» суммы при конкурентных изменениях.
    if (Number(settlement.amount_minor) !== Number(order.total_minor)) {
      return HTTP.conflict(
        'Сумма расчёта не совпадает с суммой заказа — подтверждение заблокировано',
        'SETTLEMENT_AMOUNT_MISMATCH',
        { settlement_amount_minor: settlement.amount_minor, order_total_minor: order.total_minor }
      );
    }

    // Гонка двух параллельных confirm разрешается атомарными guard'ами ОБЕИХ записей:
    // переход заказа и подтверждение расчёта. Результат каждого UPDATE проверяется —
    // при неудаче бросок ApiFailure откатывает транзакцию целиком, частичного
    // состояния «заказ подтверждён, расчёт нет» не бывает.
    const result = await withTransaction(async (c) => {
      const transition = await c.query(
        `update public.orders set status = 'payment_confirmed', payment_confirmed_at = now(), updated_at = now()
         where id = $1 and status = 'payment_reported'
         returning id`,
        [id]
      );
      if (!transition.rows[0]) return { transitioned: false as const };
      const settled = await c.query(
        `update public.direct_settlements
         set status = 'confirmed', confirmed_by = $2, confirmed_at = now(), updated_at = now()
         where order_id = $1 and status = 'reported'
         returning id`,
        [id, user.id]
      );
      if (!settled.rows[0]) {
        throw new ApiFailure(409, 'SETTLEMENT_STATE_CONFLICT', 'Запись расчёта изменилась параллельным запросом — заказ не переведён в производство', { settlement_state: 'not_reported' });
      }
      await c.query(
        `insert into public.order_status_history(order_id, from_status, to_status, actor_id, note)
         values ($1,'payment_reported','payment_confirmed',$2,$3)`,
        [id, user.id, note || 'Кондитер подтвердил фактическое получение оплаты']
      );
      // Ledger: прямой расчёт отражается как внешний расчёт сторон, БЕЗ проводок «деньги через платформу»
      await c.query(
        `insert into public.financial_ledger_entries(id, transaction_id, account_code, direction, amount_minor, currency, order_id, actor_user_id, note, idempotency_key)
         values (gen_random_uuid(), $1, 'external_direct_settlement', 'credit', $2, 'RUB', $3, $4, 'Прямой расчёт покупатель↔кондитер (вне платформы): подтверждение сторон', $5),
                (gen_random_uuid(), $1, 'external_direct_settlement', 'debit', $2, 'RUB', $3, $4, 'Прямой расчёт покупатель↔кондитер (вне платформы): фиксация суммы', $6)
         on conflict (idempotency_key) do nothing`,
        [randomUUID(), order.total_minor, id, user.id, `direct-credit:${id}`, `direct-debit:${id}`]
      );
      await c.query(
        `insert into public.outbox_events(event_type, payload) values ('payment.confirmed', $1::jsonb)`,
        [JSON.stringify({ order_id: id, client_id: order.client_id, conditer_id: user.id, amount_minor: order.total_minor })]
      );
      // Бонусные баллы покупателю за оплаченный заказ (5% от суммы, минимум 10) —
      // целочисленная арифметика в копейках (Этап D): floor(total_minor * 5 / 1000)
      const bonus = Math.max(10, Math.floor((Number(order.total_minor) * 5) / 1000));
      await c.query(`insert into public.loyalty_accounts(user_id) values ($1) on conflict (user_id) do nothing`, [order.client_id]);
      await c.query(
        `insert into public.loyalty_transactions(account_id, delta, reason, order_id, idempotency_key)
         values ($1, $2, 'Бонус за оплаченный заказ', $3, $4)`,
        [order.client_id, bonus, id, `order-bonus:${id}`]
      );
      await c.query(
        `update public.loyalty_accounts set points = points + $2, updated_at = now()
         where user_id = $1 and not exists (select 1 from public.loyalty_transactions where idempotency_key = $3)`,
        [order.client_id, bonus, `order-bonus:${id}`]
      );
      await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id, meta) values ($1,'payment.confirmed','order',$2,$3::jsonb)`, [user.id, id, JSON.stringify({ amount_minor: order.total_minor })]);
      return { transitioned: true as const };
    });
    if (!result.transitioned) {
      return HTTP.conflict('Заказ уже обработан другим запросом', 'ORDER_STATE_CONFLICT', { current_state: 'payment_confirmed' });
    }

    return ok({
      order_id: id,
      status: 'payment_confirmed',
      message: 'Оплата подтверждена. Заказ перешёл к производству.',
    });
  });
}
