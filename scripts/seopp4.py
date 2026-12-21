#!/usr/bin/env python3
# catalog/page.tsx: generateMetadata с canonical-стратегией фильтров (ТЗ §8) + крошки.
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

F = 'src/app/catalog/page.tsx'

patch(F,
"""import Link from 'next/link';
import { query } from '@/lib/db';
import { currentUser } from '@/lib/http';
import { ProductCard, type ProductCardData } from '@/components/product-card';
import { SearchInput } from '@/components/search-input';
import { catalogSearch, categoryCounts, conditerOptions, type CatalogRow } from '@/lib/catalog-search';
import { SlidersHorizontal } from 'lucide-react';

export const dynamic = 'force-dynamic';

export const metadata = { title: 'Каталог' };""",
"""import Link from 'next/link';
import type { Metadata } from 'next';
import { query, queryOne } from '@/lib/db';
import { currentUser } from '@/lib/http';
import { ProductCard, type ProductCardData } from '@/components/product-card';
import { SearchInput } from '@/components/search-input';
import { catalogSearch, categoryCounts, conditerOptions, type CatalogRow } from '@/lib/catalog-search';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { buildSeoMetadata } from '@/lib/seo';
import { SlidersHorizontal } from 'lucide-react';

export const dynamic = 'force-dynamic';

// Canonical-стратегия фильтров каталога (ТЗ §8):
//  • базовый /catalog — индексируется;
//  • активная категория /catalog?cat=<slug> — самостоятельная индексируемая страница
//    с самоканоническим URL (реальное содержимое: подборка товаров категории);
//  • поисковый запрос, цены, кондитер, рейтинг, особенности, сортировка и их комбинации —
//    noindex,follow с canonical на ближайшую чистую страницу: бесконечное множество
//    комбинаций не должно попадать в индекс;
//  • массовый noindex каталога не применяется — витрина остаётся индексируемой.
type CatalogParams = { q?: string; cat?: string; filling?: string; min?: string; max?: string; conditer?: string; rating?: string; feature?: string | string[]; sort?: string; city?: string; type?: string };

export async function generateMetadata({ searchParams }: { searchParams: Promise<CatalogParams> }): Promise<Metadata> {
  const sp = await searchParams;
  const noiseKeys: (keyof CatalogParams)[] = ['q', 'min', 'max', 'conditer', 'rating', 'feature', 'sort', 'filling', 'city'];
  const hasNoise = noiseKeys.some((k) => sp[k] != null && sp[k] !== '');
  const typeIsNoise = sp.type != null && sp.type !== 'good' && sp.type !== 'service';
  const catSlug = typeof sp.cat === 'string' && /^[a-z0-9-]+$/i.test(sp.cat) ? sp.cat : '';

  if (catSlug) {
    const cat = await queryOne<{ title: string; description: string | null }>(
      `select title, description from public.categories where slug = $1 and is_active = true`,
      [catSlug]
    ).catch(() => null);
    if (cat) {
      return buildSeoMetadata({
        title: `${cat.title} — каталог`,
        description: `${cat.title} на платформе Conditera: авторские предложения кондитеров с ценами и сроками${cat.description ? `. ${cat.description}` : ''}.`,
        path: `/catalog?cat=${encodeURIComponent(catSlug)}`,
        robots: hasNoise || typeIsNoise ? 'noindex' : 'index',
      });
    }
  }
  if (hasNoise || typeIsNoise) {
    return buildSeoMetadata({
      title: 'Каталог',
      description: 'Каталог авторских десертов и услуг кондитеров Conditera — результаты подборки.',
      path: '/catalog',
      robots: 'noindex',
    });
  }
  return buildSeoMetadata({
    title: 'Каталог',
    description: 'Каталог авторских тортов, капкейков, макарони и услуг кондитеров. Реальные предложения с ценами, составом и сроками — оформление на платформе, расчёт напрямую с исполнителем.',
    path: '/catalog',
  });
}""")

patch(F,
"""  return (
    <div className="mx-auto max-w-7xl px-4 py-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-semibold text-graphite">{activeCat ? activeCat.title : 'Каталог'}</h1>""",
"""  return (
    <div className="mx-auto max-w-7xl px-4 py-6">
      <Breadcrumbs items={activeCat ? [
        { label: 'Главная', href: '/' },
        { label: 'Каталог', href: '/catalog' },
        { label: activeCat.title },
      ] : [
        { label: 'Главная', href: '/' },
        { label: 'Каталог' },
      ]} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-semibold text-graphite">{activeCat ? activeCat.title : 'Каталог'}</h1>""")

print('OK:', PATCHED)
