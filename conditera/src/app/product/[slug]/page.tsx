import { notFound } from 'next/navigation';
import Link from 'next/link';
import { query, queryOne } from '@/lib/db';
import { money } from '@/lib/http';
import { AddToCart } from '@/components/add-to-cart';
import { ShieldCheck, Truck } from 'lucide-react';

export const dynamic = 'force-dynamic';

type Product = {
  id: string; slug: string; title: string; description: string; price_minor: number; weight_g: number | null;
  photos: { url: string; alt?: string }[]; allergens: string[]; composition_note: string | null;
  min_lead_hours: number; availability_note: string | null; conditer_id: string; conditer_name: string; conditer_city: string | null;
  category_title: string;
};
type Review = { text: string; rating: number; taste_rating: number | null; author: string; created_at: string };

export default async function ProductPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const product = await queryOne<Product>(
    `select p.id, p.slug, p.title, p.description, p.price_minor, p.weight_g, p.photos, p.allergens, p.composition_note,
            p.min_lead_hours, p.availability_note, p.conditer_id, pr.display_name as conditer_name, pr.city as conditer_city,
            c.title as category_title
     from public.products p
     join public.profiles pr on pr.id = p.conditer_id
     join public.categories c on c.id = p.category_id
     where p.slug = $1 and p.is_active = true and p.moderation_state = 'approved'`,
    [slug]
  );
  if (!product) notFound();

  const reviews = await query<Review>(
    `select r.text, r.rating, r.taste_rating, pr.display_name as author, r.created_at
     from public.reviews r join public.profiles pr on pr.id = r.author_id
     where r.product_id = $1 and r.moderation_state = 'approved'
     order by r.created_at desc limit 10`,
    [product.id]
  );
  const ratingRow = await queryOne<{ avg: string | null; count: string }>(
    `select avg(rating)::numeric(3,2) as avg, count(*) as count from public.reviews where product_id = $1 and moderation_state = 'approved'`,
    [product.id]
  );

  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <nav aria-label="Навигация по каталогу" className="text-sm text-graphite-400">
        <Link href="/catalog" className="hover:text-berry-600">Каталог</Link> / {product.category_title}
      </nav>
      <div className="mt-4 grid gap-8 md:grid-cols-2">
        <div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={product.photos[0]?.url ?? '/products/bento-malenkiy.svg'} alt={product.title} className="aspect-square w-full rounded-2xl object-cover" />
          <p className="mt-2 text-xs text-graphite-400">Изображение — иллюстрация dev-каталога; фактическая фотография изделия прикладывается к заказу.</p>
        </div>
        <div className="flex flex-col gap-4">
          <h1 className="text-2xl font-bold text-graphite-800">{product.title}</h1>
          <p className="text-2xl font-bold text-berry-600">{money(product.price_minor)}</p>
          <p className="text-sm text-graphite-600">
            Исполнитель: <Link href={`/conditer/${product.conditer_id}`} className="font-medium text-berry-600 hover:underline">{product.conditer_name}</Link>
            {product.conditer_city && <> · {product.conditer_city}</>}
          </p>
          <p className="text-graphite-700">{product.description}</p>
          {product.composition_note && (
            <p className="text-sm text-graphite-600"><strong>Состав:</strong> {product.composition_note}</p>
          )}
          {product.allergens.length > 0 && (
            <p className="rounded-lg bg-berry-50 p-3 text-sm text-graphite-700">
              <strong>Аллергены:</strong> {product.allergens.join(', ')}
            </p>
          )}
          <ul className="space-y-1 text-sm text-graphite-600">
            <li className="flex items-center gap-2"><Truck className="h-4 w-4 text-berry-600" aria-hidden /> Срок изготовления: от {product.min_lead_hours} ч</li>
            {product.weight_g ? <li>Вес: {product.weight_g} г</li> : null}
            {product.availability_note && <li>Доступность: {product.availability_note}</li>}
          </ul>
          <AddToCart
            product={{ productId: product.id, slug: product.slug, title: product.title, priceMinor: product.price_minor, conditerId: product.conditer_id, conditerName: product.conditer_name }}
          />
          <p className="flex items-start gap-2 rounded-xl border border-cream-300 bg-cream-100 p-3 text-sm text-graphite-600">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-berry-600" aria-hidden />
            Оплата проходит напрямую кондитеру (СБП/карта). После вашего заявления о переводе кондитер проверяет поступление и подтверждает — только тогда заказ идёт в производство.
          </p>
        </div>
      </div>

      <section className="mt-10" aria-labelledby="rev-title">
        <h2 id="rev-title" className="text-xl font-semibold text-graphite-800">
          Отзывы {ratingRow?.count ? `(средний ${Number(ratingRow.avg).toFixed(1)} ★ из ${ratingRow.count})` : ''}
        </h2>
        {reviews.length === 0 ? (
          <p className="mt-3 text-sm text-graphite-400">Пока нет отзывов по подтверждённым заказам.</p>
        ) : (
          <div className="mt-4 space-y-3">
            {reviews.map((r, i) => (
              <blockquote key={i} className="rounded-xl border border-cream-300 bg-cream-100 p-4">
                <p className="text-sm text-graphite-700">«{r.text}»</p>
                <footer className="mt-2 text-xs text-graphite-400">
                  {r.author} · {'★'.repeat(r.rating)} · вкус {r.taste_rating ?? '—'}/5
                </footer>
              </blockquote>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
