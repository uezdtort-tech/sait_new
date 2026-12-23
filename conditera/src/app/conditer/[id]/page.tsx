import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { query, queryOne } from '@/lib/db';
import { currentUser } from '@/lib/http';
import { buildSeoMetadata, truncateDescription, absoluteUrl, jsonLdScript } from '@/lib/seo';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { ProductCard, type ProductCardData } from '@/components/product-card';
import { BadgeCheck } from 'lucide-react';

export const dynamic = 'force-dynamic';

// Метаданные витрины кондитера (ТЗ §7): имя/мастерская, город, специализация — реальные факты.
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return buildSeoMetadata({ title: 'Кондитеры платформы', description: 'Витрины кондитеров и мастерских на платформе Conditera.', path: '/conditers' });
  const row = await queryOne<{ display_name: string; city: string | null; bio: string | null; offers: string }>(
    `select p.display_name, p.city, p.bio,
            (select count(*) from public.products pr where pr.conditer_id = p.id and pr.is_active and pr.moderation_state = 'approved') as offers
     from public.profiles p
     join public.user_roles ur on ur.user_id = p.id join public.roles r on r.id = ur.role_id
     where p.id = $1 and r.slug in ('conditer','studio')`,
    [id]
  ).catch(() => null);
  if (!row) return buildSeoMetadata({ title: 'Кондитеры платформы', description: 'Витрины кондитеров и мастерских на платформе Conditera.', path: '/conditers' });
  const cityPart = row.city ? ` в ${row.city}` : '';
  const offersPart = Number(row.offers) > 0 ? ` В каталоге — ${row.offers} предложение(й): торты и десерты на заказ.` : '';
  const description = truncateDescription(`${row.display_name}${cityPart} — витрина на платформе Conditera. ${row.bio ?? ''}${offersPart}`);
  return buildSeoMetadata({ title: `${row.display_name}${cityPart} — торты и десерты`, description, path: `/conditer/${id}` });
}

// Витрина кондитера (ТЗ 3.3), стиль референса: баннер, аватар-инициал, статистика
export default async function ConditerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await currentUser().catch(() => null);
  const conditer = await queryOne<{ id: string; display_name: string; city: string | null; bio: string | null; role_slug: string }>(
    `select p.id, p.display_name, p.city, p.bio, r.slug as role_slug from public.profiles p
     join public.user_roles ur on ur.user_id = p.id join public.roles r on r.id = ur.role_id
     where p.id = $1 and r.slug in ('conditer','studio')`,
    [id]
  );
  if (!conditer) notFound();

  const [products, stats] = await Promise.all([
    query<{
      product_id: string; slug: string; title: string; price_minor: string; photos: { url: string }[];
      min_lead_hours: number; weight_g: number | null;
      rating_avg: string | null; rating_count: string; favorite: boolean; conditer_id: string;
      badge: 'hit' | 'new' | null;
    }>(
      `select p.id as product_id, p.slug, p.title, p.price_minor, p.photos, p.min_lead_hours, p.weight_g, p.conditer_id,
              (avg(r.rating) filter (where r.moderation_state = 'approved'))::numeric(3,2) as rating_avg,
              count(distinct r.id) filter (where r.moderation_state = 'approved') as rating_count,
              exists (select 1 from public.favorites f where f.user_id = $2::uuid and f.product_id = p.id) as favorite,
              case
                when coalesce((avg(r.rating) filter (where r.moderation_state = 'approved')), 0) >= 4.8
                     and count(distinct r.id) filter (where r.moderation_state = 'approved') > 0 then 'hit'
                when p.created_at >= now() - interval '7 days' then 'new'
                else null end as badge
       from public.products p
       left join public.reviews r on r.product_id = p.id
       where p.conditer_id = $1 and p.is_active = true and p.moderation_state = 'approved'
       group by p.id
       order by p.created_at desc`,
      [id, user?.id ?? null]
    ),
    queryOne<{ avg: string | null; count: string; orders: string }>(
      `select (select avg(rating)::numeric(3,2) from public.reviews where conditer_id = $1 and moderation_state = 'approved') as avg,
              (select count(*) from public.reviews where conditer_id = $1 and moderation_state = 'approved') as count,
              (select count(*) from public.orders where conditer_id = $1 and status = 'completed') as orders`,
      [id]
    ),
  ]);

  const cards: ProductCardData[] = products.map((p) => ({
    productId: p.product_id,
    slug: p.slug,
    title: p.title,
    priceMinor: Number(p.price_minor),
    photo: p.photos[0]?.url ?? '/products/bento-malenkiy.svg',
    conditerName: conditer.display_name,
    conditerId: p.conditer_id,
    weightG: p.weight_g,
    minLeadHours: p.min_lead_hours,
    rating: p.rating_count ? { avg: Number(p.rating_avg ?? 0), count: Number(p.rating_count) } : null,
    badge: p.badge,
    favorite: p.favorite,
  }));

  const initial = conditer.display_name.trim().charAt(0).toUpperCase();

  // Structured data (ТЗ §9): Person для частного кондитера, Organization для мастерской (studio) —
  // по фактической роли. Только реальные данные: имя, город, описание из профиля.
  const conditerLd = {
    '@context': 'https://schema.org',
    '@type': conditer.role_slug === 'studio' ? 'Organization' : 'Person',
    name: conditer.display_name,
    url: absoluteUrl(`/conditer/${conditer.id}`),
    ...(conditer.city ? { address: { '@type': 'PostalAddress', addressLocality: conditer.city } } : {}),
    ...(conditer.bio ? { description: conditer.bio } : {}),
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-6">
      <Breadcrumbs items={[
        { label: 'Главная', href: '/' },
        { label: 'Кондитеры', href: '/conditers' },
        { label: conditer.display_name },
      ]} />
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLdScript(conditerLd)} />

      {/* Баннер исполнителя */}
      <div className="relative overflow-hidden rounded-3xl">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/images/confectioner.jpg" alt="Кондитер за работой" className="h-56 w-full object-cover sm:h-72" />
        <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-black/10 to-transparent" aria-hidden />
        <div className="absolute bottom-4 left-4 flex items-end gap-4 sm:bottom-6 sm:left-6">
          <span className="flex h-16 w-16 items-center justify-center rounded-full bg-card font-display text-2xl font-semibold text-berry shadow-md" aria-hidden>
            {initial}
          </span>
          <div>
            <h1 className="flex items-center gap-1.5 font-display text-2xl font-semibold text-white sm:text-3xl">
              {conditer.display_name}
              <BadgeCheck className="h-5 w-5 text-powder" aria-label="Роль кондитера подтверждена платформой" />
            </h1>
            <p className="text-sm text-white/90">
              {conditer.city ?? 'Регион не указан'}
              {stats && Number(stats.count) > 0 && <> · ★ {Number(stats.avg).toFixed(1)} ({stats.count} отзывов)</>}
              {stats && Number(stats.orders) > 0 && <> · {stats.orders} завершённых заказов</>}
            </p>
          </div>
        </div>
      </div>

      <h2 className="mt-8 font-display text-2xl font-semibold text-graphite">Каталог исполнителя</h2>
      {cards.length === 0 ? (
        <p className="mt-3 text-sm text-warmgray">Пока нет опубликованных изделий.</p>
      ) : (
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4 grid-cols-1">
          {cards.map((p) => <ProductCard key={p.slug} p={p} />)}
        </div>
      )}
      <p className="mt-6 text-sm text-warmgray">
        Хотите индивидуальный проект? <Link href="/catalog?custom=1" className="link-action">Создайте заявку</Link> — исполнитель ответит предложением с ценой и сроком.
      </p>
    </div>
  );
}
