#!/usr/bin/env python3
# Этапы 3-4 SEO: recipes/[id] (generateMetadata + Recipe JSON-LD + крошки),
# catalog (canonical-стратегия фильтров + крошки).
from pathlib import Path

ROOT = Path('/home/z/my-project/sait_new/conditera')
PATCHED = []

def patch(relpath, old, new):
    p = ROOT / relpath
    s = p.read_text(encoding='utf-8')
    assert old in s, f'ANCHOR NOT FOUND in {relpath}: {old[:80]}...'
    assert s.count(old) == 1, f'ANCHOR NOT UNIQUE in {relpath}: {old[:80]}...'
    p.write_text(s.replace(old, new), encoding='utf-8')
    PATCHED.append(relpath)

# ================= recipes/[id]/page.tsx =================
F = 'src/app/recipes/[id]/page.tsx'

patch(F,
"""import { notFound } from 'next/navigation';
import { queryOne } from '@/lib/db';
import { currentUser } from '@/lib/http';
import { RecipeView } from '@/components/recipe-view';

export const dynamic = 'force-dynamic';""",
"""import { notFound } from 'next/navigation';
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
}""")

patch(F,
"""  return (
    <RecipeView
      recipe={{""",
"""  // Structured data (ТЗ §9): полный Recipe — только при оплаченном доступе
  // (состав и шаги — платный контент, в публичную разметку не попадают).
  const recipeLd: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'Recipe',
    name: recipe.title,
    description: truncateDescription(recipe.description, 300),
    author: { '@type': 'Person', name: recipe.conditer_name },
    ...(hasAccess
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
        recipe={{""")

# закрыть добавленный wrapper-див в конце return
patch(F,
"""      reviews={[]}
    />
  );
}""",
"""      reviews={[]}
      />
    </div>
  );
}""")

print('OK:', PATCHED)
