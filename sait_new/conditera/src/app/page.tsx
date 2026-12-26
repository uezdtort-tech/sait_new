import Link from 'next/link';
import { currentUser } from '@/lib/http';
import { buildSeoMetadata } from '@/lib/seo';
import { ProductCard } from '@/components/product-card';
import { HeroWish } from '@/components/hero-wish';
import { ConditerShowcase } from '@/components/conditer-showcase';
import {
  homeCategories, homeConditerShowcases, homeFreshWorks, homeServices, homeReviews, homeStats, homeFavoriteConditerIds,
  type HomeService, type HomeReview,
} from '@/lib/home-data';
import { money } from '@/lib/money';
import {
  Wand2, Search, ArrowRight, MapPin, Star, Gift, Percent, Newspaper, Headset, Cake,
} from 'lucide-react';

export const dynamic = 'force-dynamic';

export const metadata = buildSeoMetadata({ title: 'Conditera — торты, которые создают настроение', description: 'Пространство мастеров: опишите желание своими словами — подберём готовые изделия, услуги кондитеров или организуем индивидуальный заказ. Прямой расчёт с исполнителем.', path: '/' });

// Секция 5 (§3 ТЗ): путь покупателя — от слов к готовому заказу
const WISH_STEPS = [
  { icon: Wand2, title: 'Опишите', text: 'Своими словами: повод, дата, бюджет, референс-фото' },
  { icon: Search, title: 'Получите варианты', text: 'Готовые изделия, услуги кондитеров или индивидуальные предложения' },
  { icon: Wand2, title: 'Подтвердите заказ', text: 'Выбираете лучший вариант — оплата напрямую исполнителю' },
];

export default async function HomePage() {
  const user = await currentUser().catch(() => null);
  const userId = user?.id ?? null;
  const [showcases, fresh, categories, services, reviews, stats, favIds] = await Promise.all([
    homeConditerShowcases(5),
    homeFreshWorks(userId, 8),
    homeCategories(8),
    homeServices(4),
    homeReviews(3),
    homeStats(),
    homeFavoriteConditerIds(userId),
  ]);

  return (
    <div className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6">
      {/* ---------- Секция 1 (§3.1): вступительная композиция «Найдите своего кондитера» ---------- */}
      <section aria-label="Найдите своего кондитера" className="overflow-hidden rounded-3xl border border-line bg-card">
        <div className="grid grid-cols-1 gap-6 p-6 sm:p-10 lg:grid-cols-[1.05fr_0.95fr] lg:items-center">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-berry">Conditera — пространство мастеров</p>
            <h1 className="mt-3 font-serif text-3xl leading-[1.1] sm:text-4xl xl:text-5xl">
              Найдите своего кондитера
            </h1>
            <p className="mt-4 max-w-lg text-base leading-relaxed text-graphite-soft sm:text-lg">
              Опишите, что вы хотите, — мы поможем организовать заказ. Авторские торты,
              десерты и праздничные решения от частных мастеров и мастерских.
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <Link
                href="/catalog"
                className="inline-flex items-center gap-2 rounded-full bg-berry px-6 py-3 text-sm font-semibold text-white transition hover:bg-berry-deep focus-visible:outline-berry"
              >
                Смотреть каталог <ArrowRight className="size-4" aria-hidden />
              </Link>
              <Link
                href="/conditers"
                className="inline-flex items-center gap-2 rounded-full border border-line px-6 py-3 text-sm font-semibold text-graphite transition hover:border-berry hover:text-berry focus-visible:outline-berry"
              >
                Все мастера
              </Link>
              <Link
                href="/wish"
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-berry hover:text-berry-deep focus-visible:outline-berry"
              >
                <Wand2 className="size-4" aria-hidden /> Описать желание
              </Link>
            </div>
            <p className="mt-5 text-sm text-graphite-soft">
              {stats.conditers} {plural(stats.conditers, 'мастер', 'мастера', 'мастеров')} · {stats.goods} {plural(stats.goods, 'изделие', 'изделия', 'изделий')} · {stats.cities} {plural(stats.cities, 'город', 'города', 'городов')}
            </p>
          </div>
          {/* Editorial-коллаж: мастер и его изделия разных категорий (референс Desserto) */}
          <div className="grid min-w-0 grid-cols-2 grid-rows-2 gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/images/p-vyezd-konditer.jpg" alt="Кондитер за работой в мастерской" className="col-span-1 row-span-2 h-full min-h-56 w-full rounded-2xl object-cover" />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/images/hero-cake.jpg" alt="Авторский торт ручной работы" className="h-full min-h-28 w-full rounded-2xl object-cover" />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/images/hero-macarons.jpg" alt="Авторские макарони" className="h-full min-h-28 w-full rounded-2xl object-cover" />
          </div>
        </div>
        {/* Мини-панель желания: сохранённый рабочий путь в /wish и его API */}
        <div className="border-t border-line bg-milk/60 px-6 py-6 sm:px-10">
          <HeroWish />
        </div>
      </section>

      {/* ---------- Секция 2 (§3.2): мастера и их коллекции ---------- */}
      {showcases.length > 0 && (
        <section aria-labelledby="masters-heading" className="mt-14">
          <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-berry">Знакомьтесь</p>
              <h2 id="masters-heading" className="mt-2 font-serif text-2xl sm:text-3xl">Мастера и их коллекции</h2>
              <p className="mt-2 max-w-2xl text-sm leading-relaxed text-graphite-soft">
                Каждый мастер — со своим характером и ассортиментом: реальные опубликованные
                изделия по категориям. Нажмите на категорию, чтобы увидеть её в каталоге этого мастера.
              </p>
            </div>
            <Link href="/conditers" className="inline-flex items-center gap-1 text-sm font-semibold text-berry hover:text-berry-deep">
              Все кондитеры <ArrowRight className="size-4" aria-hidden />
            </Link>
          </div>
          <div className="flex flex-col gap-6">
            {/* Чередование композиций: крупная и компактные (§2 ТЗ: не одинаковые карточки) */}
            {showcases.map((c, i) => (
              <ConditerShowcase key={c.id} c={c} variant={i === 0 ? 'featured' : 'compact'} favorite={favIds.includes(c.id)} />
            ))}
          </div>
        </section>
      )}

      {/* ---------- Секция 3 (§3.3): свежие работы ---------- */}
      {fresh.length > 0 && (
        <section aria-labelledby="fresh-heading" className="mt-14">
          <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-berry">Только что опубликовано</p>
              <h2 id="fresh-heading" className="mt-2 font-serif text-2xl sm:text-3xl">Свежие работы мастеров</h2>
            </div>
            <Link href="/catalog?sort=new" className="inline-flex items-center gap-1 text-sm font-semibold text-berry hover:text-berry-deep">
              Все новинки <ArrowRight className="size-4" aria-hidden />
            </Link>
          </div>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-4">
            {fresh.map((p) => (
              <ProductCard
                key={p.productId}
                p={{
                  productId: p.productId,
                  slug: p.slug,
                  title: p.title,
                  priceMinor: p.priceMinor,
                  photo: p.photo,
                  conditerName: p.conditerName,
                  conditerId: p.conditerId,
                  favorite: p.favorite,
                  badge: p.isNew ? 'new' : null,
                }}
              />
            ))}
          </div>
        </section>
      )}

      {/* ---------- Секция 4 (§3.4): категории изделий ---------- */}
      <section aria-labelledby="cats-heading" className="mt-14">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-berry">Направления каталога</p>
            <h2 id="cats-heading" className="mt-2 font-serif text-2xl sm:text-3xl">Категории изделий</h2>
          </div>
          <Link href="/catalog" className="inline-flex items-center gap-1 text-sm font-semibold text-berry hover:text-berry-deep">
            Весь каталог <ArrowRight className="size-4" aria-hidden />
          </Link>
        </div>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          {categories.map((cat) => (
            <Link
              key={cat.slug}
              href={`/catalog?cat=${cat.slug}`}
              className="group/cat relative block overflow-hidden rounded-2xl border border-line focus-visible:outline-berry"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={cat.image} alt={`${cat.title} — ${cat.products} изд.`} loading="lazy" className="aspect-[4/3] w-full object-cover transition duration-300 group-hover/cat:scale-[1.04]" />
              <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-3 pb-3 pt-8 text-white">
                <span className="block font-serif text-base leading-tight sm:text-lg">{cat.title}</span>
                <span className="block text-xs opacity-85">{cat.products} изд.</span>
              </span>
            </Link>
          ))}
        </div>
      </section>

      {/* ---------- Секция 5 (§3.5): описать желание ---------- */}
      <section aria-labelledby="wish-heading" className="mt-14">
        <div className="overflow-hidden rounded-3xl border border-line bg-berry-tint">
          <div className="grid grid-cols-1 gap-6 p-6 sm:p-10 lg:grid-cols-[0.9fr_1.1fr] lg:items-center">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-berry">Как это работает</p>
              <h2 id="wish-heading" className="mt-2 font-serif text-2xl leading-tight sm:text-3xl">
                Не знаете, что выбрать? Опишите желание
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-graphite-soft sm:text-base">
                Покупателю не нужно разбираться в устройстве маркетплейса. Своими словами:
                повод, дата, гости, бюджет — система подберёт реальные предложения мастеров
                или организует индивидуальный заказ.
              </p>
              <Link
                href="/wish"
                className="mt-5 inline-flex items-center gap-2 rounded-full bg-berry px-6 py-3 text-sm font-semibold text-white transition hover:bg-berry-deep focus-visible:outline-berry"
              >
                <Wand2 className="size-4" aria-hidden /> Описать желание
              </Link>
            </div>
            <ol className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {WISH_STEPS.map((s, i) => (
                <li key={s.title} className="rounded-2xl border border-line bg-card p-4">
                  <div className="flex items-center gap-2 text-berry">
                    <s.icon className="size-4.5" aria-hidden />
                    <span className="text-xs font-bold uppercase tracking-wider">{i + 1}. {s.title}</span>
                  </div>
                  <p className="mt-2 text-sm leading-relaxed text-graphite-soft">{s.text}</p>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </section>

      {/* ---------- Секция 6 (§3.6): дополнительные возможности ---------- */}
      {services.length > 0 && (
        <section aria-labelledby="services-heading" className="mt-14">
          <div className="mb-6">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-berry">Больше, чем изделия</p>
            <h2 id="services-heading" className="mt-2 font-serif text-2xl sm:text-3xl">Услуги кондитеров</h2>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {services.map((s) => <ServiceTile key={s.id} s={s} />)}
          </div>
        </section>
      )}

      {reviews.length > 0 && (
        <section aria-labelledby="reviews-heading" className="mt-14">
          <div className="mb-6">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-berry">Покупатели о мастерах</p>
            <h2 id="reviews-heading" className="mt-2 font-serif text-2xl sm:text-3xl">Отзывы</h2>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {reviews.map((r) => <ReviewCard key={r.id} r={r} />)}
          </div>
        </section>
      )}

      {/* Платформа: реальные возможности с существующими маршрутами */}
      <section aria-labelledby="more-heading" className="mt-14">
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <MoreTile href="/gift-certificates" icon={Gift} title="Подарочные сертификаты" text="Электронные сертификаты разных номиналов" />
          <MoreTile href="/promotions" icon={Percent} title="Акции" text="Действующие предложения мастеров" />
          <MoreTile href="/blog" icon={Newspaper} title="Блог" text="Истории мастеров и полезные материалы" />
          <MoreTile href="/support" icon={Headset} title="Поддержка" text="Помощь на каждом шаге заказа" />
        </div>
      </section>
    </div>
  );
}

function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

function ServiceTile({ s }: { s: HomeService }) {
  return (
    <Link href={`/product/${s.slug}`} className="group/sv flex min-w-0 flex-col overflow-hidden rounded-2xl border border-line bg-card transition hover:shadow-md focus-visible:outline-berry">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={s.photo} alt={`${s.title} — услуга мастера ${s.conditer_name}`} loading="lazy" className="aspect-[16/10] w-full object-cover transition duration-300 group-hover/sv:scale-[1.03]" />
      <div className="flex min-w-0 flex-1 flex-col gap-1 p-4">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-berry">Услуга</span>
        <span className="font-semibold leading-snug">{s.title}</span>
        <span className="inline-flex items-center gap-1 text-sm text-graphite-soft">
          <MapPin className="size-3.5" aria-hidden /> {s.conditer_name}{s.city ? `, ${s.city}` : ''}
        </span>
        <span className="mt-auto pt-1 text-sm font-semibold text-graphite">{money(s.price_minor)}{s.price_note ? ` · ${s.price_note}` : ''}</span>
      </div>
    </Link>
  );
}

function ReviewCard({ r }: { r: HomeReview }) {
  return (
    <figure className="flex min-w-0 flex-col gap-3 rounded-2xl border border-line bg-card p-5">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1 font-semibold text-graphite">
          <Star className="size-4 fill-berry text-berry" aria-hidden /> {r.rating}
        </span>
        <figcaption className="text-sm text-graphite-soft">{r.author}</figcaption>
      </div>
      <blockquote className="text-sm leading-relaxed text-graphite-soft">{r.text}</blockquote>
      {r.product_slug && (
        <Link href={`/product/${r.product_slug}`} className="mt-auto inline-flex items-center gap-1.5 text-xs font-semibold text-berry hover:text-berry-deep">
          <Cake className="size-3.5" aria-hidden /> {r.product_title ?? 'Изделие'}
        </Link>
      )}
    </figure>
  );
}

function MoreTile({ href, icon: Icon, title, text }: { href: string; icon: typeof Gift; title: string; text: string }) {
  return (
    <Link href={href} className="group/mr flex min-w-0 flex-col gap-1.5 rounded-2xl border border-line bg-card p-5 transition hover:border-berry focus-visible:outline-berry">
      <Icon className="size-5 text-berry" aria-hidden />
      <span className="font-semibold leading-snug">{title}</span>
      <span className="text-sm leading-relaxed text-graphite-soft">{text}</span>
    </Link>
  );
}
