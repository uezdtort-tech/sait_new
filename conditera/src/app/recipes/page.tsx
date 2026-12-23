import Link from 'next/link';
import { buildSeoMetadata } from '@/lib/seo';
import { query } from '@/lib/db';
import { money } from '@/lib/http';

export const dynamic = 'force-dynamic';
export const metadata = buildSeoMetadata({ title: 'Рецепты', description: 'Авторские рецепты кондитеров Conditera: полный состав и технология с шагами — доступ к детали раскрывается после покупки рецепта.', path: '/recipes' });

type Recipe = { id: string; title: string; description: string; price_minor: number; conditer_name: string; allergens: string[] };

export default async function RecipesPage() {
  const recipes = await query<Recipe>(
    `select r.id, r.title, r.description, r.price_minor, r.allergens, pr.display_name as conditer_name
     from public.recipes r join public.profiles pr on pr.id = r.conditer_id
     where r.is_public = true and r.moderation_state = 'approved'
     order by r.created_at desc`
  );

  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <h1 className="text-2xl font-bold text-graphite">Маркетплейс рецептов</h1>
      <p className="mt-2 text-sm text-graphite-soft">
        Авторы публикуют проверенные рецептуры. Покупка открывает полный состав и технологию — доступ сохраняется навсегда. Автор получает оплату прямым расчётом (СБП) по подтверждению покупателя.
      </p>
      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 grid-cols-1">
        {recipes.map((r) => (
          <article key={r.id} className="flex flex-col rounded-2xl border border-line bg-card p-5">
            <h2 className="font-semibold text-graphite">{r.title}</h2>
            <p className="mt-1 text-sm text-graphite-soft">{r.description}</p>
            {r.allergens.length > 0 && <p className="mt-2 text-xs text-warmgray">Аллергены: {r.allergens.join(', ')}</p>}
            <p className="mt-2 text-xs text-warmgray">Автор: {r.conditer_name}</p>
            <p className="mt-2 font-bold text-berry">{money(r.price_minor)}</p>
            <Link href={`/recipes/${r.id}`} className="mt-3 rounded-lg bg-berry px-4 py-2 text-center text-sm font-medium text-white hover:bg-berry-deep touch-target">
              Смотреть
            </Link>
          </article>
        ))}
        {recipes.length === 0 && <p className="text-sm text-warmgray">Пока нет опубликованных рецептов.</p>}
      </div>
    </div>
  );
}
