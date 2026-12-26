import { currentUser } from '@/lib/http';
import { query } from '@/lib/db';
import { redirect } from 'next/navigation';
import { ProductCard, type ProductCardData } from '@/components/product-card';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Избранное' };

// Избранное покупателя: товары, отмеченные сердечком (таблица favorites)
export default async function FavoritesPage() {
  const user = await currentUser();
  if (!user) redirect('/login?next=/cabinet/favorites');

  const rows = await query<{
    product_id: string; slug: string; title: string; price_minor: string; photos: { url: string }[];
    conditer_id: string; conditer_name: string; weight_g: number | null; min_lead_hours: number;
    rating_avg: string | null; rating_count: string; badge: 'hit' | 'new' | null;
  }>(
    `select p.id as product_id, p.slug, p.title, p.price_minor, p.photos, p.conditer_id, p.weight_g, p.min_lead_hours,
            pr.display_name as conditer_name,
            (avg(r.rating) filter (where r.moderation_state = 'approved'))::numeric(3,2) as rating_avg,
            count(distinct r.id) filter (where r.moderation_state = 'approved') as rating_count,
            case
              when coalesce((avg(r.rating) filter (where r.moderation_state = 'approved')), 0) >= 4.8
                   and count(distinct r.id) filter (where r.moderation_state = 'approved') > 0 then 'hit'
              when p.created_at >= now() - interval '7 days' then 'new'
              else null end as badge
     from public.favorites f
     join public.products p on p.id = f.product_id
     join public.profiles pr on pr.id = p.conditer_id
     left join public.reviews r on r.product_id = p.id
     where f.user_id = $1
     group by p.id, pr.display_name, f.created_at
     order by f.created_at desc`,
    [user.id]
  );

  const cards: ProductCardData[] = rows.map((p) => ({
    productId: p.product_id,
    slug: p.slug,
    title: p.title,
    priceMinor: Number(p.price_minor),
    photo: p.photos[0]?.url ?? '/products/bento-malenkiy.svg',
    conditerName: p.conditer_name,
    conditerId: p.conditer_id,
    weightG: p.weight_g,
    minLeadHours: p.min_lead_hours,
    rating: p.rating_count ? { avg: Number(p.rating_avg ?? 0), count: Number(p.rating_count) } : null,
    badge: p.badge,
    favorite: true,
  }));

  return (
    <div className="mx-auto max-w-7xl px-4 py-6">
      <h1 className="font-display text-3xl font-semibold text-graphite">Избранное</h1>
      <p className="mt-2 text-sm text-graphite-soft">Товары, которые вы отметили сердечком. Нажмите сердце на карточке, чтобы убрать.</p>
      {cards.length === 0 ? (
        <div className="card mt-6 p-8 text-center text-sm text-graphite-soft">
          Пока пусто. Отмечайте понравившиеся изделия сердечком в <a href="/catalog" className="link-action">каталоге</a> — они появятся здесь.
        </div>
      ) : (
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4 grid-cols-1">
          {cards.map((p) => <ProductCard key={p.slug} p={p} />)}
        </div>
      )}
    </div>
  );
}
