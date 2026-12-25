import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { queryOne } from '@/lib/db';
import { currentUser } from '@/lib/http';
import { buildSeoMetadata, truncateDescription, jsonLdScript } from '@/lib/seo';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { RecipeView } from '@/components/recipe-view';

export const dynamic = 'force-dynamic';

// Метаданные рецепта (ТЗ §7): название, описание, автор. Платный закрытый состав
// (ингредиенты/технология) в сниппеты не раскрывается — описание страницы содержит
// только открытую аннотацию рецепта.
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return buildSeoMetadata({ title: 'Рецепт', description: 'Рецепт на платформе Conditera.', path: '/recipes' });
  const row = await queryOne<{ title: string; description: string; conditer_name: string }>(
    `select r.title, r.description, pr.display_name as conditer_name
     from public.recipes r join public.profiles pr on pr.id = r.conditer_id
     where r.id = $1 and r.is_public = true and r.moderation_state = 'approved'`,
    [id]
  ).catch(() => null);
  if (!row) return buildSeoMetadata({ title: 'Рецепт', description: 'Рецепт на платформе Conditera.', path: '/recipes' });
  return buildSeoMetadata({
    title: `${row.title} — рецепт кондитера ${row.conditer_name}`,
    description: truncateDescription(`${row.description} Автор — кондитер ${row.conditer_name}. Полная технология раскрывается после покупки рецепта на платформе.`),
    path: `/recipes/${id}`,
  });
}

type Recipe = {
  id: string; title: string; description: string; price_minor: number; allergens: string[];
  ingredients: { name: string; amount: string }[]; steps: { n: number; text: string; minutes?: number }[];
  conditer_id: string; conditer_name: string;
};

export default async function RecipePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await currentUser();
  const recipe = await queryOne<Recipe>(
    `select r.id, r.title, r.description, r.price_minor, r.allergens, r.ingredients, r.steps, r.conditer_id, pr.display_name as conditer_name
     from public.recipes r join public.profiles pr on pr.id = r.conditer_id
     where r.id = $1 and r.is_public = true and r.moderation_state = 'approved'`,
    [id]
  );
  if (!recipe) notFound();

  const purchased = user
    ? Boolean(await queryOne(`select 1 from public.recipe_purchases where recipe_id = $1 and buyer_id = $2`, [id, user.id]))
    : false;
  const isAuthor = user?.id === recipe.conditer_id;

  // Structured data (ТЗ §9): полный Recipe — только при оплаченном доступе
  // (состав и шаги — платный контент, в публичную разметку не попадают).
  const recipeLd: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'Recipe',
    name: recipe.title,
    description: truncateDescription(recipe.description, 300),
    author: { '@type': 'Person', name: recipe.conditer_name },
    ...(purchased || isAuthor
      ? {
          recipeIngredient: (recipe.ingredients ?? []).map((i) => `${i.name} — ${i.amount}`),
          recipeInstructions: (recipe.steps ?? [])
            .sort((a, b) => a.n - b.n)
            .map((s) => ({ '@type': 'HowToStep', text: s.text })),
        }
      : {}),
  };

  return (
    <div className="mx-auto max-w-4xl px-4 py-6">
      <Breadcrumbs items={[
        { label: 'Главная', href: '/' },
        { label: 'Рецепты', href: '/recipes' },
        { label: recipe.title },
      ]} />
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLdScript(recipeLd)} />
      <RecipeView
        recipe={{
        id: recipe.id,
        title: recipe.title,
        description: recipe.description,
        priceMinor: recipe.price_minor,
        allergens: recipe.allergens,
        ingredients: recipe.ingredients ?? [],
        steps: recipe.steps ?? [],
        conditerName: recipe.conditer_name,
        conditerId: recipe.conditer_id,
      }}
      hasAccess={purchased || isAuthor}
      user={user ? { id: user.id } : null}
      reviews={[]}
      />
    </div>
  );
}
