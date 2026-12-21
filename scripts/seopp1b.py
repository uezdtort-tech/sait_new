#!/usr/bin/env python3
# Этапы 3-4 SEO, продолжение: product select/крошки/JSON-LD, conditer JSON-LD, recipes, catalog.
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

F = 'src/app/product/[slug]/page.tsx'

patch(F,
"            c.title as category_title, p.kind, p.price_note, p.service_options, p.service_terms",
"            c.title as category_title, c.slug as category_slug, p.kind, p.price_note, p.service_options, p.service_terms")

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

print('PRODUCT OK:', PATCHED)
