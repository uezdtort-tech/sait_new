// Избранное на кондитеров: переключение сердечка в карточке мастера (§2 ТЗ).
// Личный список покупателя; can() не нужен — как favorites товаров.
import { query, queryOne, withTransaction } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';

export async function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const conditerId = new URL(req.url).searchParams.get('conditer_id') ?? '';
    if (conditerId) {
      const row = await queryOne(`select 1 as f from public.favorite_conditers where user_id = $1 and conditer_id = $2`, [user.id, conditerId]);
      return ok({ favorite: Boolean(row) });
    }
    // Список избранных мастеров (кабинет): только активные профили кондитеров/студий
    const items = await query<{ conditer_id: string; name: string; city: string | null; photo: string | null; products: string }>(
      `select fc.conditer_id, pr.display_name as name, pr.city, pr.avatar_url as photo,
              (select count(*) from public.products p where p.conditer_id = pr.id and p.is_active = true and p.moderation_state = 'approved' and p.kind = 'good')::text as products
       from public.favorite_conditers fc
       join public.profiles pr on pr.id = fc.conditer_id and pr.account_state = 'active'
       where fc.user_id = $1
       order by fc.created_at desc`,
      [user.id]
    );
    return ok({ items: items.map((i) => ({ ...i, products: Number(i.products) })) });
  });
}

export async function POST(req: Request) {
  return apiHandler(req, { mutate: true }, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized('Добавление в избранное доступно после входа');
    const body = await req.json().catch(() => null);
    const conditerId = typeof body?.conditer_id === 'string' ? body.conditer_id : '';
    if (!conditerId) return HTTP.badRequest('Требуется conditer_id');
    // Избранным может стать только действующий кондитер/студия — не произвольный профиль
    const conditer = await queryOne<{ id: string }>(
      `select p.id from public.profiles p
       where p.id = $1 and p.account_state = 'active'
         and exists (select 1 from public.user_roles ur join public.roles ro on ro.id = ur.role_id
                     where ur.user_id = p.id and ro.slug in ('conditer','studio'))`,
      [conditerId]
    );
    if (!conditer) return HTTP.notFound('Кондитер не найден');

    const existing = await queryOne(`select 1 from public.favorite_conditers where user_id = $1 and conditer_id = $2`, [user.id, conditerId]);
    await withTransaction(async (c) => {
      if (existing) {
        await c.query(`delete from public.favorite_conditers where user_id = $1 and conditer_id = $2`, [user.id, conditerId]);
      } else {
        await c.query(`insert into public.favorite_conditers (user_id, conditer_id) values ($1, $2)`, [user.id, conditerId]);
      }
    });
    return ok({ favorite: !existing, message: existing ? 'Кондитер убран из избранного' : 'Кондитер добавлен в избранное' });
  });
}
