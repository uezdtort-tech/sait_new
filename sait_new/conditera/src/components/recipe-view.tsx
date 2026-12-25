'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { apiPost } from '@/lib/api-client';
import { Lock } from 'lucide-react';

type RecipeView = {
  id: string; title: string; description: string; priceMinor: number; allergens: string[];
  ingredients: { name: string; amount: string }[]; steps: { n: number; text: string; minutes?: number }[];
  conditerName: string;
  conditerId: string;
};

export function RecipeView({ recipe, hasAccess, user, reviews }: {
  recipe: RecipeView; hasAccess: boolean; user: { id: string } | null;
  reviews: { rating: number; text: string; author: string }[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const fmt = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 0 });

  async function buy() {
    if (!user) {
      router.push('/login?next=/recipes/' + recipe.id);
      return;
    }
    setBusy(true);
    const res = await apiPost<{ message: string; settlement_instructions?: string }>(`/api/recipes/${recipe.id}/purchase`, {
      idempotency_key: (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : String(Date.now())),
    });
    setBusy(false);
    if (res.ok) {
      toast.success(res.data.message);
      router.refresh();
    } else {
      toast.error(res.error.message);
    }
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-6">
      <h1 className="text-2xl font-bold text-graphite">{recipe.title}</h1>
      <p className="mt-2 text-graphite-soft">{recipe.description}</p>
      <p className="mt-1 text-sm text-warmgray">Автор: <a href={`/conditer/${recipe.conditerId}`} className="link-action">{recipe.conditerName}</a>{recipe.allergens.length > 0 && ` · аллергены: ${recipe.allergens.join(', ')}`}</p>

      {hasAccess ? (
        <div className="mt-6 grid gap-6 sm:grid-cols-2 grid-cols-1">
          <section aria-labelledby="ing-title">
            <h2 id="ing-title" className="font-semibold text-graphite">Ингредиенты</h2>
            <ul className="mt-2 space-y-1 text-sm text-graphite-700">
              {recipe.ingredients.map((i, idx) => (
                <li key={idx} className="flex justify-between rounded-lg bg-card px-3 py-2">
                  <span>{i.name}</span><span className="text-warmgray">{i.amount}</span>
                </li>
              ))}
            </ul>
          </section>
          <section aria-labelledby="steps-title">
            <h2 id="steps-title" className="font-semibold text-graphite">Технология</h2>
            <ol className="mt-2 space-y-2 text-sm text-graphite-700">
              {recipe.steps.map((s, idx) => (
                <li key={idx} className="rounded-lg bg-card p-3">
                  <span className="mr-2 font-bold text-berry">{idx + 1}.</span>{s.text}
                  {s.minutes ? <span className="ml-2 text-xs text-warmgray">~{s.minutes} мин</span> : null}
                </li>
              ))}
            </ol>
          </section>
        </div>
      ) : (
        <div className="mt-6 rounded-2xl border border-line bg-card p-6 text-center">
          <Lock className="mx-auto h-8 w-8 text-warmgray" aria-hidden />
          <p className="mt-2 text-sm text-graphite-soft">Полный состав и технология открываются после покупки рецепта.</p>
          <p className="mt-1 text-2xl font-bold text-berry">{fmt.format(recipe.priceMinor / 100)}</p>
          <button onClick={buy} disabled={busy} className="mt-3 rounded-xl bg-berry px-8 py-3 font-medium text-white hover:bg-berry-deep disabled:opacity-50 touch-target">
            {busy ? 'Оформляем…' : 'Купить рецепт'}
          </button>
          <p className="mt-2 text-xs text-warmgray">Оплата прямым расчётом автору; доступ к содержимому — сразу после подтверждения.</p>
        </div>
      )}

      {reviews.length > 0 && (
        <section className="mt-8">
          <h2 className="font-semibold text-graphite">Оценки рецепта</h2>
          <ul className="mt-2 space-y-2">
            {reviews.map((r, i) => (
              <li key={i} className="rounded-lg bg-card p-3 text-sm">«{r.text}» — {r.author} · {'★'.repeat(r.rating)}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
