import Link from 'next/link';
import { query } from '@/lib/db';
import { money } from '@/lib/http';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Маркетплейс рецептов' };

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
      <h1 className="text-2xl font-bold text-graphite-800">Маркетплейс рецептов</h1>
      <p className="mt-2 text-sm text-graphite-600">
        Авторы публикуют проверенные рецептуры. Покупка открывает полный состав и технологию — доступ сохраняется навсегда. Автор получает оплату прямым расчётом (СБП) по подтверждению покупателя.
      </p>
      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {recipes.map((r) => (
          <article key={r.id} className="flex flex-col rounded-2xl border border-cream-300 bg-cream-100 p-5">
            <h2 className="font-semibold text-graphite-800">{r.title}</h2>
            <p className="mt-1 text-sm text-graphite-600">{r.description}</p>
            {r.allergens.length > 0 && <p className="mt-2 text-xs text-graphite-400">Аллергены: {r.allergens.join(', ')}</p>}
            <p className="mt-2 text-xs text-graphite-400">Автор: {r.conditer_name}</p>
            <p className="mt-2 font-bold text-berry-600">{money(r.price_minor)}</p>
            <Link href={`/recipes/${r.id}`} className="mt-3 rounded-lg bg-berry-600 px-4 py-2 text-center text-sm font-medium text-white hover:bg-berry-700 touch-target">
              Смотреть
            </Link>
          </article>
        ))}
        {recipes.length === 0 && <p className="text-sm text-graphite-400">Пока нет опубликованных рецептов.</p>}
      </div>
    </div>
  );
}
