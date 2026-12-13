import Link from 'next/link';
import { query } from '@/lib/db';
import { ProductCard } from '@/components/product-card';
import { SearchInput } from '@/components/search-input';
import { catalogSearch, type CatalogRow } from '@/lib/catalog-search';

export const dynamic = 'force-dynamic';

export const metadata = { title: 'Каталог' };

type ProductRow = {
  slug: string; title: string; price_minor: number; photos: { url: string; alt?: string }[];
  conditer_name: string; min_lead_hours: number; rating_avg: string | null; rating_count: string;
};

type Category = { id: string; slug: string; title: string; parent_id: string | null };

export default async function CatalogPage({ searchParams }: { searchParams: Promise<{ q?: string; cat?: string; filling?: string; max?: string; sort?: string }> }) {
  const sp = await searchParams;
  const q = sp.q?.trim() || '';
  const catSlug = sp.cat || '';
  const fillingId = sp.filling || '';
  const maxPrice = sp.max ? Math.round(Number(sp.max) * 100) : null;
  const sort = sp.sort || 'relevant';

  const cats = await query<{ id: string; slug: string; title: string; parent_id: string | null }>(
    `select id, slug, title, parent_id from public.categories where is_active = true order by parent_id nulls first, sort_order`
  );
  const fillings = await query<{ id: string; name: string; allergens: string[] }>(
    `select id, name, allergens from public.fillings order by name`
  );

  const products = await catalogSearch({ q, catSlug, fillingId, maxPriceMinor: maxPrice, sort }) as CatalogRow[];
  const activeCat = cats.find((c) => c.slug === catSlug);
  const topCats = cats.filter((c) => c.parent_id === null);
  const subCats = catSlug ? cats.filter((c) => c.parent_id && cats.find((p) => p.slug === catSlug && p.id === c.parent_id)) : [];

  // Объяснение соответствия (ТЗ 3.4: результат объясняет, почему подходит)
  const hint = q
    ? `Запрос интерпретирован как поиск по названиям, описаниям, начинкам и категориям: «${q}». Фильтры ниже позволяют уточнить результат вручную.`
    : null;

  return (
    <div className="mx-auto max-w-6xl px-4 py-6">
      <h1 className="text-2xl font-bold text-graphite-800">{activeCat ? activeCat.title : 'Каталог'}</h1>
      <div className="mt-4"><SearchInput initialQuery={q} /></div>
      {hint && <p className="mt-3 rounded-xl border border-cream-300 bg-cream-100 p-3 text-sm text-graphite-600">{hint}</p>}

      <div className="mt-6 grid gap-6 lg:grid-cols-[240px_1fr]">
        <aside aria-label="Фильтры">
          <div className="rounded-xl border border-cream-300 bg-cream-100 p-4">
            <h2 className="text-sm font-semibold text-graphite-800">Категории</h2>
            <ul className="mt-2 space-y-1 text-sm scroll-list">
              <li><Link href="/catalog" className={!catSlug ? 'font-semibold text-berry-600' : 'text-graphite-600 hover:text-berry-600'}>Все категории</Link></li>
              {topCats.map((c) => (
                <li key={c.slug}>
                  <Link href={`/catalog?cat=${c.slug}`} className={catSlug === c.slug ? 'font-semibold text-berry-600' : 'text-graphite-600 hover:text-berry-600'}>{c.title}</Link>
                </li>
              ))}
            </ul>
            {subCats.length > 0 && (
              <>
                <h3 className="mt-4 text-sm font-semibold text-graphite-800">Подкатегории</h3>
                <ul className="mt-2 space-y-1 text-sm scroll-list">
                  {subCats.map((c) => (
                    <li key={c.slug}>
                      <Link href={`/catalog?cat=${c.slug}`} className="text-graphite-600 hover:text-berry-600">{c.title}</Link>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>

          <form className="mt-4 rounded-xl border border-cream-300 bg-cream-100 p-4" action="/catalog" method="get">
            {catSlug && <input type="hidden" name="cat" value={catSlug} />}
            {q && <input type="hidden" name="q" value={q} />}
            <h2 className="text-sm font-semibold text-graphite-800">Начинки</h2>
            <select name="filling" defaultValue={fillingId} className="mt-2 w-full rounded-lg border border-cream-300 bg-white p-2 text-sm" aria-label="Начинка">
              <option value="">Любая</option>
              {fillings.map((f) => (
                <option key={f.id} value={f.id}>{f.name}</option>
              ))}
            </select>
            <h2 className="mt-4 text-sm font-semibold text-graphite-800">Цена до (₽)</h2>
            <input name="max" type="number" min="0" step="100" defaultValue={sp.max || ''} className="mt-2 w-full rounded-lg border border-cream-300 bg-white p-2 text-sm" aria-label="Максимальная цена" />
            <h2 className="mt-4 text-sm font-semibold text-graphite-800">Сортировка</h2>
            <select name="sort" defaultValue={sort} className="mt-2 w-full rounded-lg border border-cream-300 bg-white p-2 text-sm" aria-label="Сортировка">
              <option value="relevant">Релевантность</option>
              <option value="price_asc">Цена ↑</option>
              <option value="price_desc">Цена ↓</option>
              <option value="rating">Рейтинг</option>
              <option value="lead">Скорость изготовления</option>
            </select>
            <button type="submit" className="mt-4 w-full rounded-lg bg-berry-600 px-4 py-2 text-sm font-medium text-white hover:bg-berry-700 touch-target">
              Применить
            </button>
          </form>
        </aside>

        <section aria-label="Результаты поиска">
          {products.length === 0 ? (
            <div className="rounded-xl border border-cream-300 bg-cream-100 p-8 text-center">
              <p className="font-semibold text-graphite-800">Ничего не найдено</p>
              <p className="mt-2 text-sm text-graphite-600">
                Попробуйте убрать часть фильтров, поискать другую категорию или
                <Link href="/catalog?custom=1" className="text-berry-600 hover:underline"> создать индивидуальный проект</Link> — кондитеры пришлют предложения.
              </p>
            </div>
          ) : (
            <>
              <p className="mb-4 text-sm text-graphite-400">Найдено: {products.length}</p>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {products.map((p) => (
                  <ProductCard
                    key={p.slug}
                    slug={p.slug}
                    title={p.title}
                    priceMinor={Number(p.price_minor)}
                    photo={p.photos[0]?.url ?? '/products/bento-malenkiy.svg'}
                    conditerName={p.conditer_name}
                    minLeadHours={p.min_lead_hours}
                    rating={p.rating_count ? { avg: Number(p.rating_avg ?? 0), count: Number(p.rating_count) } : null}
                  />
                ))}
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
