import { currentUser } from '@/lib/http';
import { query } from '@/lib/db';
import { ConditerCatalog } from '@/components/conditer-catalog';
import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Мой каталог' };

export default async function CabinetCatalogPage() {
  const user = await currentUser();
  if (!user) redirect('/login?next=/cabinet/catalog');
  if (!user.permissions.includes('catalog.create')) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12 text-center">
        <h1 className="text-xl font-bold text-graphite">Каталог доступен кондитерам</h1>
        <p className="mt-2 text-graphite-soft">Ваш активный контекст — «{user.active_role_context}». Роль кондитера назначает администратор платформы.</p>
      </div>
    );
  }

  const [products, categories] = await Promise.all([
    query<{
      id: string; title: string; slug: string; price_minor: string; is_active: boolean; moderation_state: string;
      min_lead_hours: number; weight_g: number | null; description: string; kind: 'good' | 'service'; category_id: string;
      price_note: string | null; service_options: { name: string; price_minor: number; note?: string }[] | null;
      service_terms: string | null; availability_note: string | null; photos: { url: string; alt?: string }[];
      allergens: string[]; sugar_substitutes: string[];
    }>(
      `select id, title, slug, price_minor, is_active, moderation_state, min_lead_hours, weight_g, description,
              kind, category_id, price_note, service_options, service_terms, availability_note, photos, allergens, sugar_substitutes
       from public.products where conditer_id = $1 order by created_at desc`,
      [user.id]
    ),
    query<{ id: string; title: string }>(
      `select id, title from public.categories where is_active = true and parent_id is not null order by title`
    ),
  ]);

  return <ConditerCatalog
    products={products.map((p) => ({ ...p, price_minor: Number(p.price_minor), service_options: p.service_options ?? [], photos: p.photos ?? [], allergens: p.allergens ?? [], sugar_substitutes: p.sugar_substitutes ?? [] }))}
    categories={categories}
  />;
}
