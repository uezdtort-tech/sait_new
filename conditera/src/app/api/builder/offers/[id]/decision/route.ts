// Решение покупателя по предложению (ТЗ §3.6): принятое предложение фиксируется
// коммерческим snapshot и превращается в заказ (прямой расчёт, escrow выключен по умолчанию).
// Конкурентная безопасность: решения выполняются в транзакции под блокировкой строки
// проекта (SELECT … FOR UPDATE) с повторной проверкой состояния внутри транзакции —
// по одному проекту невозможно создать несколько заказов даже при параллельных запросах.
// Идемпотентность: повторный accept возвращает уже созданный заказ (200), повторный
// decline — «уже отклонено»; ключ идемпотентности заказа детерминирован
// (builder_offer:<id>) и защищён уникальным индексом orders_idempotency_key_key.
import { withTransaction, queryOne } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';

type DecisionBody = { action?: 'accept' | 'decline'; contact_name?: string; contact_phone?: string };

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(req, { mutate: true }, async () => {
    const { id } = await params;
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const body = (await req.json().catch(() => null)) as DecisionBody | null;
    if (body?.action !== 'accept' && body?.action !== 'decline') return HTTP.badRequest('action: accept | decline');

    // Первичное чтение — только для 404 и проверки прав (не авторитетно: статус
    // повторно проверяется внутри транзакции после захвата блокировки).
    const offer = await queryOne<{ id: string; project_id: string; conditer_id: string; price_minor: number; status: string; composition: string | null }>(
      `select id, project_id, conditer_id, price_minor, status, composition from public.cake_offers where id = $1`, [id]
    );
    if (!offer) return HTTP.notFound('Предложение не найдено');
    const project = await queryOne<{ id: string; user_id: string }>(
      `select id, user_id from public.cake_projects where id = $1`, [offer.project_id]
    );
    if (!project) return HTTP.notFound('Проект не найден');
    if (project.user_id !== user.id) return HTTP.forbidden('Решение принимает автор проекта');
    // Контакты нужны только для accept — быстрый отказ до захвата блокировок
    if (body.action === 'accept' && (!body.contact_name?.trim() || !body.contact_phone?.trim())) {
      return HTTP.badRequest('Для создания заказа укажите контактное имя и телефон');
    }

    if (body.action === 'decline') {
      return withTransaction(async (c) => {
        // Блокируем строку проекта: decline/accept/отмена по одному проекту сериализуются
        const proj = (await c.query<{ user_id: string; order_id: string | null }>(
          `select user_id, order_id from public.cake_projects where id = $1 for update`, [offer.project_id]
        )).rows[0];
        if (!proj) return HTTP.notFound('Проект не найден');
        if (proj.user_id !== user.id) return HTTP.forbidden('Решение принимает автор проекта');
        if (proj.order_id) return HTTP.conflict('Проект уже превращён в заказ — решение по предложениям зафиксировано', 'PROJECT_HAS_ORDER');
        const upd = await c.query(`update public.cake_offers set status = 'declined' where id = $1 and status = 'sent'`, [id]);
        if ((upd.rowCount ?? 0) === 0) {
          const cur = (await c.query<{ status: string }>(`select status from public.cake_offers where id = $1`, [id])).rows[0];
          if (cur?.status === 'declined') return ok({ message: 'Предложение уже отклонено', idempotent: true });
          return HTTP.conflict('Предложение уже обработано', 'OFFER_DONE');
        }
        await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id) values ($1,'builder.offer_decline','cake_offer',$2)`, [user.id, id]);
        return ok({ message: 'Предложение отклонено' });
      });
    }

    // accept: snapshot предложения → заказ с item'ом kind='custom' (snapshot состава в title/metadata)
    const idempotencyKey = `builder_offer:${id}`; // детерминированный ключ — повторный запрос не создаёт второй заказ
    return withTransaction(async (c) => {
      // 1. Блокировка строки проекта: параллельные accept-ы выстраиваются в очередь
      const proj = (await c.query<{
        id: string; user_id: string; status: string; order_id: string | null; product_type: string; occasion: string | null;
        event_date: string | null; city: string | null; address: string | null; delivery_method: string; delivery_window: string | null;
      }>(
        `select id, user_id, status, order_id, product_type, occasion, event_date, city, address, delivery_method, delivery_window
         from public.cake_projects where id = $1 for update`, [offer.project_id]
      )).rows[0];
      if (!proj) return HTTP.notFound('Проект не найден');
      if (proj.user_id !== user.id) return HTTP.forbidden('Решение принимает автор проекта');

      // 2. Повторная проверка состояния ВНУТРИ транзакции (после захвата блокировки):
      // статусы перечитываются — решения конкурентных запросов, зафиксированные
      // пока мы ждали блокировку проекта, здесь видны.
      const curOffer = (await c.query<{ status: string }>(`select status from public.cake_offers where id = $1`, [id])).rows[0];
      if (!curOffer) return HTTP.notFound('Предложение не найдено');
      if (proj.order_id) {
        if (curOffer.status === 'accepted') {
          // Идемпотентный повтор: заказ уже создан именно из этого предложения
          return ok({ order_id: proj.order_id, message: 'Предложение уже принято — заказ создан ранее', idempotent: true });
        }
        return HTTP.conflict('Проект уже превращён в заказ', 'PROJECT_HAS_ORDER');
      }
      if (curOffer.status !== 'sent') return HTTP.conflict('Предложение уже обработано', 'OFFER_DONE');
      if (proj.status !== 'submitted' && proj.status !== 'offer_received') {
        return HTTP.conflict('Проект закрыт для принятия предложений', 'BAD_STATE');
      }

      // 3. Заказ: on conflict по детерминированному ключу — дубль невозможен и на уровне БД
      const orderRes = await c.query<{ id: string; order_number: string }>(
        `insert into public.orders(id, client_id, conditer_id, status, total_minor, delivery_method, delivery_address,
           delivery_at, contact_name, contact_phone, comment, payment_method_hint, idempotency_key, order_number)
         values (gen_random_uuid(), $1, $2, 'new', $3, $4, $5::jsonb, $6, $7, $8, $9, 'other', $10,
           'UK-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.orders_number_seq')::text, 4, '0'))
         on conflict (idempotency_key) do nothing
         returning id, order_number`,
        [
          user.id, offer.conditer_id, offer.price_minor, proj.delivery_method,
          JSON.stringify({ city: proj.city, street: proj.address, note: proj.delivery_window }),
          proj.event_date || null,
          body.contact_name!.trim(), body.contact_phone!.trim(),
          `Индивидуальный проект ${proj.id} (из конструктора)`, idempotencyKey,
        ]
      );
      let oid = orderRes.rows[0]?.id;
      if (!oid) {
        // Сбой после частичного дубликата (retry): заказ с этим ключом уже существует
        oid = (await c.query<{ id: string }>(`select id from public.orders where idempotency_key = $1`, [idempotencyKey])).rows[0]?.id;
        if (oid) return ok({ order_id: oid, message: 'Предложение уже принято — заказ создан ранее', idempotent: true });
        throw new Error('ORDER_INSERT_NO_RESULT');
      }
      await c.query(
        `insert into public.order_items(order_id, product_id, kind, title_snapshot, unit_price_minor, qty, total_minor)
         values ($1, null, 'custom', $2, $3, 1, $3)`,
        [oid, `Индивидуальный торт: ${proj.product_type} — ${offer.composition?.slice(0, 180) ?? ''}`, offer.price_minor]
      );
      await c.query(`insert into public.order_status_history(order_id, from_status, to_status, actor_id, note)
        values ($1, null, 'new', $2, 'Заказ из принятого предложения конструктора (snapshot ТЗ §3.6)')`, [oid, user.id]);
      await c.query(`insert into public.outbox_events(event_type, payload) values ('order.created', $1::jsonb)`,
        [JSON.stringify({ order_id: oid, conditer_id: offer.conditer_id, client_id: user.id, total_minor: offer.price_minor, order_title: 'Индивидуальный проект (конструктор)' })]);
      // 4. Фиксация решения: проект (с защитой от дубля), принятое предложение,
      //    остальные активные предложения — declined, каждое — в историю аудита.
      const projUpd = await c.query(
        `update public.cake_projects set status = 'accepted', assigned_conditer_id = $2, order_id = $3, updated_at = now()
         where id = $1 and order_id is null`, [proj.id, offer.conditer_id, oid]
      );
      if ((projUpd.rowCount ?? 0) === 0) throw new Error('PROJECT_ALREADY_ORDERED');
      await c.query(`update public.cake_offers set status = 'accepted' where id = $1 and status = 'sent'`, [id]);
      const others = await c.query<{ id: string }>(
        `update public.cake_offers set status = 'declined' where project_id = $1 and id <> $2 and status = 'sent' returning id`,
        [proj.id, id]
      );
      for (const other of others.rows) {
        await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id, meta) values ($1,'builder.offer_auto_decline','cake_offer',$2,$3::jsonb)`,
          [user.id, other.id, JSON.stringify({ reason: 'accepted_other_offer', accepted_offer_id: id, order_id: oid })]);
      }
      await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id, meta) values ($1,'builder.offer_accept','cake_offer',$2,$3::jsonb)`,
        [user.id, id, JSON.stringify({ order_id: oid, price_minor: offer.price_minor })]);
      return ok({
        order_id: oid,
        message: 'Предложение принято и зафиксировано как коммерческий snapshot. Создан заказ — детали в кабинете.',
      }, { status: 201 });
    });
  });
}
