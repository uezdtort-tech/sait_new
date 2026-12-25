import { notFound } from 'next/navigation';
import Link from 'next/link';
import type { Metadata } from 'next';
import { query, queryOne } from '@/lib/db';
import { currentUser } from '@/lib/http';
import { buildSeoMetadata, truncateDescription, absoluteUrl, jsonLdScript } from '@/lib/seo';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { AddToCart } from '@/components/add-to-cart';
import { ServiceRequest } from '@/components/service-request';
import { FavoriteButton } from '@/components/favorite-button';
import { ProductTabs } from '@/components/product-tabs';
import { ProductGallery } from '@/components/product-gallery';
import { Clock, Store, Truck, ShieldCheck } from 'lucide-react';

export const dynamic = 'force-dynamic';

type Product = {
  id: string; slug: string; title: string; description: string; price_minor: number; weight_g: number | null;
  photos: { url: string; alt?: string }[]; allergens: string[]; sugar_substitutes: string[]; composition_note: string | null;
  min_lead_hours: number; availability_note: string | null; conditer_id: string; conditer_name: string; conditer_city: string | null;
  category_title: string; category_slug: string; kind: 'good' | 'service'; price_note: string | null;
  service_options: { name: string; price_minor: number; note?: string }[] | null; service_terms: string | null;
};

// Индивидуальные метаданные карточки (ТЗ §7): только реальные название/цена/город/исполнитель.
// Отдельный лёгкий запрос — generateMetadata и страница выполняются параллельно.
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug: raw } = await params;
  const slug = decodeURIComponent(raw);
  const row = await queryOne<{ title: string; description: string; price_minor: number; photos: { url: string; alt?: string }[]; kind: 'good' | 'service'; city: string | null; conditer_name: string }>(
    `select p.title, p.description, p.price_minor, p.photos, p.kind, pr.city, pr.display_name as conditer_name
     from public.products p join public.profiles pr on pr.id = p.conditer_id
     where p.slug = $1 and p.is_active = true and p.moderation_state = 'approved'`,
    [slug]
  ).catch(() => null);
  if (!row) return buildSeoMetadata({ title: 'Предложение кондитера', description: 'Карточка предложения на платформе Conditera — авторские десерты и услуги кондитеров.', path: `/product/${encodeURIComponent(slug)}` });
  const photo = row.photos?.[0]?.url ?? null;
  const cityPart = row.city ? ` в ${row.city}` : '';
  const title = row.kind === 'service'
    ? `${row.title} — услуга кондитера${cityPart}`
    : `${row.title}${cityPart ? ` — заказать${cityPart.replace(' в ', ' ')}` : ''}`;
  const priceRub = Math.round(row.price_minor / 100);
  const description = truncateDescription(
    `${row.title} от кондитера ${row.conditer_name}${row.city ? ` (${row.city})` : ''}: ${row.description} Цена от ${priceRub} ₽ — оформление на платформе, расчёт напрямую с исполнителем.`
  );
  return buildSeoMetadata({ title, description, path: `/product/${encodeURIComponent(slug)}`, image: photo });
}
type Review = { text: string; rating: number; taste_rating: number | null; author: string; created_at: string };

export default async function ProductPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug: rawSlug } = await params;
  const slug = decodeURIComponent(rawSlug); // кириллические slug приходят percent-encoded
  const user = await currentUser().catch(() => null);
  const product = await queryOne<Product>(
    `select p.id, p.slug, p.title, p.description, p.price_minor, p.weight_g, p.photos, p.allergens, p.sugar_substitutes, p.composition_note,
            p.min_lead_hours, p.availability_note, p.conditer_id, pr.display_name as conditer_name, pr.city as conditer_city,
            c.title as category_title, c.slug as category_slug, p.kind, p.price_note, p.service_options, p.service_terms
     from public.products p
     join public.profiles pr on pr.id = p.conditer_id
     join public.categories c on c.id = p.category_id
     where p.slug = $1 and p.is_active = true and p.moderation_state = 'approved'`,
    [slug]
  );
  if (!product) notFound();
  const isService = product.kind === 'service';
  const serviceOptions = (product.service_options ?? []) as { name: string; price_minor: number; note?: string }[];

  const [reviews, favoriteRow] = await Promise.all([
    query<Review>(
      `select r.text, r.rating, r.taste_rating, pr.display_name as author, r.created_at
       from public.reviews r join public.profiles pr on pr.id = r.author_id
       where r.product_id = $1 and r.moderation_state = 'approved'
       order by r.created_at desc limit 10`,
      [product.id]
    ),
    user
      ? queryOne(`select 1 as ok from public.favorites where user_id = $1 and product_id = $2`, [user.id, product.id])
      : Promise.resolve(null),
  ]);
  const ratingRow = await queryOne<{ avg: string | null; count: string }>(
    `select avg(rating)::numeric(3,2) as avg, count(*) as count from public.reviews where product_id = $1 and moderation_state = 'approved'`,
    [product.id]
  );

  // Сопутствующие предложения — из контекста заказа: упаковка и декор (категория «Декор и упаковка»),
  // только реальные активные карточки каталога, не рекламный набор.
  const related = await query<{ id: string; slug: string; title: string; price_minor: number; photo: string | null }>(
    `select p2.id, p2.slug, p2.title, p2.price_minor,
            (p2.photos->0->>'url') as photo
     from public.products p2
     join public.categories c2 on c2.id = p2.category_id
     where p2.is_active = true and p2.moderation_state = 'approved' and p2.id <> $1
       and (c2.slug in ('toppers','candles','boxes') or c2.parent_id = (select id from public.categories where slug = 'decor-supplies'))
     order by case c2.slug when 'boxes' then 1 when 'candles' then 2 when 'toppers' then 3 else 4 end, p2.created_at asc
     limit 3`,
    [product.id]
  );

  const photos = product.photos.length > 0 ? product.photos : [{ url: '/products/bento-malenkiy.svg', alt: product.title }];
  const weightLabel = product.weight_g
    ? product.weight_g >= 1000
      ? `${(product.weight_g / 1000).toFixed(1).replace('.', ',')} кг`
      : `${product.weight_g} г`
    : null;

  // Structured data (ТЗ §9): изделие — Product+Offer, услуга — Service (тип не подменяется).
  // Рейтинг и отзывы — только реальные одобренные отзывы; availability не выдумываем.
  const ratingCount = ratingRow ? Number(ratingRow.count) : 0;
  const ratingAvg = ratingCount > 0 ? Number(ratingRow?.avg) : null;
  const productLd: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': isService ? 'Service' : 'Product',
    name: product.title,
    description: truncateDescription(product.description, 300),
    image: photos.filter((p) => p.url).map((p) => absoluteUrl(p.url)).slice(0, 4),
    category: product.category_title,
    provider: {
      '@type': 'Person',
      name: product.conditer_name,
      ...(product.conditer_city ? { address: { '@type': 'PostalAddress', addressLocality: product.conditer_city } } : {}),
    },
    offers: isService
      ? { '@type': 'Offer', price: (product.price_minor / 100).toFixed(0), priceCurrency: 'RUB' }
      : { '@type': 'Offer', price: (product.price_minor / 100).toFixed(2), priceCurrency: 'RUB', url: absoluteUrl(`/product/${encodeURIComponent(product.slug)}`), itemCondition: 'https://schema.org/NewCondition' },
  };
  if (ratingAvg != null) {
    productLd.aggregateRating = { '@type': 'AggregateRating', ratingValue: ratingAvg.toFixed(1), reviewCount: ratingCount, bestRating: '5', worstRating: '1' };
    productLd.review = reviews.slice(0, 3).map((r) => ({
      '@type': 'Review',
      author: { '@type': 'Person', name: r.author },
      reviewBody: r.text,
      reviewRating: { '@type': 'Rating', ratingValue: r.rating, bestRating: '5', worstRating: '1' },
      datePublished: new Date(r.created_at).toISOString().slice(0, 10),
    }));
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-6">
      <Breadcrumbs items={[
        { label: 'Главная', href: '/' },
        { label: 'Каталог', href: '/catalog' },
        { label: product.category_title, href: `/catalog?cat=${encodeURIComponent(product.category_slug)}` },
        { label: product.title },
      ]} />
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLdScript(productLd)} />

      <div className="mt-4 grid gap-8 lg:grid-cols-[1.1fr_1fr] grid-cols-1">
        {/* Галерея: главное фото = первое загруженное, миниатюры ниже, клик меняет главное */}
        <div>
          <ProductGallery photos={photos} title={product.title} />
        </div>

        {/* Правая колонка */}
        <div className="flex flex-col gap-4">
          <h1 className="font-display text-3xl font-semibold text-graphite">
            {isService && <span className="mr-2 inline-block rounded-full bg-berry-tint px-3 py-1 align-middle text-sm font-medium text-berry">Услуга</span>}
            {product.title}
          </h1>
          <p className="text-sm text-warmgray">
            Кондитер: <Link href={`/conditer/${product.conditer_id}`} className="font-semibold text-berry hover:underline">{product.conditer_name}</Link>
            {product.conditer_city && <> · {product.conditer_city}</>}
            {ratingRow && Number(ratingRow.count) > 0 && (
              <> · <span className="text-berry" aria-hidden>★</span> <strong>{Number(ratingRow.avg).toFixed(1)}</strong> ({ratingRow.count} подтверждённых)</>
            )}
          </p>
          <div>
            <p className="font-display text-4xl font-bold text-graphite">
              {isService ? 'от ' : ''}{new Intl.NumberFormat('ru-RU').format(Math.round(product.price_minor / 100))}
              <span className="ml-1 text-xl text-warmgray">₽</span>
            </p>
            {isService && product.price_note && <p className="mt-1 text-sm text-graphite-soft">{product.price_note}</p>}
          </div>

          {/* Мета-чипы: аллергены и сахарозаменители — если кондитер указал их при заполнении */}
          <div className="flex flex-wrap gap-2">
            {weightLabel && <span className="chip">{weightLabel}</span>}
            <span className="chip">от {product.min_lead_hours} ч</span>
            {product.allergens.length > 0 && <span className="chip">аллергены: {product.allergens.join(', ')}</span>}
            {product.sugar_substitutes.length > 0 && <span className="chip">сахарозаменители: {product.sugar_substitutes.join(', ')}</span>}
          </div>

          {/* Услуга: заявка с согласованием. Изделие: корзина. */}
          <div className="flex items-center gap-3">
            {isService ? (
              <div className="flex-1">
                <ServiceRequest
                  authorized={Boolean(user)}
                  service={{
                    productId: product.id, slug: product.slug, title: product.title, baseMinor: Number(product.price_minor),
                    priceNote: product.price_note, options: serviceOptions.map((o) => ({ ...o, price_minor: Number(o.price_minor) })), serviceTerms: product.service_terms,
                    minLeadHours: product.min_lead_hours, availabilityNote: product.availability_note,
                  }}
                />
              </div>
            ) : (
              <div className="flex-1"><AddToCart product={{ productId: product.id, slug: product.slug, title: product.title, priceMinor: product.price_minor, conditerId: product.conditer_id, conditerName: product.conditer_name }} /></div>
            )}
            <FavoriteButton productId={product.id} initial={Boolean(favoriteRow)} size="page" />
          </div>

          {/* Условия услуги: что входит, ограничения, доступность */}
          {isService && (serviceOptions.length > 0 || product.service_terms) && (
            <div className="rounded-2xl border border-line bg-card p-4 text-sm">
              {serviceOptions.length > 0 && (
                <div>
                  <p className="font-semibold text-graphite">Дополнительные опции</p>
                  <ul className="mt-2 space-y-1">
                    {serviceOptions.map((o, i) => (
                      <li key={i} className="flex items-baseline justify-between gap-2">
                        <span className="text-graphite-soft">{o.name}{o.note ? <span className="text-warmgray"> — {o.note}</span> : null}</span>
                        <span className="font-semibold text-berry">+{new Intl.NumberFormat('ru-RU').format(Math.round(o.price_minor / 100))} ₽</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {product.service_terms && (
                <p className={serviceOptions.length > 0 ? 'mt-3 border-t border-line pt-3 text-graphite-soft' : 'text-graphite-soft'}>
                  <strong className="text-graphite">Условия:</strong> {product.service_terms}
                </p>
              )}
            </div>
          )}

          <ul className="grid gap-3 rounded-2xl border border-line bg-card p-4 text-sm sm:grid-cols-3 grid-cols-1">
            <li className="flex items-start gap-2 text-graphite-soft">
              <Clock className="mt-0.5 h-5 w-5 shrink-0 text-berry" aria-hidden />
              <span>На заказ<br />от {product.min_lead_hours} ч</span>
            </li>
            <li className="flex items-start gap-2 text-graphite-soft">
              <Truck className="mt-0.5 h-5 w-5 shrink-0 text-berry" aria-hidden />
              <span>Доставка<br />по договорённости</span>
            </li>
            <li className="flex items-start gap-2 text-graphite-soft">
              <Store className="mt-0.5 h-5 w-5 shrink-0 text-berry" aria-hidden />
              <span>Самовывоз<br />бесплатно</span>
            </li>
          </ul>

          <p className="flex items-start gap-2 rounded-xl bg-berry-tint p-3 text-sm text-graphite-soft">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-berry" aria-hidden />
            Оплата напрямую кондитеру (СБП/карта). Кондитер подтверждает получение денег — только после этого заказ идёт в производство.
          </p>
        </div>
      </div>

      {/* Табы: Описание / Состав / Отзывы */}
      <section className="mt-10 card p-6" aria-label="Описание товара">
        <ProductTabs
          tabs={[
            { id: 'desc', label: 'Описание', content: <p>{product.description}{product.availability_note ? ` ${product.availability_note}` : ''}</p> },
            {
              id: 'comp',
              label: 'Состав',
              content: (
                <div className="space-y-2">
                  <p>{product.composition_note ?? 'Полный состав указывает кондитер при согласовании заказа.'}</p>
                  {product.allergens.length > 0 && <p><strong className="text-graphite">Аллергены:</strong> {product.allergens.join(', ')}</p>}
                  {product.sugar_substitutes.length > 0 && <p><strong className="text-graphite">Сахарозаменители:</strong> {product.sugar_substitutes.join(', ')}</p>}
                </div>
              ),
            },
            {
              id: 'reviews',
              label: `Отзывы${ratingRow && Number(ratingRow.count) > 0 ? ` (${ratingRow.count})` : ''}`,
              content: reviews.length === 0 ? (
                <p>Пока нет отзывов по подтверждённым заказам.</p>
              ) : (
                <ul className="space-y-3">
                  {reviews.map((r, i) => (
                    <li key={i} className="rounded-xl bg-milk-deep p-4">
                      <p className="text-graphite">«{r.text}»</p>
                      <p className="mt-2 text-xs text-warmgray">
                        {r.author} · <span className="text-berry" aria-hidden>★</span> {r.rating}/5
                        {r.taste_rating ? ` · вкус ${r.taste_rating}/5` : ''} · {new Date(r.created_at).toLocaleDateString('ru-RU')}
                      </p>
                    </li>
                  ))}
                </ul>
              ),
            },
          ]}
        />
      </section>

      {related.length > 0 && (
        <section className="mt-10" aria-label="Сопутствующие товары">
          <h2 className="font-display text-xl font-semibold text-graphite">С этим заказом</h2>
          <p className="mt-1 text-sm text-warmgray">Упаковка и декор из каталога — добавляются отдельными позициями корзины.</p>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
            {related.map((r) => (
              <Link key={r.id} href={`/product/${encodeURIComponent(r.slug)}`} className="card group flex gap-3 p-3 transition hover:border-berry/40">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={r.photo ?? '/products/bento-malenkiy.svg'} alt={r.title} className="h-20 w-20 shrink-0 rounded-lg object-cover" />
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-graphite group-hover:text-berry">{r.title}</p>
                  <p className="mt-1 text-sm font-semibold text-berry">{(r.price_minor / 100).toLocaleString('ru-RU')} ₽</p>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
