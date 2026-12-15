// Подписка на новости (футер референса). Идемпотентно: повторная подписка того же адреса не создаёт дубль.
// Подтверждение двойным opt-in зависит от SMTP; без SMTP — честный статус в ответе.
import { withTransaction, queryOne } from '@/lib/db';
import { apiHandler, clientIp, HTTP, ok, rateLimit } from '@/lib/http';

export async function POST(req: Request) {
  return apiHandler(
    req,
    { mutate: true, rate: { key: `newsletter:${clientIp(req)}`, limit: 10, windowMs: 60_000 } },
    async () => {
      const body = await req.json().catch(() => null);
      const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return HTTP.badRequest('Некорректный адрес электронной почты');

      const smtpConfigured = Boolean(process.env.SMTP_HOST);
      const existing = await queryOne<{ id: string; unsubscribed_at: string | null }>(
        `select id, unsubscribed_at from public.newsletter_subscriptions where email = $1`,
        [email]
      );
      await withTransaction(async (c) => {
        if (existing) {
          // возобновляем подписку, если ранее отписывались
          await c.query(`update public.newsletter_subscriptions set unsubscribed_at = null where id = $1`, [existing.id]);
        } else {
          await c.query(`insert into public.newsletter_subscriptions(email) values ($1) on conflict (email) do nothing`, [email]);
        }
        await c.query(
          `insert into public.outbox_events(event_type, payload, idempotency_key)
           values ('newsletter.subscribed', $1::jsonb, $2) on conflict (idempotency_key) do nothing`,
          [JSON.stringify({ email, smtp_configured: smtpConfigured }), `newsletter:${email}:${existing ? 'renew' : 'new'}`]
        );
      });

      return ok({
        message: smtpConfigured
          ? 'Готово! Письмо с подтверждением отправлено на указанный адрес.'
          : 'Вы подписаны на новости. Подтверждающее письмо будет отправлено, когда SMTP-провайдер будет подключён (сейчас он не настроен).',
        smtp_configured: smtpConfigured,
      });
    }
  );
}
