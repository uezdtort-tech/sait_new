// Покупка рецепта (маркетплейс рецептов): идемпотентная покупка; оплата — прямой расчёт автору (СБП).
// Доступ к содержимому даётся только покупателю/автору (RLS + серверная проверка).
import { randomUUID } from 'node:crypto';
import { withTransaction, queryOne } from '@/lib/db';
import { apiHandler, clientIp, currentUser, HTTP, ok, rateLimit } from '@/lib/http';
import { logAudit } from '@/lib/rbac';

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return apiHandler(
    req,
    { mutate: true, rate: { key: `recipe-buy:${clientIp(req)}`, limit: 15, windowMs: 60_000 } },
    async () => {
      const user = await currentUser();
      if (!user) return HTTP.unauthorized();
      if (!user.permissions.includes('recipes.purchase')) return HTTP.forbidden('Нет права покупки рецептов');
      const { id } = await ctx.params;
      const body = await req.json().catch(() => null);
      const idempotencyKey = typeof body?.idempotency_key === 'string' && body.idempotency_key ? body.idempotency_key : `recipe-buy:${user.id}:${id}`;

      const recipe = await queryOne<{ id: string; title: string; price_minor: string; conditer_id: string }>(
        `select id, title, price_minor, conditer_id from public.recipes where id = $1 and is_public = true and moderation_state = 'approved'`,
        [id]
      );
      if (!recipe) return HTTP.notFound('Рецепт не найден');
      if (recipe.conditer_id === user.id) return HTTP.badRequest('Это ваш рецепт', 'OWN_RECIPE');

      const existing = await queryOne(`select 1 from public.recipe_purchases where recipe_id = $1 and buyer_id = $2`, [id, user.id]);
      if (existing) return ok({ message: 'Рецепт уже куплен — доступ открыт', recipe_id: id, duplicated: true });

      const created = await withTransaction(async (c) => {
        const res = await c.query<{ id: string }>(
          `insert into public.recipe_purchases(recipe_id, buyer_id, price_minor, idempotency_key)
           values ($1,$2,$3,$4)
           on conflict (recipe_id, buyer_id) do nothing
           returning id`,
          [id, user.id, recipe.price_minor, idempotencyKey]
        );
        if (res.rowCount === 0) return null;
        await c.query(
          `insert into public.outbox_events(event_type, payload) values ('recipe.purchased', $1::jsonb)`,
          [JSON.stringify({ recipe_id: id, buyer_id: user.id, author_id: recipe.conditer_id, price_minor: recipe.price_minor, recipe_title: recipe.title })]
        );
        await c.query(
          `insert into public.financial_ledger_entries(id, transaction_id, account_code, direction, amount_minor, currency, actor_user_id, note, idempotency_key)
           values (gen_random_uuid(), $1, 'external_direct_settlement', 'credit', $2, 'RUB', $3, 'Прямой расчёт за рецепт (вне платформы)', $4),
                  (gen_random_uuid(), $1, 'external_direct_settlement', 'debit', $2, 'RUB', $3, 'Прямой расчёт за рецепт (вне платформы)', $5)`,
          [randomUUID(), recipe.price_minor, user.id, `recipe-credit:${id}:${user.id}`, `recipe-debit:${id}:${user.id}`]
        );
        await logAudit(user.id, 'recipe.purchase', 'recipe', id, { idempotency_key: idempotencyKey });
        return res.rows[0]?.id ?? null;
      });

      if (!created) return ok({ message: 'Рецепт уже куплен — доступ открыт', recipe_id: id, duplicated: true });

      return ok({
        recipe_id: id,
        message: 'Покупка оформлена. Автор пришлёт реквизиты для прямого расчёта (СБП); доступ к рецепту уже открыт.',
      }, { status: 201 });
    }
  );
}
