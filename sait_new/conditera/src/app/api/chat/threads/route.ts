// Чат поддержки: список тредов пользователя, создание треда, история сообщений.
// Realtime — через socket.io мини-сервис (Caddy/gateway проксирует /socket.io → :3030).
import { randomUUID } from 'node:crypto';
import { withTransaction } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { hasRole } from '@/lib/rbac';

export async function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const url = new URL(req.url);
    const threadId = url.searchParams.get('thread_id');

    if (threadId) {
      const threads = await withTransaction(async (c) =>
        (await c.query(`select id, subject, created_by_user_id, assigned_support_id, status, kind, order_id from public.chat_threads where id = $1`, [threadId])).rows
      );
      const thread = threads[0];
      if (!thread) return HTTP.notFound('Тред не найден');
      const isSupport = hasRole(user, 'support') || hasRole(user, 'admin') || hasRole(user, 'super_admin');
      // service-тред: обе стороны заказа имеют доступ к обращению по своему заказу
      const serviceParty = thread.kind === 'service' && thread.order_id
        ? (await withTransaction(async (c) =>
            c.query(`select 1 from public.orders where id = $1 and (client_id = $2 or conditer_id = $2)`, [thread.order_id, user.id])
          )).rows.length > 0
        : false;
      if (thread.created_by_user_id !== user.id && thread.assigned_support_id !== user.id && !isSupport && !serviceParty) {
        return HTTP.forbidden('Нет доступа к треду');
      }
      const messages = await withTransaction(async (c) =>
        (await c.query(`select id, sender_id, sender_kind, body, created_at from public.chat_messages where thread_id = $1 order by created_at asc limit 200`, [threadId])).rows
      );
      return ok({ thread, messages });
    }

    const isSupport = hasRole(user, 'support') || hasRole(user, 'admin') || hasRole(user, 'super_admin');
    const threads = await withTransaction(async (c) =>
      isSupport
        ? (await c.query(
            `select t.id, t.subject, t.status, t.updated_at, pr.display_name as creator
             from public.chat_threads t join public.profiles pr on pr.id = t.created_by_user_id
             where t.assigned_support_id = $1 or t.assigned_support_id is null
             order by t.updated_at desc limit 50`,
            [user.id]
          )).rows
        : (await c.query(
            `select id, subject, status, updated_at, kind, order_id from public.chat_threads
             where created_by_user_id = $1
                or (kind = 'service' and order_id in (select id from public.orders where client_id = $1 or conditer_id = $1))
             order by updated_at desc limit 30`,
            [user.id]
          )).rows
    );
    return ok({ threads, is_support: isSupport });
  });
}

export async function POST(req: Request) {
  return apiHandler(req, { mutate: true }, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const body = await req.json().catch(() => null);
    if (!body || typeof body.subject !== 'string' || !body.subject.trim() || typeof body.first_message !== 'string' || !body.first_message.trim()) {
      return HTTP.badRequest('Требуются subject и first_message');
    }
    // Обслуживание по заказу: service-тред привязывается к заказу и виден обеим сторонам.
    // kind='service' валиден только вместе с order_id, участником которого является автор.
    let orderId: string | null = null;
    if (typeof body.order_id === 'string' && body.order_id) {
      const order = (await withTransaction(async (c) =>
        c.query(`select id, client_id, conditer_id, order_number from public.orders where id = $1`, [body.order_id])
      )).rows[0] as { id: string; client_id: string; conditer_id: string; order_number: string } | undefined;
      if (!order) return HTTP.notFound('Заказ не найден');
      if (order.client_id !== user.id && order.conditer_id !== user.id) {
        return HTTP.forbidden('Обращение по заказу может создать только его участник', 'WRONG_PARTY');
      }
      orderId = order.id;
    }
    const kind = orderId ? 'service' : 'support';
    const subject = orderId ? `Обслуживание заказа: ${body.subject.trim().slice(0, 150)}` : body.subject.trim().slice(0, 200);
    const threadId = randomUUID();
    await withTransaction(async (c) => {
      await c.query(
        `insert into public.chat_threads(id, subject, created_by_user_id, kind, order_id) values ($1,$2,$3,$4,$5)`,
        [threadId, subject, user.id, kind, orderId]
      );
      await c.query(
        `insert into public.chat_messages(thread_id, sender_id, sender_kind, body) values ($1,$2,'user',$3)`,
        [threadId, user.id, body.first_message.trim()]
      );
      await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id) values ($1,'chat.thread_create','thread',$2)`, [user.id, threadId]);
    });
    return ok({ thread_id: threadId, message: 'Обращение создано. Специалист подключится в чате.' }, { status: 201 });
  });
}
