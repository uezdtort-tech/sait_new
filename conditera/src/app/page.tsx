import Link from 'next/link';
import { query } from '@/lib/db';
import { money } from '@/lib/http';
import { ProductCard } from '@/components/product-card';
import { SearchInput } from '@/components/search-input';
import { Sparkles, ShieldCheck, Wallet, Handshake } from 'lucide-react';

export const dynamic = 'force-dynamic';

type Category = { id: string; slug: string; title: string; parent_id: string | null };
type Product = { slug: string; title: string; price_minor: number; photos: { url: string; alt?: string }[]; conditer_name: string; min_lead_hours: number };
type Review = { text: string; rating: number; author: string; product_title: string };

export default async function HomePage() {
  const [cats, products, reviews] = await Promise.all([
    query<Category>(
      `select slug, title, parent_id from public.categories where is_active = true order by parent_id nulls first, sort_order`
    ),
    query<Product>(
      `select p.slug, p.title, p.price_minor, p.photos, p.min_lead_hours, p.conditer_id, pr.display_name as conditer_name
       from public.products p join public.profiles pr on pr.id = p.conditer_id
       where p.is_active = true and p.moderation_state = 'approved'
       order by p.created_at desc limit 8`
    ),
    query<Review>(
      `select r.text, r.rating, pr.display_name as author, pd.title as product_title
       from public.reviews r
       join public.profiles pr on pr.id = r.author_id
       left join public.products pd on pd.id = r.product_id
       where r.moderation_state = 'approved' order by r.created_at desc limit 3`
    ),
  ]);

  const topCategories = cats.filter((c) => c.parent_id === null);
  const subBySlug = new Map<string, Category[]>();
  for (const c of cats) {
    if (c.parent_id) {
      const parent = cats.find((p) => p.id === c.parent_id);
      if (parent) {
        const arr = subBySlug.get(parent.slug) ?? [];
        arr.push(c);
        subBySlug.set(parent.slug, arr);
      }
    }
  }

  return (
    <div className="mx-auto max-w-6xl px-4">
      {/* Hero: большая фотография, слоган, поиск, CTA (ТЗ 10.2) */}
      <section className="mt-6 overflow-hidden rounded-2xl bg-gradient-to-br from-cream-200 via-cream-100 to-berry-100">
        <div className="grid gap-6 p-8 lg:grid-cols-[1.2fr_1fr] lg:p-12">
          <div className="flex flex-col justify-center gap-4">
            <h1 className="text-3xl font-bold tracking-tight text-graphite-800 sm:text-4xl lg:text-5xl">
              Всё сладкое для вашего праздника
            </h1>
            <p className="max-w-xl text-graphite-600">
              Маркетплейс авторских десертов: домашние кондитеры и студии вашего города. Заказ от идеи до доставки — с согласованным проектом,
              подтверждённой оплатой напрямую исполнителю и реальными фотографиями изделия.
            </p>
            <SearchInput />
            <div className="flex flex-wrap gap-3">
              <Link href="/catalog" className="rounded-xl bg-berry-600 px-6 py-3 font-medium text-white hover:bg-berry-700 touch-target">
                Подобрать торт
              </Link>
              <Link href="/catalog?custom=1" className="rounded-xl border border-berry-600 px-6 py-3 font-medium text-berry-700 hover:bg-berry-50 touch-target">
                Создать свой
              </Link>
            </div>
          </div>
          <div className="relative hidden lg:block">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/products/tor-medovik-uezdnyy.svg"
              alt="Торт «Медовик уездный» — витрина кондитера"
              className="h-72 w-full rounded-2xl object-cover shadow-lg"
            />
          </div>
        </div>
      </section>

      {/* Категории */}
      <section className="mt-10" aria-labelledby="cats-title">
        <h2 id="cats-title" className="text-xl font-semibold text-graphite-800">Категории</h2>
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
          {topCategories.map((c) => (
            <Link
              key={c.slug}
              href={`/catalog?cat=${c.slug}`}
              className="group rounded-xl border border-cream-300 bg-cream-100 p-4 transition hover:border-berry-300 hover:bg-berry-50"
            >
              <p className="text-sm font-semibold text-graphite-800 group-hover:text-berry-600">{c.title}</p>
              <p className="mt-1 text-xs text-graphite-400">{subBySlug.get(c.slug)?.length ?? 0} подкатегорий</p>
            </Link>
          ))}
        </div>
      </section>

      {/* Популярные изделия */}
      <section className="mt-10" aria-labelledby="pop-title">
        <div className="flex items-center justify-between">
          <h2 id="pop-title" className="text-xl font-semibold text-graphite-800">Свежие изделия</h2>
          <Link href="/catalog" className="text-sm text-berry-600 hover:underline">Весь каталог →</Link>
        </div>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {products.map((p) => (
            <ProductCard
              key={p.slug}
              slug={p.slug}
              title={p.title}
              priceMinor={p.price_minor}
              photo={p.photos[0]?.url ?? '/products/bento-malenkiy.svg'}
              conditerName={p.conditer_name}
              minLeadHours={p.min_lead_hours}
            />
          ))}
        </div>
      </section>

      {/* Как работает платформа */}
      <section className="mt-12 rounded-2xl border border-cream-300 bg-cream-100 p-6" aria-labelledby="how-title">
        <h2 id="how-title" className="text-xl font-semibold text-graphite-800">Как проходит заказ</h2>
        <div className="mt-4 grid gap-6 sm:grid-cols-2 lg:grid-cols-4 text-sm">
          <div>
            <Handshake className="mb-2 h-6 w-6 text-berry-600" aria-hidden />
            <p className="font-semibold text-graphite-800">1. Выбираете или создаёте проект</p>
            <p className="mt-1 text-graphite-600">Готовое изделие или индивидуальный проект с референсами и точной надписью.</p>
          </div>
          <div>
            <Wallet className="mb-2 h-6 w-6 text-berry-600" aria-hidden />
            <p className="font-semibold text-graphite-800">2. Прямой расчёт с кондитером</p>
            <p className="mt-1 text-graphite-600">СБП или карта — деньги идут напрямую исполнителю. Вы заявляете о переводе, кондитер подтверждает получение.</p>
          </div>
          <div>
            <ShieldCheck className="mb-2 h-6 w-6 text-berry-600" aria-hidden />
            <p className="font-semibold text-graphite-800">3. Производство и фото результата</p>
            <p className="mt-1 text-graphite-600">Каждая стадия производства видна, фотография фактического изделия прилагается.</p>
          </div>
          <div>
            <Sparkles className="mb-2 h-6 w-6 text-berry-600" aria-hidden />
            <p className="font-semibold text-graphite-800">4. Передача и отзыв</p>
            <p className="mt-1 text-graphite-600">Доставка или самовывоз, подтверждение передачи, отзыв по подтверждённому заказу.</p>
          </div>
        </div>
      </section>

      {/* Отзывы */}
      {reviews.length > 0 && (
        <section className="mt-12" aria-labelledby="reviews-title">
          <h2 id="reviews-title" className="text-xl font-semibold text-graphite-800">Отзывы подтверждённых покупателей</h2>
          <div className="mt-4 grid gap-4 md:grid-cols-3">
            {reviews.map((r, i) => (
              <blockquote key={i} className="rounded-xl border border-cream-300 bg-cream-100 p-4">
                <p className="text-sm text-graphite-700">«{r.text}»</p>
                <footer className="mt-3 text-xs text-graphite-400">
                  {r.author} — {r.product_title ?? 'заказ'} · {'★'.repeat(r.rating)}
                </footer>
              </blockquote>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
