// Публикация одобренных постов канала (ТЗ §Расписание публикаций, auto-post).
// Авторизация: X-Cron-Secret (cron-runner / host-crontab */30) или админ-сессия.
// Идемпотентно: уже опубликованные (telegram_message_id заполнен) повторно не отправляются.
import { query } from '@/lib/db';
import { telegramConfig, tgApi } from '@/lib/telegram-bot';
import { apiHandler, currentUser, ok, HTTP } from '@/lib/http';

export async function POST(req: Request) {
  return apiHandler(req, {}, async () => {
    const cronExpected = process.env.CRON_SECRET?.trim();
    const cronOk = !!cronExpected && req.headers.get('x-cron-secret') === cronExpected;
    let adminOk = false;
    if (!cronOk) {
      const user = await currentUser();
      adminOk = !!user && (user.roles.includes('admin') || user.roles.includes('super_admin'));
    }
    if (!cronOk && !adminOk) return HTTP.forbidden('Требуется X-Cron-Secret или админ-сессия');

    const { token, channelId } = telegramConfig();
    if (!token) return ok({ published: 0, skipped: 'TELEGRAM_BOT_TOKEN не задан' });
    if (!channelId) return ok({ published: 0, skipped: 'TELEGRAM_CHANNEL_ID не задан' });

    const pending = await query<{ id: string; title: string; body: string }>(
      `select id, title, body from public.channel_posts
       where approved = true and telegram_message_id is null
       order by created_at asc limit 10`
    );
    let published = 0;
    const failed: string[] = [];
    for (const post of pending) {
      const text = post.title ? `${post.title}\n\n${post.body}` : post.body;
      const res = await tgApi('sendMessage', { chat_id: channelId, text });
      const messageId = (res.result as { message_id?: number } | undefined)?.message_id;
      if (!res.ok || !messageId) {
        failed.push(post.id);
        continue;
      }
      await query(`update public.channel_posts set telegram_message_id = $2, published_at = now() where id = $1`, [post.id, messageId]);
      published += 1;
    }
    return ok({ published, failed: failed.length, total_pending: pending.length });
  });
}
