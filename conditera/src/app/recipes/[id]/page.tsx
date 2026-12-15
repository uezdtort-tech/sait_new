import { notFound } from 'next/navigation';
import { queryOne } from '@/lib/db';
import { currentUser } from '@/lib/http';
import { RecipeView } from '@/components/recipe-view';

export const dynamic = 'force-dynamic';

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

  return (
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
      }}
      hasAccess={purchased || isAuthor}
      user={user ? { id: user.id } : null}
      reviews={[]}
    />
  );
}
