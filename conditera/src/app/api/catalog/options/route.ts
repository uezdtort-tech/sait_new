// Список товаров каталога для привязки в планах Personal Moments (публичные активные карточки)
import { query } from '@/lib/db';
import { apiHandler, ok } from '@/lib/http';

export async function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const rows = await query<{ product_id: string; slug: string; title: string }>(
      `select id as product_id, slug, title from public.products
       where is_active = true and moderation_state = 'approved'
       order by created_at desc limit 200`
    );
    return ok({ products: rows });
  });
}
