// Контроффер кондитера по заявке на услугу (§6: «Предложение исполнителя → Согласование»).
// Кондитер называет окончательную цену, срок и условия. Существенное содержание предложения
// не редактируется: новое предложение = новая строка order_proposals (старые — superseded).
// Покупатель подтверждает через /proposal/decision — только там фиксируется цена заказа.
import { withTransaction, queryOne } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok, rateLimit, clientIp } from '@/lib/http';
import { logAudit } from '@/lib/rbac';
import { parseAmountToMinorRub } from '@/lib/money';
import { conditerAccess } from '@/lib/org-access';

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(
    req,
    { mutate: true, rate: { key: `order-negotiate:${clientIp(req)}`, limit: 30, windowMs: 60_000 } },
    async () => {
      const { id } = await params;
      const user = await currentUser();
      if (!user) return HTTP.unauthorized();
      const body = (await req.json().catch(() => null)) as {
        price_rub?: string | number; price_minor?: number; lead_note?: string; terms?: string; message?: string;
      } | null;
      if (!body) return HTTP.badRequest('Требуется тело запроса');

      // Цена приходит строкой в рублях — парсится сервером целочисленно
      let priceMinor: number | null = null;
      if (body.price_rub != null && String(body.price_rub).trim() !== '') {
        priceMinor = parseAmountToMinorRub(body.price_rub);
        if (priceMinor == null) return HTTP.badRequest('Цена предложения: некорректная сумма', 'BAD_AMOUNT');
      } else if (body.price_minor != null) {
        priceMinor = Math.trunc(Number(body.price_minor));
      }
      if (!priceMinor || priceMinor <= 0) return HTTP.badRequest('Укажите окончательную цену услуги');
      if (priceMinor > 2 ** 53) return HTTP.badRequest('Сумма превышает допустимую');
      if (!body.terms?.trim() || body.terms.trim().length < 10) {
        return HTTP.badRequest('Опишите условия: что входит в услугу, доставка/выезд, ограничения (минимум 10 символов)');
      }

      const order = await queryOne<{ id: string; client_id: string; conditer_id: string; org_id: string | null; status: string; kind: string; title: string }>(
        `select o.id, o.client_id, o.conditer_id, o.org_id, o.status, o.kind,
                coalesce((select string_agg(oi.title_snapshot, ', ') from public.order_items oi where oi.order_id = o.id), 'Заказ') as title
         from public.orders o where o.id = $1`,
        [id]
      );
      if (!order) return HTTP.notFound('Заказ не найден');
      if (order.conditer_id !== user.id && !(await conditerAccess(order, user.id))) return HTTP.forbidden('Условия предлагает исполнитель заказа или уполномоченный сотрудник организации', 'WRONG_PARTY');
      if (order.kind !== 'service') return HTTP.conflict('Согласование условий доступно только для заявок на услуги', 'NOT_SERVICE_ORDER');
      if (order.status !== 'requested' && order.status !== 'negotiating') {
        return HTTP.conflict('Заказ уже вышел из этапа согласования условий', 'BAD_STATE');
      }

      const result = await withTransaction(async (c): Promise<{ status: string; duplicated?: boolean }> => {
        // Блокировка строки заказа: serialize согласование/отмену/подтверждение
        const locked = (await c.query<{ status: string; conditer_id: string }>(
          `select status, conditer_id from public.orders where id = $1 for update`, [id]
        )).rows[0];
        if (!locked) return { status: 'NOT_FOUND' };
        if (locked.conditer_id !== user.id && locked.conditer_id !== order.conditer_id) return { status: 'FORBIDDEN' };
        if (locked.status !== 'requested' && locked.status !== 'negotiating') return { status: locked.status, duplicated: true };

        // Открытые предложения этого же кондитера с той же ценой и теми же условиями → идемпотентный повтор
        const dup = (await c.query<{ id: string }>(
          `select id from public.order_proposals
           where order_id = $1 and conditer_id = $2 and status = 'open' and price_minor = $3
             and terms = $4 limit 1`,
          [id, user.id, priceMinor, body.terms!.trim()]
        )).rows[0];
        if (dup) return { status: locked.status, duplicated: true };

        // Новая версия предложения: предыдущие открытые — superseded
        await c.query(
          `update public.order_proposals set status = 'superseded'
           where order_id = $1 and conditer_id = $2 and status = 'open'`,
          [id, user.id]
        );
        await c.query(
          `insert into public.order_proposals(order_id, conditer_id, price_minor, lead_note, terms, message)
           values ($1, $2, $3, $4, $5, $6)`,
          [id, user.id, priceMinor, body.lead_note?.trim().slice(0, 200) || null, body.terms!.trim(), body.message?.trim().slice(0, 500) || null]
        );
        const upd = await c.query<{ status: string }>(
          // Статус мог измениться только под этой же блокировкой (отмена/подтверждение),
          // поэтому фильтра по статусам достаточно — переход в negotiating остаётся negotiating.
          `update public.orders set status = 'negotiating', updated_at = now()
           where id = $1 and status in ('requested', 'negotiating')
           returning status`,
          [id]
        );
        if ((upd.rowCount ?? 0) === 0) throw Object.assign(new Error('ORDER_STATE_CONFLICT'), { code: 'ORDER_STATE_CONFLICT' });
        await c.query(
          `insert into public.order_status_history(order_id, from_status, to_status, actor_id, note)
           values ($1, $2, 'negotiating', $3, $4)`,
          [id, locked.status, user.id, `Предложены условия: ${priceMinor / 100} ₽. ${body.lead_note?.trim() ?? ''}`.trim()]
        );
        await c.query(
          `insert into public.outbox_events(event_type, payload) values ('order.status_changed', $1::jsonb)`,
          [JSON.stringify({ order_id: id, conditer_id: user.id, client_id: order.client_id, to_status: 'negotiating', order_title: order.title })]
        );
        await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id, meta) values ($1,'order.negotiate','order',$2,$3::jsonb)`,
          [user.id, id, JSON.stringify({ price_minor: priceMinor })]);
        return { status: 'negotiating' };
      });

      if (result.status === 'NOT_FOUND') return HTTP.notFound('Заказ не найден');
      if (result.status === 'FORBIDDEN') return HTTP.forbidden('Условия предлагает исполнитель заказа', 'WRONG_PARTY');
      if (result.duplicated) {
        return ok({ order_id: id, status: result.status, duplicated: true, message: 'Такое предложение уже отправлено (идемпотентный повтор)' });
      }
      return ok({ order_id: id, status: 'negotiating', message: 'Условия отправлены покупателю на подтверждение' }, { status: 201 });
    }
  );
}
