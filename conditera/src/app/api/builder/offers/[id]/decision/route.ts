// Решение покупателя по предложению (ТЗ §3.6): принятое предложение фиксируется
// коммерческим snapshot и превращается в заказ (прямой расчёт, escrow выключен по умолчанию).
import { randomUUID } from 'node:crypto';
import { withTransaction, queryOne } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { logAudit } from '@/lib/rbac';

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(req, { mutate: true }, async () => {
    const { id } = await params;
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const body = (await req.json().catch(() => null)) as { action?: 'accept' | 'decline'; contact_name?: string; contact_phone?: string } | null;
    if (body?.action !== 'accept' && body?.action !== 'decline') return HTTP.badRequest('action: accept | decline');

    const offer = await queryOne<{ id: string; project_id: string; conditer_id: string; price_minor: number; status: string; composition: string | null }>(
      `select id, project_id, conditer_id, price_minor, status, composition from public.cake_offers where id = $1`, [id]
    );
    if (!offer) return HTTP.notFound('Предложение не найдено');
    const project = await queryOne<{
      id: string; user_id: string; status: string; product_type: string; occasion: string | null; event_date: string | null;
      city: string | null; address: string | null; delivery_method: string; delivery_window: string | null;
      order_id: string | null;
    }>(`select * from public.cake_projects where id = $1`, [offer.project_id]);
    if (!project) return HTTP.notFound('Проект не найден');
    if (project.user_id !== user.id) return HTTP.forbidden('Решение принимает автор проекта');
    if (offer.status !== 'sent') return HTTP.conflict('Предложение уже обработано', 'OFFER_DONE');
    if (project.order_id) return HTTP.conflict('Проект уже превращён в заказ', 'PROJECT_HAS_ORDER');

    if (body.action === 'decline') {
      await withTransaction(async (c) => {
        await c.query(`update public.cake_offers set status = 'declined' where id = $1`, [id]);
        await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id) values ($1,'builder.offer_decline','cake_offer',$2)`, [user.id, id]);
      });
      return ok({ message: 'Предложение отклонено' });
    }

    // accept: snapshot предложения → заказ с item'ом kind='custom' (snapshot состава в title/metadata)
    if (!body.contact_name?.trim() || !body.contact_phone?.trim()) {
      return HTTP.badRequest('Для создания заказа укажите контактное имя и телефон');
    }
    const idempotencyKey = randomUUID();
    const orderId = await withTransaction(async (c) => {
      const orderRes = await c.query<{ id: string; order_number: string }>(
        `insert into public.orders(id, client_id, conditer_id, status, total_minor, delivery_method, delivery_address,
           delivery_at, contact_name, contact_phone, comment, payment_method_hint, idempotency_key, order_number)
         values (gen_random_uuid(), $1, $2, 'new', $3, $4, $5::jsonb, $6, $7, $8, $9, 'other', $10,
           'UK-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.orders_number_seq')::text, 4, '0'))
         returning id, order_number`,
        [
          user.id, offer.conditer_id, offer.price_minor, project.delivery_method,
          JSON.stringify({ city: project.city, street: project.address, note: project.delivery_window }),
          project.event_date || null,
          body.contact_name!.trim(), body.contact_phone!.trim(),
          `Индивидуальный проект ${project.id} (из конструктора)`, idempotencyKey,
        ]
      );
      const oid = orderRes.rows[0]?.id;
      if (!oid) throw new Error('ORDER_INSERT_NO_RESULT');
      await c.query(
        `insert into public.order_items(order_id, product_id, kind, title_snapshot, unit_price_minor, qty, total_minor)
         values ($1, null, 'custom', $2, $3, 1, $3)`,
        [oid, `Индивидуальный торт: ${project.product_type} — ${offer.composition?.slice(0, 180) ?? ''}`, offer.price_minor]
      );
      await c.query(`insert into public.order_status_history(order_id, from_status, to_status, actor_id, note)
        values ($1, null, 'new', $2, 'Заказ из принятого предложения конструктора (snapshot ТЗ §3.6)')`, [oid, user.id]);
      await c.query(`insert into public.outbox_events(event_type, payload) values ('order.created', $1::jsonb)`,
        [JSON.stringify({ order_id: oid, conditer_id: offer.conditer_id, client_id: user.id, total_minor: offer.price_minor, order_title: 'Индивидуальный проект (конструктор)' })]);
      await c.query(`update public.cake_projects set status = 'accepted', assigned_conditer_id = $2, order_id = $3, updated_at = now() where id = $1`,
        [project.id, offer.conditer_id, oid]);
      await c.query(`update public.cake_offers set status = 'accepted' where id = $1`, [id]);
      await c.query(`update public.cake_offers set status = 'declined' where project_id = $1 and id <> $2 and status = 'sent'`, [project.id, id]);
      await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id, meta) values ($1,'builder.offer_accept','cake_offer',$2,$3::jsonb)`,
        [user.id, id, JSON.stringify({ order_id: oid, price_minor: offer.price_minor })]);
      return oid;
    });

    return ok({
      order_id: orderId,
      message: 'Предложение принято и зафиксировано как коммерческий snapshot. Создан заказ — детали в кабинете.',
    }, { status: 201 });
  });
}
