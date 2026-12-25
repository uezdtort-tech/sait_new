// Избранное: переключение сердечка и список. can() не нужен — личный список покупателя.
import { withTransaction, query, queryOne } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { logAudit } from '@/lib/rbac';

export async function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const items = await query<{ product_id: string; slug: string; title: string; price_minor: string; photos: { url: string }[]; rating_avg: string | null; rating_count: string; conditer_name: string }>(
      `select f.product_id, p.slug, p.title, p.price_minor, p.photos,
              (avg(r.rating) filter (where r.moderation_state = 'approved'))::numeric(3,2) as rating_avg,
              count(distinct r.id) filter (where r.moderation_state = 'approved') as rating_count,
              pr.display_name as conditer_name
       from public.favorites f
       join public.products p on p.id = f.product_id
       join public.profiles pr on pr.id = p.conditer_id
       left join public.reviews r on r.product_id = p.id
       where f.user_id = $1
       group by f.product_id, p.slug, p.title, p.price_minor, p.photos, pr.display_name
       order by f.created_at desc`,
      [user.id]
    );
    return ok({ items });
  });
}

export async function POST(req: Request) {
  return apiHandler(req, { mutate: true }, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized('Добавление в избранное доступно после входа');
    const body = await req.json().catch(() => null);
    const productId = typeof body?.product_id === 'string' ? body.product_id : '';
    if (!productId) return HTTP.badRequest('Требуется product_id');
    const product = await queryOne(`select id from public.products where id = $1 and is_active = true`, [productId]);
    if (!product) return HTTP.notFound('Товар не найден');

    const existing = await queryOne(`select 1 from public.favorites where user_id = $1 and product_id = $2`, [user.id, productId]);
    await withTransaction(async (c) => {
      if (existing) {
        await c.query(`delete from public.favorites where user_id = $1 and product_id = $2`, [user.id, productId]);
      } else {
        await c.query(`insert into public.favorites(user_id, product_id) values ($1,$2) on conflict (user_id, product_id) do nothing`, [user.id, productId]);
      }
      await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id) values ($1,$2,'product',$3)`, [user.id, existing ? 'favorites.remove' : 'favorites.add', productId]);
    });
    return ok({ product_id: productId, favorite: !existing, message: existing ? 'Убрано из избранного' : 'Добавлено в избранное' });
  });
}
