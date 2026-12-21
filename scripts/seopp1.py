#!/usr/bin/env python3
# Этапы 3-4 SEO: generateMetadata, JSON-LD и хлебные крошки для динамических страниц.
# Каждый патч защищён assert по уникальному анкору.
import sys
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

# ================= product/[slug]/page.tsx =================
F = 'src/app/product/[slug]/page.tsx'

patch(F,
"""import { notFound } from 'next/navigation';
import Link from 'next/link';
import { query, queryOne } from '@/lib/db';
import { currentUser } from '@/lib/http';
import { AddToCart } from '@/components/add-to-cart';""",
"""import { notFound } from 'next/navigation';
import Link from 'next/link';
import type { Metadata } from 'next';
import { query, queryOne } from '@/lib/db';
import { currentUser } from '@/lib/http';
import { buildSeoMetadata, truncateDescription, absoluteUrl, jsonLdScript } from '@/lib/seo';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { AddToCart } from '@/components/add-to-cart';""")

patch(F,
"""type Product = {
  id: string; slug: string; title: string; description: string; price_minor: number; weight_g: number | null;
  photos: { url: string; alt?: string }[]; allergens: string[]; sugar_substitutes: string[]; composition_note: string | null;
  min_lead_hours: number; availability_note: string | null; conditer_id: string; conditer_name: string; conditer_city: string | null;
  category_title: string; kind: 'good' | 'service'; price_note: string | null;
  service_options: { name: string; price_minor: number; note?: string }[] | null; service_terms: string | null;
};""",
"""type Product = {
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
}""")

patch(F,
"""     `select p.id, p.slug, p.title, p.description, p.price_minor, p.weight_g, p.photos, p.allergens, p.sugar_substitutes, p.composition_note,
            p.min_lead_hours, p.availability_note, p.conditer_id, pr.display_name as conditer_name, pr.city as conditer_city,
            c.title as category_title, p.kind, p.price_note, p.service_options, p.service_terms""",
"""     `select p.id, p.slug, p.title, p.description, p.price_minor, p.weight_g, p.photos, p.allergens, p.sugar_substitutes, p.composition_note,
            p.min_lead_hours, p.availability_note, p.conditer_id, pr.display_name as conditer_name, pr.city as conditer_city,
            c.title as category_title, c.slug as category_slug, p.kind, p.price_note, p.service_options, p.service_terms""")

patch(F,
"""  return (
    <div className="mx-auto max-w-7xl px-4 py-6">
      <nav aria-label="Навигация по каталогу" className="text-sm text-warmgray">
        <Link href="/catalog" className="hover:text-berry">Каталог</Link> <span aria-hidden>›</span> {product.category_title}
      </nav>
""",
"""  // Structured data (ТЗ §9): изделие — Product+Offer, услуга — Service (тип не подменяется).
  // Рейтинг и отзывы — только реальные одобренные отзывы; availability не выдумываем.
  const ratingAvg = ratingRow && Number(ratingRow.count) > 0 ? Number(ratingRow.avg) : null;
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
    productLd.aggregateRating = { '@type': 'AggregateRating', ratingValue: ratingAvg.toFixed(1), reviewCount: Number(ratingRow.count), bestRating: '5', worstRating: '1' };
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
""")

# ================= conditer/[id]/page.tsx =================
F = 'src/app/conditer/[id]/page.tsx'

patch(F,
"""import Link from 'next/link';
import { notFound } from 'next/navigation';
import { query, queryOne } from '@/lib/db';
import { currentUser } from '@/lib/http';
import { ProductCard, type ProductCardData } from '@/components/product-card';
import { BadgeCheck } from 'lucide-react';

export const dynamic = 'force-dynamic';

// Витрина кондитера (ТЗ 3.3), стиль референса: баннер, аватар-инициал, статистика
export default async function ConditerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await currentUser().catch(() => null);
  const conditer = await queryOne<{ id: string; display_name: string; city: string | null }>(
    `select p.id, p.display_name, p.city from public.profiles p
     join public.user_roles ur on ur.user_id = p.id join public.roles r on r.id = ur.role_id
     where p.id = $1 and r.slug in ('conditer','studio')`,
    [id]
  );""",
"""import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { query, queryOne } from '@/lib/db';
import { currentUser } from '@/lib/http';
import { buildSeoMetadata, truncateDescription, jsonLdScript } from '@/lib/seo';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { ProductCard, type ProductCardData } from '@/components/product-card';
import { BadgeCheck } from 'lucide-react';

export const dynamic = 'force-dynamic';

// Метаданные витрины кондитера (ТЗ §7): имя/мастерская, город, специализация, реальные факты.
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return buildSeoMetadata({ title: 'Кондитер', description: 'Витрина кондитера на платформе Conditera.', path: '/conditers' });
  const row = await queryOne<{ display_name: string; city: string | null; bio: string | null; offers: string }>(
    `select p.display_name, p.city, p.bio,
            (select count(*) from public.products pr where pr.conditer_id = p.id and pr.is_active and pr.moderation_state = 'approved') as offers
     from public.profiles p
     join public.user_roles ur on ur.user_id = p.id join public.roles r on r.id = ur.role_id
     where p.id = $1 and r.slug in ('conditer','studio')`,
    [id]
  ).catch(() => null);
  if (!row) return buildSeoMetadata({ title: 'Кондитер', description: 'Витрина кондитера на платформе Conditera.', path: '/conditers' });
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
  );""")

print('PART 1 OK:', PATCHED)
