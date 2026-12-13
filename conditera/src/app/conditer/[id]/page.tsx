import Link from 'next/link';
import { notFound } from 'next/navigation';
import { query, queryOne } from '@/lib/db';
import { ProductCard } from '@/components/product-card';
import { Cake } from 'lucide-react';

export const dynamic = 'force-dynamic';

// Витрина кондитера (ТЗ 3.3)
export default async function ConditerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const conditer = await queryOne<{ id: string; display_name: string; city: string | null; bio: string | null }>(
    `select p.id, p.display_name, p.city, null::text as bio from public.profiles p
     join public.user_roles ur on ur.user_id = p.id join public.roles r on r.id = ur.role_id
     where p.id = $1 and r.slug in ('conditer','studio')`,
    [id]
  );
  if (!conditer) notFound();

  const products = await query<{ slug: string; title: string; price_minor: number; photos: { url: string }[]; min_lead_hours: number }>(
    `select slug, title, price_minor, photos, min_lead_hours from public.products
     where conditer_id = $1 and is_active = true and moderation_state = 'approved'
     order by created_at desc`,
    [id]
  );
  const stats = await queryOne<{ avg: string | null; count: string }>(
    `select avg(rating)::numeric(3,2) as avg, count(*) as count from public.reviews where conditer_id = $1 and moderation_state = 'approved'`,
    [id]
  );

  return (
    <div className="mx-auto max-w-6xl px-4 py-6">
      <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-cream-300 bg-cream-100 p-6">
        <Cake className="h-10 w-10 text-berry-600" aria-hidden />
        <div>
          <h1 className="text-2xl font-bold text-graphite-800">{conditer.display_name}</h1>
          <p className="text-sm text-graphite-600">
            {conditer.city ?? 'Регион не указан'}
            {stats && Number(stats.count) > 0 && <> · ★ {Number(stats.avg).toFixed(1)} ({stats.count} отзывов подтверждённых заказов)</>}
          </p>
        </div>
      </div>
      <h2 className="mt-8 text-xl font-semibold text-graphite-800">Каталог исполнителя</h2>
      {products.length === 0 ? (
        <p className="mt-3 text-sm text-graphite-400">Пока нет опубликованных изделий.</p>
      ) : (
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {products.map((p) => (
            <ProductCard key={p.slug} slug={p.slug} title={p.title} priceMinor={p.price_minor} photo={p.photos[0]?.url ?? '/products/bento-malenkiy.svg'} conditerName={conditer.display_name} minLeadHours={p.min_lead_hours} />
          ))}
        </div>
      )}
      <p className="mt-6 text-sm text-graphite-400">
        Хотите индивидуальный проект? <Link href="/catalog?custom=1" className="text-berry-600 hover:underline">Создайте заявку</Link> — исполнитель ответит предложением с ценой и сроком.
      </p>
    </div>
  );
}
