// Создание заказа из корзины покупателя. Идемпотентность по client-generated idempotency_key.
// Сервер повторно проверяет цены/наличие товаров и фиксирует snapshot. Деньги платформой не удерживаются.
import { randomUUID } from 'node:crypto';
import { withTransaction, queryOne } from '@/lib/db';
import { apiHandler, clientIp, currentUser, HTTP, ok, rateLimit } from '@/lib/http';
import { logAudit } from '@/lib/rbac';
import { deliverTelegram } from '@/lib/notifications';

type CartInput = {
  items: { productId: string; qty: number }[];
  idempotency_key?: string;
  delivery_method: 'pickup' | 'courier' | 'pickup_point';
  delivery_address?: { city?: string; street?: string; note?: string } | null;
  delivery_at?: string | null;
  contact_name: string;
  contact_phone: string;
  comment?: string;
  payment_method_hint: 'sbp' | 'card' | 'cash' | 'other';
};

export async function POST(req: Request) {
  return apiHandler(
    req,
    { mutate: true, rate: { key: `orders-create:${clientIp(req)}`, limit: 20, windowMs: 60_000 } },
    async () => {
      const user = await currentUser();
      if (!user) return HTTP.unauthorized();
      if (!user.permissions.includes('orders.create')) return HTTP.forbidden('Недостаточно прав для создания заказа');

      const body = (await req.json().catch(() => null)) as CartInput | null;
      if (!body || !Array.isArray(body.items) || body.items.length === 0) {
        return HTTP.badRequest('Корзина пуста');
      }
      if (!body.contact_name?.trim() || !body.contact_phone?.trim()) {
        return HTTP.badRequest('Укажите имя и телефон для связи');
      }
      if (body.delivery_method !== 'pickup' && !body.delivery_address?.street) {
        return HTTP.badRequest('Для доставки требуется адрес');
      }
      const idempotencyKey = body.idempotency_key || randomUUID();

      // Идемпотентный повтор: заказ уже существует — вернуть его
      const existing = await queryOne<{ id: string }>(`select id from public.orders where idempotency_key = $1`, [idempotencyKey]);
      if (existing) {
        return ok({ order_id: existing.id, duplicated: true, message: 'Заказ уже создан ранее (идемпотентный повтор)' });
      }

      // Повторная серверная проверка позиций: только реальные одобренные товары, цена — из БД
      const productIds = [...new Set(body.items.map((i) => String(i.productId)))];
      const dbProducts = await withTransaction(async (c) => {
        const res = await c.query<{ id: string; title: string; price_minor: string; conditer_id: string; conditer_name: string; org_id: string | null; is_active: boolean; moderation_state: string }>(
          `select p.id, p.title, p.price_minor, p.conditer_id, pr.display_name as conditer_name, p.org_id, p.is_active, p.moderation_state
           from public.products p join public.profiles pr on pr.id = p.conditer_id
           where p.id = any($1::uuid[])`,
          [productIds]
        );
        return res.rows;
      });
      const byId = new Map(dbProducts.map((p) => [p.id, p]));
      for (const item of body.items) {
        const p = byId.get(item.productId);
        if (!p || !p.is_active || p.moderation_state !== 'approved') {
          return HTTP.conflict(`Товар ${item.productId} недоступен или снят с продажи`, 'PRODUCT_UNAVAILABLE', { product_id: item.productId });
        }
        if (!Number.isInteger(item.qty) || item.qty < 1 || item.qty > 999) {
          return HTTP.badRequest('Количество должно быть целым числом от 1 до 999');
        }
      }
      // Все позиции должны быть от одного кондитера (прямой расчёт — с одним исполнителем)
      const conditerIds = new Set([...byId.values()].map((p) => p.conditer_id));
      if (conditerIds.size !== 1) {
        return HTTP.badRequest('В одном заказе — изделия одного кондитера. Оформите отдельно.', 'MULTIPLE_CONDITERS');
      }
      const conditerId = conditerIds.values().next().value;
      if (!conditerId) return HTTP.badRequest('Не определён исполнитель заказа', 'NO_CONDITER');
      if (conditerId === user.id) return HTTP.badRequest('Нельзя заказать у самого себя', 'SELF_ORDER');
      // Организация-продавец: товары одного кондитера могут принадлежать только одной организации;
      // заказ организации получает org_id — источник истины принадлежности (§4)
      const orgIds = new Set([...byId.values()].map((p) => p.org_id).filter((v): v is string => Boolean(v)));
      if (orgIds.size > 1) {
        return HTTP.badRequest('В одном заказе — изделия одной организации. Оформите отдельно.', 'MULTIPLE_ORGS');
      }
      const orderOrgId = orgIds.values().next().value ?? null;

      // Денежная арифметика в целых копейках (Этап D): int4 цена × целое qty, граница точности 2^53
      const totalMinor = body.items.reduce((sum, item) => {
        const p = byId.get(item.productId);
        return sum + (p ? Number(p.price_minor) * item.qty : 0);
      }, 0);

      const created = await withTransaction(async (c): Promise<{ orderId: string; orderNumber?: string; duplicated?: boolean }> => {
        const orderRes = await c.query<{ id: string; order_number: string }>(
          `insert into public.orders(id, client_id, conditer_id, org_id, status, total_minor, delivery_method, delivery_address,
             delivery_at, contact_name, contact_phone, comment, payment_method_hint, idempotency_key, order_number)
           values (gen_random_uuid(), $1, $2, $12, 'new', $3, $4, $5::jsonb, $6, $7, $8, $9, $10, $11,
             'UK-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.orders_number_seq')::text, 4, '0'))
           on conflict (idempotency_key) do nothing
           returning id, order_number`,
          [
            user.id, conditerId, totalMinor, body.delivery_method,
            body.delivery_address ? JSON.stringify(body.delivery_address) : null,
            body.delivery_at || null,
            body.contact_name.trim(), body.contact_phone.trim(), body.comment?.trim() || null,
            body.payment_method_hint, idempotencyKey, orderOrgId,
          ]
        );
        let orderId = orderRes.rows[0]?.id;
        if (!orderId) {
          // Конкурентный запрос создал заказ первым: возвращаем его же (идемпотентный повтор)
          const existing = await c.query<{ id: string }>(`select id from public.orders where idempotency_key = $1`, [idempotencyKey]);
          orderId = existing.rows[0]?.id;
          if (!orderId) throw new Error('ORDER_INSERT_LOST_RACE');
          return { orderId, duplicated: true as const };
        }
        for (const item of body.items) {
          const p = byId.get(item.productId)!;
          await c.query(
            `insert into public.order_items(order_id, product_id, kind, title_snapshot, unit_price_minor, qty, total_minor)
             values ($1,$2,'product',$3,$4,$5,$6)`,
            [orderId, p.id, p.title, p.price_minor, item.qty, Number(p.price_minor) * item.qty]
          );
        }
        await c.query(
          `insert into public.order_status_history(order_id, from_status, to_status, actor_id, note)
           values ($1, null, 'new', $2, 'Заказ создан покупателем')`,
          [orderId, user.id]
        );
        // Outbox в той же транзакции: уведомление кондитеру о новом заказе
        await c.query(
          `insert into public.outbox_events(event_type, payload)
           values ('order.created', $1::jsonb)`,
          [JSON.stringify({ order_id: orderId, conditer_id: conditerId, client_id: user.id, total_minor: totalMinor, order_title: body.items.map((i) => byId.get(i.productId)?.title).join(', ') })]
        );
        await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id, meta) values ($1,'order.create','order',$2,$3::jsonb)`, [user.id, orderId, JSON.stringify({ total_minor: totalMinor })]);
        const orderNumber = orderRes.rows[0]?.order_number;
        if (!orderNumber) throw new Error('ORDER_NUMBER_MISSING');
        return { orderId, orderNumber };
      });
      const { orderId, orderNumber: orderNumberOpt, duplicated } = created;
      const orderNumber = orderNumberOpt ?? '';
      if (duplicated) {
        return ok({ order_id: orderId, duplicated: true, message: 'Заказ уже создан (идемпотентный повтор)' });
      }

      // Telegram-уведомление (ТЗ §Типы уведомлений): канал + личка привязанного заказчика.
      // Fire-and-forget: не блокирует ответ и не роняет уже созданный заказ.
      const conditerName = dbProducts[0]?.conditer_name ?? '';
      void deliverTelegram(
        {
          kind: 'order',
          number: orderNumber,
          client: user.display_name || body.contact_name.trim(),
          totalMinor,
          conditer: conditerName,
          payment: body.payment_method_hint,
          deliveryAt: body.delivery_at || null,
          items: body.items.map((i) => {
            const p = byId.get(i.productId)!;
            return { title: p.title, qty: i.qty, totalMinor: Math.round(Number(p.price_minor) * i.qty) };
          }),
        },
        { userId: user.id }
      ).catch(() => undefined);

      return ok({
        order_id: orderId,
        order_number: orderNumber,
        total_minor: totalMinor,
        message: 'Заказ создан. Кондитер подтвердит условия, после чего откроется этап прямого расчёта.',
      }, { status: 201 });
    }
  );
}

export async function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    if (!user.permissions.includes('orders.read_assigned')) return HTTP.forbidden();
    const { rows } = await withTransaction(async (c) => c.query(
      `select o.id, o.status, o.total_minor, o.created_at, o.payment_method_hint, o.delivery_method,
              o.fulfilment_photos,
              -- Производственная спецификация (конструктор): есть ли неизменяемый снимок
              (o.production_spec <> '{}'::jsonb) as has_production_spec,
              pr.display_name as counterparty,
              case when o.client_id = $1 then 'client' else 'conditer' end as my_role,
              -- Последнее предложение кондитера: без него покупатель в negotiating не видит
              -- цену/условия и не может подтвердить заказ (фиксация цены по ТЗ)
              (select json_build_object(
                        'price_minor', p2.price_minor, 'lead_note', p2.lead_note,
                        'terms', p2.terms, 'message', p2.message, 'status', p2.status,
                        'created_at', p2.created_at)
               from public.order_proposals p2 where p2.order_id = o.id
               order by p2.created_at desc limit 1) as proposal,
              -- Состав заказа: что именно заказано (видят обе стороны, параметры изготовления исполнителю)
              (select coalesce(json_agg(json_build_object(
                        'productId', oi.product_id, 'slug', coalesce(pp.slug, ''),
                        'title', oi.title_snapshot, 'priceMinor', oi.unit_price_minor,
                        'qty', oi.qty, 'conditerId', o.conditer_id,
                        'conditerName', pc.display_name) order by oi.id), '[]'::json)
               from public.order_items oi
               left join public.products pp on pp.id = oi.product_id
               left join public.profiles pc on pc.id = o.conditer_id
               where oi.order_id = o.id) as items,
              -- Отзыв уже оставлен покупателем: UI показывает «Отзыв оставлен» вместо формы,
              -- повторная отправка не создаёт дубль (уникальность проверяется и в API)
              exists (select 1 from public.reviews r where r.order_id = o.id) as has_review,
              -- Организационная модель (§4): заказы организации-продавца видны участникам
              -- с orders_view; org-контекст нужен UI для фильтров и назначения ответственного
              o.org_id,
              (select org.display_name from public.organizations org where org.id = o.org_id) as org_name,
              o.assigned_user_id,
              (select ap.display_name from public.profiles ap where ap.id = o.assigned_user_id) as assigned_name
       from public.orders o
       join public.profiles pr on pr.id = case when o.client_id = $1 then o.conditer_id else o.client_id end
       where o.client_id = $1
          or o.conditer_id = $1
          or (o.org_id is not null and public.org_member_can(o.org_id, $1::uuid, 'orders_view'))
       order by o.created_at desc limit 100`,
      [user.id]
    ));
    return ok({ orders: rows });
  });
}
