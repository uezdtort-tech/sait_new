// Заявка на услугу кондитера (§3–§6): покупатель отправляет запрос с параметрами,
// референсами и выбранными опциями. Сумма заказа = ПРЕДВАРИТЕЛЬНАЯ (базовая + опции),
// окончательная фиксируется только после согласования (order_proposals → confirmed).
import { randomUUID } from 'node:crypto';
import { withTransaction, queryOne } from '@/lib/db';
import { apiHandler, clientIp, currentUser, HTTP, ok, rateLimit } from '@/lib/http';
import { logAudit } from '@/lib/rbac';

type ServiceRequestInput = {
  product_id?: string;
  event_date?: string | null;           // желаемая дата события (ГГГГ-ММ-ДД)
  participants?: number | null;         // участников/гостей/порций
  option_ids?: number[];                // индексы выбранных опций из service_options карточки
  wish?: string;                        // описание пожеланий (обязательно)
  ref_urls?: string[];                  // референсы (ссылки на примеры)
  delivery_method?: 'pickup' | 'courier' | 'pickup_point';
  delivery_address?: { city?: string; street?: string; note?: string } | null;
  contact_name?: string;
  contact_phone?: string;
  comment?: string;
  payment_method_hint?: 'sbp' | 'card' | 'cash' | 'other';
  idempotency_key?: string;
};

type ServiceOption = { name: string; price_minor: number; note?: string };

export async function POST(req: Request) {
  return apiHandler(
    req,
    { mutate: true, rate: { key: `service-request:${clientIp(req)}`, limit: 20, windowMs: 60_000 } },
    async () => {
      const user = await currentUser();
      if (!user) return HTTP.unauthorized();
      if (!user.permissions.includes('orders.create')) return HTTP.forbidden('Заявки отправляют заказчики');

      const body = (await req.json().catch(() => null)) as ServiceRequestInput | null;
      if (!body?.product_id) return HTTP.badRequest('Не указана услуга');
      if (!body.wish?.trim() || body.wish.trim().length < 10) {
        return HTTP.badRequest('Опишите пожелания — минимум 10 символов, исполнитель должен понять задачу');
      }
      const contactName = body.contact_name?.trim();
      const contactPhone = body.contact_phone?.trim();
      if (!contactName || !contactPhone) {
        return HTTP.badRequest('Укажите имя и телефон для связи');
      }
      const deliveryMethod = body.delivery_method ?? 'pickup';
      if (!['pickup', 'courier', 'pickup_point'].includes(deliveryMethod)) return HTTP.badRequest('Недопустимый способ получения');
      if (deliveryMethod === 'courier' && !body.delivery_address?.street) {
        return HTTP.badRequest('Для доставки требуется адрес');
      }
      if (body.event_date != null && body.event_date !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(body.event_date)) {
        return HTTP.badRequest('Дата события: ожидается календарная дата ГГГГ-ММ-ДД');
      }
      if (body.participants != null && (!Number.isFinite(body.participants) || body.participants < 1 || body.participants > 500)) {
        return HTTP.badRequest('Количество участников/порций: от 1 до 500');
      }
      const paymentHint = body.payment_method_hint ?? 'sbp';
      if (!['sbp', 'card', 'cash', 'other'].includes(paymentHint)) return HTTP.badRequest('Недопустимый способ оплаты');
      const refUrls = (body.ref_urls ?? []).filter((u) => typeof u === 'string' && u.startsWith('http') && u.length <= 500).slice(0, 5);
      const optionIds = (body.option_ids ?? []).filter((n) => Number.isInteger(n) && n >= 0).slice(0, 10);
      const idempotencyKey = body.idempotency_key || randomUUID();

      // Идемпотентный повтор: заявка уже существует — вернуть её
      const existing = await queryOne<{ id: string }>(`select id from public.orders where idempotency_key = $1`, [idempotencyKey]);
      if (existing) {
        return ok({ order_id: existing.id, duplicated: true, message: 'Заявка уже отправлена ранее (идемпотентный повтор)' });
      }

      // Услуга: только активная одобренная карточка типа service, не собственная
      const product = await queryOne<{ id: string; title: string; price_minor: string; conditer_id: string; kind: string; is_active: boolean; moderation_state: string; service_options: ServiceOption[] | null }>(
        `select id, title, price_minor, conditer_id, kind, is_active, moderation_state, service_options
         from public.products where id = $1`,
        [body.product_id]
      );
      if (!product) return HTTP.notFound('Услуга не найдена');
      if (product.kind !== 'service') return HTTP.badRequest('Эта карточка — товар: оформляйте её через корзину', 'NOT_A_SERVICE');
      if (!product.is_active || product.moderation_state !== 'approved') {
        return HTTP.conflict('Услуга недоступна (снята с публикации или на модерации)', 'SERVICE_UNAVAILABLE');
      }
      if (product.conditer_id === user.id) return HTTP.badRequest('Нельзя заказать собственную услугу', 'SELF_ORDER');

      // Предварительная стоимость: базовая + выбранные опции (сервер считает из данных карточки)
      const options = (product.service_options ?? []) as ServiceOption[];
      const selected = optionIds
        .filter((i) => i < options.length)
        .map((i) => ({ name: options[i]!.name, price_minor: Number(options[i]!.price_minor), note: options[i]!.note ?? '' }));
      const baseMinor = Number(product.price_minor);
      const optionsMinor = selected.reduce((s, o) => s + o.price_minor, 0);
      const presumMinor = Math.max(0, baseMinor + optionsMinor);
      if (!Number.isFinite(presumMinor) || presumMinor > 2 ** 53) return HTTP.badRequest('Некорректная сумма заявки');

      const serviceRequest = {
        base_price_minor: baseMinor,
        event_date: body.event_date || null,
        participants: body.participants ?? null,
        wish: body.wish.trim().slice(0, 2000),
        ref_urls: refUrls,
        selected_options: selected,
        note: 'Предварительная стоимость — не окончательная: исполнитель согласует условия.',
      };

      const created = await withTransaction(async (c): Promise<{ orderId: string; duplicated?: boolean }> => {
        const res = await c.query<{ id: string; order_number: string }>(
          `insert into public.orders(id, client_id, conditer_id, status, kind, total_minor, delivery_method, delivery_address,
             delivery_at, contact_name, contact_phone, comment, payment_method_hint, idempotency_key, order_number, service_request)
           values (gen_random_uuid(), $1, $2, 'requested', 'service', $3, $4, $5::jsonb, $6, $7, $8, $9, $10, $11,
             'UK-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.orders_number_seq')::text, 4, '0'), $12::jsonb)
           on conflict (idempotency_key) do nothing
           returning id`,
          [
            user.id, product.conditer_id, presumMinor, deliveryMethod,
            body.delivery_address ? JSON.stringify(body.delivery_address) : null,
            body.event_date ? `${body.event_date}T09:00:00Z` : null,
            contactName, contactPhone,
            body.comment?.trim() || null, paymentHint, idempotencyKey, JSON.stringify(serviceRequest),
          ]
        );
        let orderId = res.rows[0]?.id;
        if (!orderId) {
          // Конкурентный повтор: заявка создана параллельным запросом
          const dup = await c.query<{ id: string }>(`select id from public.orders where idempotency_key = $1`, [idempotencyKey]);
          orderId = dup.rows[0]?.id;
          if (!orderId) throw new Error('SERVICE_REQUEST_LOST_RACE');
          return { orderId, duplicated: true };
        }
        await c.query(
          `insert into public.order_items(order_id, product_id, kind, title_snapshot, unit_price_minor, qty, total_minor, config)
           values ($1, $2, 'service', $3, $4, 1, $4, $5::jsonb)`,
          [orderId, product.id, `Услуга: ${product.title}`, presumMinor, JSON.stringify({ selected_options: selected })]
        );
        await c.query(
          `insert into public.order_status_history(order_id, from_status, to_status, actor_id, note)
           values ($1, null, 'requested', $2, 'Заявка на услугу отправлена. Предварительная стоимость — не окончательная.')`,
          [orderId, user.id]
        );
        await c.query(
          `insert into public.outbox_events(event_type, payload) values ('order.status_changed', $1::jsonb)`,
          [JSON.stringify({ order_id: orderId, conditer_id: product.conditer_id, client_id: user.id, to_status: 'requested', order_title: `Заявка на услугу: ${product.title}` })]
        );
        await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id, meta) values ($1,'order.service_request','order',$2,$3::jsonb)`,
          [user.id, orderId, JSON.stringify({ product_id: product.id, presum_minor: presumMinor })]);
        return { orderId };
      });

      if (created.duplicated) {
        return ok({ order_id: created.orderId, duplicated: true, message: 'Заявка уже отправлена (идемпотентный повтор)' });
      }
      return ok({
        order_id: created.orderId,
        presum_minor: presumMinor,
        message: 'Заявка отправлена кондитеру. Стоимость предварительно — окончательную цену и срок он предложит в согласовании.',
      }, { status: 201 });
    }
  );
}
