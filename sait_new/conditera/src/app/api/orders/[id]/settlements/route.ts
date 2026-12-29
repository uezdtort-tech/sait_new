// История расчётов по заказу (§7 прямого расчёта): запись-заявление покупателя,
// подтверждение продавца и записи внешнего ledger. Платформа деньги не хранит —
// здесь только журнальные записи о заявлении и фактическом подтверждении сторон.
// Доступ: покупатель, исполнитель (продавец) заказа, админ-панель.
import { queryOne, withTransaction } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';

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
    const isAdmin = user.roles?.includes('admin') || user.roles?.includes('super_admin');
    if (order.client_id !== user.id && order.conditer_id !== user.id && !isAdmin) {
      return HTTP.forbidden('История расчётов доступна сторонам заказа', 'SETTLEMENT_FORBIDDEN');
    }

    const settlement = await withTransaction(async (c) =>
      (
        await c.query(
          `select s.id, s.order_id, s.amount_minor, s.currency, s.method, s.status,
                  s.evidence, s.confirmed_at, s.created_at, s.updated_at,
                  payer.display_name as payer_name, payee.display_name as payee_name
             from public.direct_settlements s
             join public.profiles payer on payer.id = s.payer_id
             join public.profiles payee on payee.id = s.payee_id
            where s.order_id = $1`,
          [id]
        )
      ).rows[0] ?? null
    );

    const ledger = await withTransaction(async (c) =>
      (
        await c.query(
          `select id, transaction_id, account_code, direction, amount_minor, currency, note, created_at
             from public.financial_ledger_entries
            where order_id = $1
            order by created_at asc`,
          [id]
        )
      ).rows
    );

    return ok({ settlement, ledger });
  });
}
