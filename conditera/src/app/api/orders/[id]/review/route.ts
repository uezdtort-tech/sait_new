// Отзыв по подтверждённому заказу (ТЗ 3.10): привязан к заказу, оценка вкуса/внешнего вида/коммуникации/доставки.
import { withTransaction, queryOne } from '@/lib/db';
import { apiHandler, clientIp, currentUser, HTTP, ok, rateLimit } from '@/lib/http';

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return apiHandler(
    req,
    { mutate: true, rate: { key: `review:${clientIp(req)}`, limit: 10, windowMs: 60_000 } },
    async () => {
      const user = await currentUser();
      if (!user) return HTTP.unauthorized();
      const { id } = await ctx.params;
      const body = await req.json().catch(() => null);
      const rating = Number(body?.rating);
      if (!Number.isInteger(rating) || rating < 1 || rating > 5) return HTTP.badRequest('Оценка от 1 до 5');
      const text = typeof body?.text === 'string' ? body.text.trim() : '';
      if (!text) return HTTP.badRequest('Напишите текст отзыва');

      const order = await queryOne<{ id: string; client_id: string; conditer_id: string; status: string }>(
        `select id, client_id, conditer_id, status from public.orders where id = $1`,
        [id]
      );
      if (!order) return HTTP.notFound('Заказ не найден');
      if (order.client_id !== user.id) return HTTP.forbidden('Отзыв может оставить только покупатель заказа');
      if (order.status !== 'completed') {
        return HTTP.conflict('Отзыв доступен после завершения заказа', 'ORDER_NOT_COMPLETED', { current_state: order.status });
      }
      const firstItem = await queryOne<{ product_id: string | null }>(
        `select product_id from public.order_items where order_id = $1 and product_id is not null limit 1`,
        [id]
      );
      const existing = await queryOne<{ id: string }>(`select id from public.reviews where order_id = $1`, [id]);
      if (existing) return HTTP.conflict('Отзыв по этому заказу уже оставлен', 'REVIEW_EXISTS');

      await withTransaction(async (c) => {
        await c.query(
          `insert into public.reviews(order_id, author_id, product_id, conditer_id, rating, text, taste_rating, appearance_rating, communication_rating, delivery_rating)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [
            id, user.id, firstItem?.product_id ?? null, order.conditer_id, rating, text,
            clampRating(body?.taste_rating), clampRating(body?.appearance_rating), clampRating(body?.communication_rating), clampRating(body?.delivery_rating),
          ]
        );
        await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id) values ($1,'review.create','order',$2)`, [user.id, id]);
      });

      return ok({ message: 'Спасибо! Отзыв опубликован.' }, { status: 201 });
    }
  );
}

function clampRating(v: unknown): number | null {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 5) return null;
  return n;
}
