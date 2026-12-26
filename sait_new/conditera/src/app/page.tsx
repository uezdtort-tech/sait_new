import Link from 'next/link';
import { currentUser } from '@/lib/http';
import { buildSeoMetadata } from '@/lib/seo';
import { ProductCard, type ProductCardData } from '@/components/product-card';
import { HeroWish } from '@/components/hero-wish';
import { ConditerShowcase } from '@/components/conditer-showcase';
import { FreshShowcase } from '@/components/fresh-showcase';
import { Reveal } from '@/components/reveal';
import {
  homeCategories, homeConditerShowcases, homeFreshWorks, homePopular, homeServices, homeReviews, homeStats, homeFavoriteConditerIds,
  type HomeService, type HomeReview,
} from '@/lib/home-data';
import { money } from '@/lib/money';
import {
  Wand2, Search, ArrowRight, MapPin, Star, Gift, Percent, Newspaper, Headset, Cake,
  CalendarDays, Users, Heart, Bot, ChefHat, Handshake, Sparkles, type LucideIcon,
} from 'lucide-react';

export const dynamic = 'force-dynamic';

export const metadata = buildSeoMetadata({ title: 'Conditera — торты, которые создают настроение', description: 'Пространство мастеров: опишите желание своими словами — подберём готовые изделия, услуги кондитеров или организуем индивидуальный заказ. Прямой расчёт с исполнителем.', path: '/' });

// Секция 8: путь покупки — от слов к готовому заказу
const WISH_STEPS = [
  { icon: Wand2, title: 'Опишите', text: 'Своими словами: повод, дата, бюджет, референс-фото' },
  { icon: Users, title: 'Получите варианты', text: 'Готовые изделия, услуги кондитеров или индивидуальные предложения' },
  { icon: Sparkles, title: 'Выберите лучшее', text: 'Сравните работы и цены мастеров в одном месте' },
  { icon: Heart, title: 'Получите заказ', text: 'Прямой расчёт с кондитером — без посредников и наценок' },
];

// Секция 10: экосистема — только реально работающие возможности
const ECOSYSTEM: { icon: LucideIcon; title: string; text: string; href: string }[] = [
  { icon: Cake, title: 'Готовые изделия', text: 'Каталог тортов, десертов и наборов от частных кондитеров и мастерских', href: '/catalog' },
  { icon: CalendarDays, title: 'Услуги кондитеров', text: 'Выездной кондитер, мастер-классы, сладкие столы — заявка и согласование цены', href: '/catalog?type=service' },
  { icon: Wand2, title: 'Индивидуальные заказы', text: 'Конструктор торта и панель желания: заявку видят кондитеры, вы выбираете предложение', href: '/wish' },
  { icon: Bot, title: 'AI-ассистент', text: 'Подбор вариантов, ответы по правилам платформы, подготовка обращений', href: '/assistant' },
  { icon: Heart, title: 'Бонусы и лояльность', text: 'Приветственные баллы и начисления за заказы — учёт в кабинете покупателя', href: '/loyalty' },
  { icon: Users, title: 'Пространство профессионалов', text: 'Мастерская кондитера: витрина, заказы, заявки, учёт заработка', href: '/workshop' },
];

// Зернистая фактура тёмных панелей (та же, что у футера)
const GRAIN =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.8' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E\")";

export default async function HomePage() {
  const user = await currentUser().catch(() => null);
  const userId = user?.id ?? null;
  const [showcases, fresh, categories, popular, services, reviews, stats, favIds] = await Promise.all([
    homeConditerShowcases(5),
    homeFreshWorks(userId, 9),
    homeCategories(8),
    homePopular(userId, 8),
    homeServices(4),
    homeReviews(3),
    homeStats(),
    homeFavoriteConditerIds(userId),
  ]);

  return (
    <>
      <div className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6">
        {/* ---------- 1. Вступительная композиция «Найдите своего кондитера» ---------- */}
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
            <div className="grid min-w-0 grid-cols-2 grid-rows-2 gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/images/p-vyezd-konditer.jpg" alt="Кондитер за работой в мастерской" className="col-span-1 row-span-2 h-full min-h-56 w-full rounded-2xl object-cover" />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/images/hero-cake.jpg" alt="Авторский торт ручной работы" className="h-full min-h-28 w-full rounded-2xl object-cover" />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/images/hero-macarons.jpg" alt="Авторские макарони" className="h-full min-h-28 w-full rounded-2xl object-cover" />
            </div>
          </div>
          <div className="border-t border-line bg-milk/60 px-6 py-6 sm:px-10">
            <HeroWish />
          </div>
        </section>

        {/* ---------- 2. Мастера и их коллекции ---------- */}
        {showcases.length > 0 && (
          <section aria-labelledby="masters-heading" className="mt-14">
            <Reveal>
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
            </Reveal>
            <div className="flex flex-col gap-6">
              {showcases.map((c, i) => (
                <Reveal key={c.id} delay={Math.min(i * 60, 180)}>
                  <ConditerShowcase c={c} variant={i === 0 ? 'featured' : 'compact'} favorite={favIds.includes(c.id)} />
                </Reveal>
              ))}
            </div>
          </section>
        )}

        {/* ---------- 3. Свежие работы: многослойная витрина ---------- */}
        {fresh.length > 0 && (
          <Reveal>
            <FreshShowcase works={fresh} />
          </Reveal>
        )}

        {/* ---------- 4. Категории изделий ---------- */}
        <section aria-labelledby="cats-heading" className="mt-14">
          <Reveal>
            <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-berry">Направления каталога</p>
                <h2 id="cats-heading" className="mt-2 font-serif text-2xl sm:text-3xl">Категории изделий</h2>
              </div>
              <Link href="/catalog" className="inline-flex items-center gap-1 text-sm font-semibold text-berry hover:text-berry-deep">
                Весь каталог <ArrowRight className="size-4" aria-hidden />
              </Link>
            </div>
          </Reveal>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {categories.map((cat) => (
              <Link
                key={cat.slug}
                href={`/catalog?cat=${cat.slug}`}
                className="group/cat relative block overflow-hidden rounded-2xl border border-line focus-visible:outline-berry"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={cat.image} alt={`${cat.title} — ${cat.products} изд.`} loading="lazy" className="aspect-[4/3] w-full object-cover transition duration-300 group-hover/cat:scale-[1.04] motion-reduce:transition-none" />
                <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-3 pb-3 pt-8 text-white">
                  <span className="block font-serif text-base leading-tight sm:text-lg">{cat.title}</span>
                  <span className="block text-xs opacity-85">{cat.products} изд.</span>
                </span>
              </Link>
            ))}
          </div>
        </section>

        {/* ---------- 5. Популярные изделия (полные карточки: избранное, корзина) ---------- */}
        {popular.length > 0 && (
          <section aria-labelledby="popular-heading" className="mt-14">
            <Reveal>
              <div className="mb-6">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-berry">Выбор покупателей</p>
                <h2 id="popular-heading" className="mt-2 font-serif text-2xl sm:text-3xl">Популярные изделия</h2>
              </div>
            </Reveal>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-4">
              {popular.map((p) => <ProductCard key={p.productId} p={toCard(p)} />)}
            </div>
          </section>
        )}

        {/* ---------- 6. Услуги кондитеров ---------- */}
        {services.length > 0 && (
          <section aria-labelledby="services-heading" className="mt-14">
            <Reveal>
              <div className="mb-6">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-berry">Больше, чем изделия</p>
                <h2 id="services-heading" className="mt-2 font-serif text-2xl sm:text-3xl">Услуги кондитеров</h2>
              </div>
            </Reveal>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {services.map((s) => <ServiceTile key={s.id} s={s} />)}
            </div>
          </section>
        )}
      </div>

      {/* ---------- 7. Конструктор торта: тёмная full-bleed панель ---------- */}
      <section aria-labelledby="builder-heading" className="relative mt-14 overflow-hidden bg-[#2A2018] text-[#F3EADC]">
        <div aria-hidden className="pointer-events-none absolute inset-0 opacity-[0.05]" style={{ backgroundImage: GRAIN }} />
        <div className="relative mx-auto grid max-w-[1400px] grid-cols-1 gap-6 px-4 py-12 sm:px-6 lg:grid-cols-[1.1fr_0.9fr] lg:items-center">
          <Reveal>
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#E3809E]">Индивидуальный заказ</p>
              <h2 id="builder-heading" className="mt-3 font-serif text-2xl leading-tight sm:text-3xl xl:text-4xl">
                Соберите торт под свой праздник
              </h2>
              <p className="mt-4 max-w-xl text-sm leading-relaxed text-[#CBBBA8] sm:text-base">
                Основа, начинка, декор — шаг за шагом формулируйте пожелание, а кондитеры
                предложат свои варианты с ценами. Вы выбираете лучшее, оплата — напрямую мастеру.
              </p>
              <div className="mt-6 flex flex-wrap items-center gap-3">
                <Link
                  href="/constructor"
                  className="inline-flex items-center gap-2 rounded-full bg-[#E3809E] px-6 py-3 text-sm font-semibold text-[#2A2018] transition hover:bg-[#F3EADC] focus-visible:outline-berry"
                >
                  <Cake className="size-4" aria-hidden /> Открыть конструктор
                </Link>
                <Link href="/wish" className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#E3809E] hover:text-[#F3EADC]">
                  <Wand2 className="size-4" aria-hidden /> Или опишите желание
                </Link>
              </div>
            </div>
          </Reveal>
          <Reveal delay={120}>
            <div className="grid min-w-0 grid-cols-2 gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/images/p-tor-medovik.jpg" alt="Слоёный медовик — пример авторского торта" loading="lazy" className="h-44 w-full rounded-2xl object-cover sm:h-52" />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/images/p-svad-dvuh-yarus.jpg" alt="Двухъярусный свадебный торт" loading="lazy" className="mt-6 h-44 w-full rounded-2xl object-cover sm:h-52" />
            </div>
          </Reveal>
        </div>
      </section>

      <div className="mx-auto max-w-[1400px] px-4 sm:px-6">
        {/* ---------- 8. Как работает Conditera ---------- */}
        <section aria-labelledby="how-heading" className="mt-14">
          <Reveal>
            <div className="mb-6">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-berry">Простой путь</p>
              <h2 id="how-heading" className="mt-2 font-serif text-2xl sm:text-3xl">Как работает Conditera</h2>
            </div>
          </Reveal>
          <ol className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {WISH_STEPS.map((s, i) => (
              <Reveal key={s.title} delay={i * 70}>
                <li className="h-full rounded-2xl border border-line bg-card p-5">
                  <div className="flex items-center gap-2 text-berry">
                    <s.icon className="size-5" aria-hidden />
                    <span className="text-xs font-bold uppercase tracking-wider">{i + 1}. {s.title}</span>
                  </div>
                  <p className="mt-2 text-sm leading-relaxed text-graphite-soft">{s.text}</p>
                </li>
              </Reveal>
            ))}
          </ol>
        </section>

        {/* ---------- 9. Отзывы покупателей ---------- */}
        {reviews.length > 0 && (
          <section aria-labelledby="reviews-heading" className="mt-14">
            <Reveal>
              <div className="mb-6">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-berry">Покупатели о мастерах</p>
                <h2 id="reviews-heading" className="mt-2 font-serif text-2xl sm:text-3xl">Отзывы</h2>
              </div>
            </Reveal>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {reviews.map((r, i) => <Reveal key={r.id} delay={i * 70}><ReviewCard r={r} /></Reveal>)}
            </div>
          </section>
        )}

        {/* ---------- 10. Экосистема платформы ---------- */}
        <section aria-labelledby="eco-heading" className="mt-14">
          <Reveal>
            <div className="mb-6">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-berry">Одна платформа</p>
              <h2 id="eco-heading" className="mt-2 font-serif text-2xl sm:text-3xl">Экосистема Conditera</h2>
            </div>
          </Reveal>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {ECOSYSTEM.map((e) => (
              <Link key={e.title} href={e.href} className="group/ec flex min-w-0 flex-col gap-1.5 rounded-2xl border border-line bg-card p-5 transition hover:border-berry focus-visible:outline-berry">
                <e.icon className="size-5 text-berry" aria-hidden />
                <span className="font-semibold leading-snug">{e.title}</span>
                <span className="text-sm leading-relaxed text-graphite-soft">{e.text}</span>
              </Link>
            ))}
          </div>
        </section>

        {/* ---------- 12. Бонусы и преимущества ---------- */}
        <section aria-labelledby="bonus-heading" className="mt-14">
          <Reveal>
            <div className="grid grid-cols-1 gap-4 rounded-3xl border border-line bg-berry-tint p-6 sm:p-8 lg:grid-cols-[1fr_auto] lg:items-center">
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-berry">Выгода каждого заказа</p>
                <h2 id="bonus-heading" className="mt-2 font-serif text-2xl leading-tight sm:text-3xl">Бонусы и преимущества</h2>
                <p className="mt-3 max-w-2xl text-sm leading-relaxed text-graphite-soft">
                  Приветственные баллы новым покупателям и начисления за выполненные заказы —
                  баллами можно оплачивать часть стоимости. Подарочные сертификаты — когда выбор
                  лучше оставить получателю. Прямой расчёт с кондитером без посредников.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <Link
                  href="/loyalty"
                  className="inline-flex items-center gap-2 rounded-full bg-berry px-6 py-3 text-sm font-semibold text-white transition hover:bg-berry-deep focus-visible:outline-berry"
                >
                  <Sparkles className="size-4" aria-hidden /> О бонусах
                </Link>
                <Link
                  href="/gift-certificates"
                  className="inline-flex items-center gap-2 rounded-full border border-line bg-card px-6 py-3 text-sm font-semibold text-graphite transition hover:border-berry hover:text-berry focus-visible:outline-berry"
                >
                  <Gift className="size-4" aria-hidden /> Сертификаты
                </Link>
              </div>
            </div>
          </Reveal>
        </section>
      </div>

      {/* ---------- 11. Профессионалам: тёмная full-bleed панель ---------- */}
      <section aria-labelledby="pros-heading" className="relative mt-14 overflow-hidden bg-[#2A2018] text-[#F3EADC]">
        <div aria-hidden className="pointer-events-none absolute inset-0 opacity-[0.05]" style={{ backgroundImage: GRAIN }} />
        <div className="relative mx-auto max-w-[1400px] px-4 py-12 sm:px-6">
          <Reveal>
            <div className="mb-8 max-w-2xl">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#E3809E]">Растите с нами</p>
              <h2 id="pros-heading" className="mt-3 font-serif text-2xl leading-tight sm:text-3xl xl:text-4xl">
                Профессионалам и мастерским
              </h2>
              <p className="mt-4 text-sm leading-relaxed text-[#CBBBA8] sm:text-base">
                Собственная витрина, приём заказов, заявки на индивидуальные торты и учёт
                заработка. Присоединяйтесь — заявки покупателей приходят напрямую.
              </p>
            </div>
          </Reveal>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {[
              { href: '/for-confectioners', icon: ChefHat, title: 'Стать кондитером', text: 'Регистрация и начало продаж на платформе' },
              { href: '/workshop', icon: Cake, title: 'Мастерская', text: 'Витрина, заказы, заявки, аналитика' },
              { href: '/partners', icon: Handshake, title: 'Партнёрам', text: 'Сотрудничество для магазинов, студий и доставки' },
            ].map((t, i) => (
              <Reveal key={t.href} delay={i * 80}>
                <Link href={t.href} className="flex h-full min-w-0 flex-col gap-1.5 rounded-2xl border border-white/10 bg-white/5 p-5 transition hover:border-[#E3809E] focus-visible:outline-berry">
                  <t.icon className="size-5 text-[#E3809E]" aria-hidden />
                  <span className="font-semibold leading-snug">{t.title}</span>
                  <span className="text-sm leading-relaxed text-[#CBBBA8]">{t.text}</span>
                </Link>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-[1400px] px-4 sm:px-6">
        {/* Информационные направления: реальные маршруты */}
        <section aria-label="Дополнительные возможности" className="mt-14">
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <MoreTile href="/gift-certificates" icon={Gift} title="Подарочные сертификаты" text="Электронные сертификаты разных номиналов" />
            <MoreTile href="/promotions" icon={Percent} title="Акции" text="Действующие предложения мастеров" />
            <MoreTile href="/blog" icon={Newspaper} title="Блог" text="Истории мастеров и полезные материалы" />
            <MoreTile href="/support" icon={Headset} title="Поддержка" text="Помощь на каждом шаге заказа" />
          </div>
        </section>
      </div>
    </>
  );
}

function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

function toCard(p: {
  productId: string; slug: string; title: string; priceMinor: number; photo: string;
  conditerName: string; conditerId: string; weightG: number | null; minLeadHours: number;
  rating: { avg: number; count: number } | null; badge: 'hit' | 'new' | null; favorite: boolean;
}): ProductCardData {
  return {
    productId: p.productId,
    slug: p.slug,
    title: p.title,
    priceMinor: p.priceMinor,
    photo: p.photo,
    conditerName: p.conditerName,
    conditerId: p.conditerId,
    weightG: p.weightG,
    minLeadHours: p.minLeadHours,
    rating: p.rating,
    badge: p.badge,
    favorite: p.favorite,
  };
}

function ServiceTile({ s }: { s: HomeService }) {
  return (
    <Link href={`/product/${s.slug}`} className="group/sv flex min-w-0 flex-col overflow-hidden rounded-2xl border border-line bg-card transition hover:shadow-md focus-visible:outline-berry">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={s.photo} alt={`${s.title} — услуга мастера ${s.conditer_name}`} loading="lazy" className="aspect-[16/10] w-full object-cover transition duration-300 group-hover/sv:scale-[1.03] motion-reduce:transition-none" />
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
    <figure className="flex h-full min-w-0 flex-col gap-3 rounded-2xl border border-line bg-card p-5">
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

function MoreTile({ href, icon: Icon, title, text }: { href: string; icon: LucideIcon; title: string; text: string }) {
  return (
    <Link href={href} className="group/mr flex min-w-0 flex-col gap-1.5 rounded-2xl border border-line bg-card p-5 transition hover:border-berry focus-visible:outline-berry">
      <Icon className="size-5 text-berry" aria-hidden />
      <span className="font-semibold leading-snug">{title}</span>
      <span className="text-sm leading-relaxed text-graphite-soft">{text}</span>
    </Link>
  );
}
