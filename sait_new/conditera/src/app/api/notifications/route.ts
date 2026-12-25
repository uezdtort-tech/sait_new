// Уведомления: центр in-app + предпочтения пользователя (категории×каналы).
import { withTransaction, queryOne } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';

export async function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const notifications = await withTransaction(async (c) =>
      (await c.query(`select id, title, body, link, read_at, created_at from public.in_app_notifications where user_id = $1 order by created_at desc limit 50`, [user.id])).rows
    );
    const preferences = await withTransaction(async (c) =>
      (await c.query(`select category, channel, enabled from public.notification_preferences where user_id = $1`, [user.id])).rows
    );
    const unread = notifications.filter((n) => !n.read_at).length;
    return ok({ notifications, preferences, unread });
  });
}

export async function POST(req: Request) {
  return apiHandler(req, { mutate: true }, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const body = await req.json().catch(() => null);
    if (!body?.action) return HTTP.badRequest('Требуется action');

    if (body.action === 'read_all') {
      await withTransaction(async (c) => {
        await c.query(`update public.in_app_notifications set read_at = now() where user_id = $1 and read_at is null`, [user.id]);
      });
      return ok({ message: 'Все уведомления прочитаны' });
    }
    if (body.action === 'set_preference') {
      if (!body.category || !body.channel || typeof body.enabled !== 'boolean') {
        return HTTP.badRequest('Требуются category, channel, enabled');
      }
      // security-уведомления не отключаются по требованию безопасности
      if (body.category === 'security' && !body.enabled) {
        return HTTP.forbidden('Критические security-уведомления не отключаются', 'SECURITY_NOT_DISABLABLE');
      }
      const allowedCategories = new Set(['security', 'transactional', 'service', 'marketing']);
      const allowedChannels = new Set(['in_app', 'email', 'sms']);
      if (!allowedCategories.has(body.category) || !allowedChannels.has(body.channel)) {
        return HTTP.badRequest('Некорректные категория или канал');
      }
      await withTransaction(async (c) => {
        await c.query(
          `insert into public.notification_preferences(user_id, category, channel, enabled) values ($1,$2,$3,$4)
           on conflict (user_id, category, channel) do update set enabled = $4`,
          [user.id, body.category, body.channel, body.enabled]
        );
      });
      return ok({ message: 'Предпочтение сохранено' });
    }
    return HTTP.badRequest('Неизвестное действие');
  });
}
