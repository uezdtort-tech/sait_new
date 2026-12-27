import Link from 'next/link';
import type { Metadata } from 'next';
import { query, queryOne } from '@/lib/db';
import { currentUser } from '@/lib/http';
import { ProductCard, type ProductCardData } from '@/components/product-card';
import { SearchInput } from '@/components/search-input';
import { catalogSearch, categoryCounts, conditerOptions, type CatalogRow } from '@/lib/catalog-search';
import { CatalogFiltersButton } from '@/components/catalog-filters-button';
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
}

// Допустимые значения «Особенности» — реальные аллергены из данных (честные фильтры)
const FEATURES = [
  { key: 'орехи', label: 'Без орехов' },
  { key: 'глютен', label: 'Без глютена' },
  { key: 'молоко', label: 'Без молока' },
  { key: 'яйца', label: 'Без яиц' },
];

type SearchParams = { q?: string; cat?: string; filling?: string; min?: string; max?: string; conditer?: string; rating?: string; feature?: string | string[]; sort?: string; city?: string; type?: string };

export default async function CatalogPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const user = await currentUser().catch(() => null);
  const q = sp.q?.trim() || '';
  const catSlug = sp.cat || '';
  const fillingId = sp.filling || '';
  const minPrice = sp.min ? Math.round(Number(sp.min) * 100) : null;
  const maxPrice = sp.max ? Math.round(Number(sp.max) * 100) : null;
  const conditerId = sp.conditer || '';
  const minRating = sp.rating ? Number(sp.rating) : null;
  const features = Array.isArray(sp.feature) ? sp.feature : sp.feature ? [sp.feature] : [];
  const sort = sp.sort || 'relevant';
  const city = sp.city?.trim() || '';
  const typeFilter: '' | 'good' | 'service' = sp.type === 'good' || sp.type === 'service' ? sp.type : '';

  const [cats, fillings, counts, conditers, products] = await Promise.all([
    query<{ id: string; slug: string; title: string; parent_id: string | null }>(
      `select id, slug, title, parent_id from public.categories where is_active = true order by parent_id nulls first, sort_order`
    ),
    query<{ id: string; name: string }>(`select id, name from public.fillings order by name`),
    categoryCounts(),
    conditerOptions(city),
    catalogSearch({ q, catSlug, fillingId, minPriceMinor: minPrice, maxPriceMinor: maxPrice, conditerId, minRating, excludeAllergens: features, sort, city, type: typeFilter }, user?.id ?? null),
  ]);

  const activeCat = cats.find((c) => c.slug === catSlug);
  const subCats = catSlug ? cats.filter((c) => c.parent_id && cats.find((p) => p.slug === catSlug && p.id === c.parent_id)) : [];

  const cards: ProductCardData[] = (products as CatalogRow[]).map((p) => ({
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
    favorite: p.favorite,
    kind: p.kind,
  }));

  const hint = q
    ? `Запрос интерпретирован как поиск по названиям, описаниям, начинкам и категориям: «${q}». Фильтры слева позволяют уточнить результат вручную.`
    : null;

  return (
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
          <h1 className="font-display text-3xl font-semibold text-graphite">{activeCat ? activeCat.title : 'Каталог'}</h1>
          <p className="mt-1 text-sm text-warmgray">{products.length} изделий</p>
        </div>
        <div className="flex w-full max-w-md items-center gap-2">
          <CatalogFiltersButton params={{ q, cat: catSlug ?? undefined, min: sp.min, max: sp.max, sort, type: sp.type }} categories={cats.map((c) => ({ slug: c.slug, title: c.title }))} />
          <SearchInput initialQuery={q} />
        </div>
      </div>
      {hint && <p className="mt-3 rounded-xl border border-line bg-card p-3 text-sm text-graphite-soft">{hint}</p>}

      <div className="mt-6 grid gap-6 lg:grid-cols-[260px_1fr] grid-cols-1">
        {/* Сайдбар фильтров по референсу */}
        <aside aria-label="Фильтры каталога" className="hidden lg:block">
          <form action="/catalog" method="get" className="space-y-5">
            {q && <input type="hidden" name="q" value={q} />}

            <div className="card p-4">
              <p className="flex items-center gap-2 text-sm font-bold text-graphite"><SlidersHorizontal className="h-4 w-4 text-berry" aria-hidden /> Категории</p>
              <ul className="mt-2 space-y-1.5 text-sm scroll-list pr-1">
                <li>
                  <label className="flex items-center justify-between gap-2">
                    <input type="radio" name="cat" value="" defaultChecked={!catSlug} className="accent-berry" />
                    <span className="flex-1 text-graphite-soft">Все</span>
                  </label>
                </li>
                {counts.map((c) => (
                  <li key={c.slug}>
                    <label className="flex items-center justify-between gap-2">
                      <input type="radio" name="cat" value={c.slug} defaultChecked={catSlug === c.slug} className="accent-berry" />
                      <span className="flex-1 text-graphite-soft">{c.title}</span>
                      <span className="text-xs text-warmgray">{c.count}</span>
                    </label>
                  </li>
                ))}
              </ul>
              {subCats.length > 0 && (
                <ul className="mt-2 space-y-1.5 border-t border-line pt-2 text-sm">
                  {subCats.map((c) => (
                    <li key={c.slug}>
                      <label className="flex items-center gap-2">
                        <input type="radio" name="cat" value={c.slug} defaultChecked={catSlug === c.slug} className="accent-berry" />
                        <span className="text-graphite-soft">{c.title}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="card p-4">
              <p className="text-sm font-bold text-graphite">Тип предложения</p>
              <div className="mt-2 space-y-1.5 text-sm">
                {[['', 'Все'], ['service', 'Услуги кондитеров'], ['good', 'Изделия (товары)']].map(([v, label]) => (
                  <label key={v || 'all'} className="flex items-center gap-2">
                    <input type="radio" name="type" value={v} defaultChecked={typeFilter === v} className="accent-berry" />
                    <span className="text-graphite-soft">{label}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="card p-4">
              <p className="text-sm font-bold text-graphite">Цена, ₽</p>
              <div className="mt-2 flex items-center gap-2">
                <input name="min" type="number" min="0" step="100" defaultValue={sp.min || ''} placeholder="от" aria-label="Цена от" className="input-base !py-2 text-sm" />
                <span className="text-warmgray">—</span>
                <input name="max" type="number" min="0" step="100" defaultValue={sp.max || ''} placeholder="до" aria-label="Цена до" className="input-base !py-2 text-sm" />
              </div>
            </div>

            <div className="card p-4">
              <p className="text-sm font-bold text-graphite">Кондитер</p>
              <select name="conditer" defaultValue={conditerId} aria-label="Исполнитель" className="input-base mt-2 text-sm">
                <option value="">Любой</option>
                {conditers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>

            <div className="card p-4">
              <p className="text-sm font-bold text-graphite">Рейтинг</p>
              <div className="mt-2 space-y-1.5 text-sm">
                {['', '4.5', '4', '3'].map((v) => (
                  <label key={v || 'any'} className="flex items-center gap-2">
                    <input type="radio" name="rating" value={v} defaultChecked={(sp.rating ?? '') === v} className="accent-berry" />
                    <span className="text-graphite-soft">{v ? `${v} и выше` : 'Любой'}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="card p-4">
              <p className="text-sm font-bold text-graphite">Начинка</p>
              <select name="filling" defaultValue={fillingId} aria-label="Начинка" className="input-base mt-2 text-sm">
                <option value="">Любая</option>
                {fillings.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
            </div>

            <div className="card p-4">
              <p className="text-sm font-bold text-graphite">Особенности</p>
              <div className="mt-2 space-y-1.5 text-sm">
                {FEATURES.map((f) => (
                  <label key={f.key} className="flex items-center gap-2">
                    <input type="checkbox" name="feature" value={f.key} defaultChecked={features.includes(f.key)} className="accent-berry" />
                    <span className="text-graphite-soft">{f.label}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="card p-4">
              <p className="text-sm font-bold text-graphite">Сортировка</p>
              <select name="sort" defaultValue={sort} aria-label="Сортировка" className="input-base mt-2 text-sm">
                <option value="relevant">По новизне</option>
                <option value="price_asc">Цена ↑</option>
                <option value="price_desc">Цена ↓</option>
                <option value="rating">Рейтинг</option>
                <option value="lead">Скорость изготовления</option>
              </select>
            </div>

            <button type="submit" className="btn-primary w-full">Применить</button>
            <Link href="/catalog" className="btn-secondary w-full">Сбросить</Link>
          </form>
        </aside>

        {/* Сетка товаров */}
        <section aria-label="Результаты поиска">
          {cards.length === 0 ? (
            <div className="card p-8 text-center">
              <p className="font-semibold text-graphite">Ничего не найдено</p>
              <p className="mt-2 text-sm text-graphite-soft">
                Попробуйте убрать часть фильтров, поискать другую категорию или
                <Link href="/constructor" className="link-action"> создать индивидуальный проект в конструкторе</Link> — кондитеры пришлют предложения.
              </p>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 grid-cols-1">
              {cards.map((p) => <ProductCard key={p.slug} p={p} />)}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
