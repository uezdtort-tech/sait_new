// Список рецептур, доступных кондитеру для привязки к предложению (ТЗ §5: автор,
// владелец, участники и исполнитель; закрытые рецептуры посторонним не раскрываются).
// Возвращает только метаданные и allergens — состав/шаги отдаются только при расчёте
// спецификации на сервере; полный текст рецепта остаётся на странице рецепта по его правам.
import { query } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';

export async function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    if (!user.permissions.includes('builder.offer')) {
      return HTTP.forbidden('Список рецептур для предложений доступен исполнителям');
    }
    // Доступность: публичная одобренная | моя | купленная. Закрытые чужие — не попадают в выборку.
    const recipeRows = await query(
      `select r.id, r.title, r.description, r.allergens, r.is_public, r.price_minor,
              r.conditer_id, pr.display_name as author, r.output_g,
              jsonb_array_length(r.ingredients) as ingredients_count,
              coalesce((select sum((s->>'minutes')::numeric) from jsonb_array_elements(r.steps) s), 0)::int as minutes_total
       from public.recipes r
       join public.profiles pr on pr.id = r.conditer_id
       where r.moderation_state = 'approved'
         and ( (r.is_public = true)
            or r.conditer_id = $1
            or exists (select 1 from public.recipe_purchases rp where rp.recipe_id = r.id and rp.buyer_id = $1) )
       order by r.title asc limit 300`,
      [user.id]
    );
    return ok({
      recipes: recipeRows.map((r) => ({
        id: r.id,
        title: r.title,
        description: r.description,
        allergens: r.allergens ?? [],
        price_minor: Number(r.price_minor),
        author: r.author,
        own: r.conditer_id === user.id,
        is_public: r.is_public,
        ingredients_count: Number(r.ingredients_count ?? 0),
        minutes_total: Number(r.minutes_total ?? 0),
        output_g: r.output_g == null ? null : Number(r.output_g),
      })),
    });
  });
}
