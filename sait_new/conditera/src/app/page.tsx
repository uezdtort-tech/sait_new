import Link from 'next/link';
import { currentUser } from '@/lib/http';
import { buildSeoMetadata } from '@/lib/seo';
import { ProductCard, type ProductCardData } from '@/components/product-card';
import { HeroWish } from '@/components/hero-wish';
import { ConditerShowcase } from '@/components/conditer-showcase';
import { FreshShowcase } from '@/components/fresh-showcase';
import { ScrollScenes } from '@/components/scroll-scenes';
import {
  homeCategories, homeConditerShowcases, homeFreshWorks, homePopular, homeServices, homeReviews, homeStats, homeFavoriteConditerIds,
  type HomeService, type HomeReview,
} from '@/lib/home-data';
import { money } from '@/lib/money';
import {
  Wand2, ArrowRight, MapPin, Star, Gift, Percent, Newspaper, Headset, Cake,
  CalendarDays, Users, Heart, Bot, ChefHat, Handshake, Sparkles, type LucideIcon,
} from 'lucide-react';

export const dynamic = 'force-dynamic';

export const metadata = buildSeoMetadata({ title: 'Conditera — торты, которые создают настроение', description: 'Пространство мастеров: опишите желание своими словами — подберём готовые изделия, услуги кондитеров или организуем индивидуальный заказ. Прямой расчёт с исполнителем.', path: '/' });

// Секция «Как работает»: шаги закреплённой композиции (data-scene-step —
// активное состояние ведёт ScrollDirector по прогрессу прокрутки)
const WISH_STEPS = [
  { icon: Wand2, title: 'Опишите', text: 'Своими словами: повод, дата, бюджет, референс-фото' },
  { icon: Users, title: 'Получите варианты', text: 'Готовые изделия, услуги кондитеров или индивидуальные предложения' },
  { icon: Sparkles, title: 'Выберите лучшее', text: 'Сравните работы и цены мастеров в одном месте' },
  { icon: Heart, title: 'Получите заказ', text: 'Прямой расчёт с кондитером — без посредников и наценок' },
];

// Секция «Экосистема»: только реально работающие возможности
const ECOSYSTEM: { icon: LucideIcon; title: string; text: string; href: string }[] = [
  { icon: Cake, title: 'Готовые изделия', text: 'Каталог тортов, десертов и наборов от частных кондитеров и мастерских', href: '/catalog' },
  { icon: CalendarDays, title: 'Услуги кондитеров', text: 'Выездной кондитер, мастер-классы, сладкие столы — заявка и согласование цены', href: '/catalog?type=service' },
  { icon: Wand2, title: 'Индивидуальные заказы', text: 'Конструктор торта и панель желания: заявку видят кондитеры, вы выбираете предложение', href: '/wish' },
  { icon: Bot, title: 'AI-ассистент', text: 'Подбор вариантов, ответы по правилам платформы, подготовка обращений', href: '/assistant' },
  { icon: Heart, title: 'Бонусы и лояльность', text: 'Приветственные баллы и начисления за заказы — учёт в кабинете покупателя', href: '/loyalty' },
  { icon: Users, title: 'Пространство профессионалов', text: 'Мастерская кондитера: витрина, заказы, заявки, учёт заработка', href: '/workshop' },
];

// Зернистая фактура тёмных листов (та же, что у футера)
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
    <ScrollScenes>
      {/* ---------- 1. Первый экран: главный CTA — описать желание ---------- */}
      <section aria-label="Найдите своего кондитера" data-scene data-bg-stop="milk" className="sheet sheet--start overflow-hidden rounded-3xl pt-8 pb-8 sm:pt-12">
        <div className="mx-auto max-w-[1400px] px-4 sm:px-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1.05fr_0.95fr] lg:items-center">
            <div className="min-w-0">
              <p data-scene-item className="text-xs font-semibold uppercase tracking-[0.18em] text-berry">Conditera — пространство мастеров</p>
              <h1 data-scene-item className="mt-3 font-serif text-3xl leading-[1.1] sm:text-4xl xl:text-5xl">
                Найдите своего кондитера
              </h1>
              <p data-scene-item className="mt-4 max-w-lg text-base leading-relaxed text-[color:var(--page-soft)] sm:text-lg">
                Опишите, что вы хотите, — мы поможем организовать заказ. Авторские торты,
                десерты и праздничные решения от частных мастеров и мастерских.
              </p>
              <div data-scene-item className="mt-6 flex flex-wrap items-center gap-3">
                {/* Единственная крупная CTA первого экрана (дубль в desktop-шапке удалён) */}
                <Link
                  href="/wish"
                  className="inline-flex items-center gap-2 rounded-full bg-berry px-7 py-3.5 text-base font-semibold text-white shadow-sm transition hover:bg-berry-deep focus-visible:outline-berry"
                >
                  <Wand2 className="size-4.5" aria-hidden /> Описать желание
                </Link>
                <Link
                  href="/catalog"
                  className="inline-flex items-center gap-2 rounded-full border border-line px-6 py-3.5 text-sm font-semibold text-graphite transition hover:border-berry hover:text-berry focus-visible:outline-berry"
                >
                  Смотреть каталог
                </Link>
                <Link
                  href="/conditers"
                  className="inline-flex items-center gap-1 text-sm font-semibold text-berry hover:text-berry-deep focus-visible:outline-berry"
                >
                  Все мастера <ArrowRight className="size-4" aria-hidden />
                </Link>
              </div>
              <p data-scene-item className="mt-5 text-sm text-[color:var(--page-soft)]">
                {stats.conditers} {plural(stats.conditers, 'мастер', 'мастера', 'мастеров')} · {stats.goods} {plural(stats.goods, 'изделие', 'изделия', 'изделий')} · {stats.cities} {plural(stats.cities, 'город', 'города', 'городов')}
              </p>
            </div>
            <div data-scene-item className="grid min-w-0 grid-cols-2 grid-rows-2 gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/images/p-vyezd-konditer.jpg" alt="Кондитер за работой в мастерской" className="col-span-1 row-span-2 h-full min-h-56 w-full rounded-2xl object-cover" />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/images/hero-cake.jpg" alt="Авторский торт ручной работы" className="h-full min-h-28 w-full rounded-2xl object-cover" />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/images/hero-macarons.jpg" alt="Авторские макарони" className="h-full min-h-28 w-full rounded-2xl object-cover" />
            </div>
          </div>
          <div className="mt-6 rounded-2xl border border-line bg-milk/60 px-4 py-6 sm:px-6">
            <HeroWish />
          </div>
        </div>
      </section>

      {/* ---------- 2. Мастера и их коллекции ---------- */}
      {showcases.length > 0 && (
        <section aria-labelledby="masters-heading" data-scene data-bg-stop="deep" className="sheet rounded-3xl py-10">
          <div className="mx-auto max-w-[1400px] px-4 sm:px-6">
            <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
              <div>
                <p data-scene-item className="text-xs font-semibold uppercase tracking-[0.18em] text-berry">Знакомьтесь</p>
                <h2 data-scene-item id="masters-heading" className="mt-2 font-serif text-2xl sm:text-3xl">Мастера и их коллекции</h2>
                <p data-scene-item className="mt-2 max-w-2xl text-sm leading-relaxed text-[color:var(--page-soft)]">
                  Каждый мастер — со своим характером и ассортиментом: реальные опубликованные
                  изделия по категориям. Нажмите на категорию, чтобы увидеть её в каталоге этого мастера.
                </p>
              </div>
              <Link href="/conditers" className="inline-flex items-center gap-1 text-sm font-semibold text-berry hover:text-berry-deep">
                Все кондитеры <ArrowRight className="size-4" aria-hidden />
              </Link>
            </div>
            <div className="flex flex-col gap-6">
              {showcases.map((c, i) => (
                <div key={c.id} data-scene-item>
                  <ConditerShowcase c={c} variant={i === 0 ? 'featured' : 'compact'} favorite={favIds.includes(c.id)} />
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* ---------- 3. Свежие работы: многослойная витрина ---------- */}
      {fresh.length > 0 && (
        <section data-scene data-bg-stop="milk" className="sheet rounded-3xl py-10">
          <div className="mx-auto max-w-[1400px] px-4 sm:px-6">
            <div data-scene-item>
              <FreshShowcase works={fresh} />
            </div>
          </div>
        </section>
      )}

      {/* ---------- 4. Категории изделий ---------- */}
      <section aria-labelledby="cats-heading" data-scene data-bg-stop="tint" className="sheet rounded-3xl py-10">
        <div className="mx-auto max-w-[1400px] px-4 sm:px-6">
          <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p data-scene-item className="text-xs font-semibold uppercase tracking-[0.18em] text-berry">Направления каталога</p>
              <h2 data-scene-item id="cats-heading" className="mt-2 font-serif text-2xl sm:text-3xl">Категории изделий</h2>
            </div>
            <Link href="/catalog" className="inline-flex items-center gap-1 text-sm font-semibold text-berry hover:text-berry-deep">
              Весь каталог <ArrowRight className="size-4" aria-hidden />
            </Link>
          </div>
          <div data-scene-item className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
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
        </div>
      </section>

      {/* ---------- 5. Популярные изделия (полные карточки: избранное, корзина) ---------- */}
      {popular.length > 0 && (
        <section aria-labelledby="popular-heading" data-scene data-bg-stop="milk" className="sheet rounded-3xl py-10">
          <div className="mx-auto max-w-[1400px] px-4 sm:px-6">
            <div className="mb-6">
              <p data-scene-item className="text-xs font-semibold uppercase tracking-[0.18em] text-berry">Выбор покупателей</p>
              <h2 data-scene-item id="popular-heading" className="mt-2 font-serif text-2xl sm:text-3xl">Популярные изделия</h2>
            </div>
            <div data-scene-item className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-4">
              {popular.map((p) => <ProductCard key={p.productId} p={toCard(p)} />)}
            </div>
          </div>
        </section>
      )}

      {/* ---------- 6. Услуги кондитеров ---------- */}
      {services.length > 0 && (
        <section aria-labelledby="services-heading" data-scene data-bg-stop="deep" className="sheet rounded-3xl py-10">
          <div className="mx-auto max-w-[1400px] px-4 sm:px-6">
            <div className="mb-6">
              <p data-scene-item className="text-xs font-semibold uppercase tracking-[0.18em] text-berry">Больше, чем изделия</p>
              <h2 data-scene-item id="services-heading" className="mt-2 font-serif text-2xl sm:text-3xl">Услуги кондитеров</h2>
            </div>
            <div data-scene-item className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {services.map((s) => <ServiceTile key={s.id} s={s} />)}
            </div>
          </div>
        </section>
      )}

      {/* ---------- 7. Конструктор торта: тёмный лист ---------- */}
      <section aria-labelledby="builder-heading" data-scene data-bg-stop="choco" className="dark-sheet sheet overflow-hidden rounded-3xl py-12 text-[#F3EADC]">
        <div aria-hidden className="pointer-events-none absolute inset-0 opacity-[0.05]" style={{ backgroundImage: GRAIN }} />
        <div className="relative mx-auto grid max-w-[1400px] grid-cols-1 gap-6 px-4 sm:px-6 lg:grid-cols-[1.1fr_0.9fr] lg:items-center">
          <div>
            <p data-scene-item className="text-xs font-semibold uppercase tracking-[0.18em] text-[#E3809E]">Индивидуальный заказ</p>
            <h2 data-scene-item id="builder-heading" className="mt-3 font-serif text-2xl leading-tight sm:text-3xl xl:text-4xl">
              Соберите торт под свой праздник
            </h2>
            <p data-scene-item className="mt-4 max-w-xl text-sm leading-relaxed text-[#CBBBA8] sm:text-base">
              Основа, начинка, декор — шаг за шагом формулируйте пожелание, а кондитеры
              предложат свои варианты с ценами. Вы выбираете лучшее, оплата — напрямую мастеру.
            </p>
            <div data-scene-item className="mt-6 flex flex-wrap items-center gap-3">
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
          <div data-scene-item className="grid min-w-0 grid-cols-2 gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/images/p-tor-medovik.jpg" alt="Слоёный медовик — пример авторского торта" loading="lazy" className="h-44 w-full rounded-2xl object-cover sm:h-52" />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/images/p-svad-dvuh-yarus.jpg" alt="Двухъярусный свадебный торт" loading="lazy" className="mt-6 h-44 w-full rounded-2xl object-cover sm:h-52" />
          </div>
        </div>
      </section>

      {/* ---------- 8. Как работает Conditera: закреплённая композиция ---------- */}
      <section aria-labelledby="how-heading" data-scene data-scene-pin data-bg-stop="tint" className="sheet rounded-3xl py-12">
        <div className="mx-auto max-w-[1400px] px-4 sm:px-6">
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-[0.9fr_1.1fr]">
            {/* Закреплённая часть: заголовок и фото остаются, шаги сменяются */}
            <div className="lg:sticky lg:top-24 lg:self-start">
              <p data-scene-item className="text-xs font-semibold uppercase tracking-[0.18em] text-berry">Простой путь</p>
              <h2 data-scene-item id="how-heading" className="mt-2 font-serif text-2xl leading-tight sm:text-3xl xl:text-4xl">
                Как работает Conditera
              </h2>
              <p data-scene-item className="mt-3 max-w-md text-sm leading-relaxed text-[color:var(--page-soft)]">
                От свободной формулировки желания — к готовому заказу. Платформа организует
                процесс: предложения мастеров, согласование, производство и передача.
              </p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img data-scene-item src="/images/p-vyezd-konditer.jpg" alt="Кондитер завершает декор торта" loading="lazy" className="mt-6 hidden h-56 w-full max-w-md rounded-2xl object-cover lg:block" />
            </div>
            <ol data-scene-track className="flex flex-col gap-4">
              {WISH_STEPS.map((s, i) => (
                <li
                  key={s.title}
                  data-scene-step
                  className="flex min-h-44 gap-4 rounded-2xl border border-line bg-card p-5 sm:p-6"
                >
                  <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-berry-tint text-berry">
                    <s.icon className="size-5" aria-hidden />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-xs font-bold uppercase tracking-wider text-berry">Шаг {i + 1}</span>
                    <span className="mt-1 block font-serif text-xl leading-snug sm:text-2xl">{s.title}</span>
                    <span className="mt-1.5 block text-sm leading-relaxed text-[color:var(--page-soft)]">{s.text}</span>
                  </span>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </section>

      {/* ---------- 9. Отзывы покупателей ---------- */}
      {reviews.length > 0 && (
        <section aria-labelledby="reviews-heading" data-scene data-bg-stop="milk" className="sheet rounded-3xl py-10">
          <div className="mx-auto max-w-[1400px] px-4 sm:px-6">
            <div className="mb-6">
              <p data-scene-item className="text-xs font-semibold uppercase tracking-[0.18em] text-berry">Покупатели о мастерах</p>
              <h2 data-scene-item id="reviews-heading" className="mt-2 font-serif text-2xl sm:text-3xl">Отзывы</h2>
            </div>
            <div data-scene-item className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {reviews.map((r) => <ReviewCard key={r.id} r={r} />)}
            </div>
          </div>
        </section>
      )}

      {/* ---------- 10. Экосистема платформы ---------- */}
      <section aria-labelledby="eco-heading" data-scene data-bg-stop="deep" className="sheet rounded-3xl py-10">
        <div className="mx-auto max-w-[1400px] px-4 sm:px-6">
          <div className="mb-6">
            <p data-scene-item className="text-xs font-semibold uppercase tracking-[0.18em] text-berry">Одна платформа</p>
            <h2 data-scene-item id="eco-heading" className="mt-2 font-serif text-2xl sm:text-3xl">Экосистема Conditera</h2>
          </div>
          <div data-scene-item className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {ECOSYSTEM.map((e) => (
              <Link key={e.title} href={e.href} className="group/ec flex min-w-0 flex-col gap-1.5 rounded-2xl border border-line bg-card p-5 transition hover:border-berry focus-visible:outline-berry">
                <e.icon className="size-5 text-berry" aria-hidden />
                <span className="font-semibold leading-snug">{e.title}</span>
                <span className="text-sm leading-relaxed text-[color:var(--page-soft)]">{e.text}</span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* ---------- 11. Бонусы и преимущества ---------- */}
      <section aria-labelledby="bonus-heading" data-scene data-bg-stop="milk" className="sheet rounded-3xl py-10">
        <div className="mx-auto max-w-[1400px] px-4 sm:px-6">
          <div data-scene-item className="grid grid-cols-1 gap-4 rounded-3xl border border-line bg-berry-tint p-6 sm:p-8 lg:grid-cols-[1fr_auto] lg:items-center">
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-berry">Выгода каждого заказа</p>
              <h2 id="bonus-heading" className="mt-2 font-serif text-2xl leading-tight sm:text-3xl">Бонусы и преимущества</h2>
              <p className="mt-3 max-w-2xl text-sm leading-relaxed text-[color:var(--page-soft)]">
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
        </div>
      </section>

      {/* ---------- 12. Профессионалам: тёмный лист ---------- */}
      <section aria-labelledby="pros-heading" data-scene data-bg-stop="choco" className="dark-sheet sheet overflow-hidden rounded-3xl py-12 text-[#F3EADC]">
        <div aria-hidden className="pointer-events-none absolute inset-0 opacity-[0.05]" style={{ backgroundImage: GRAIN }} />
        <div className="relative mx-auto max-w-[1400px] px-4 sm:px-6">
          <div className="mb-8 max-w-2xl">
            <p data-scene-item className="text-xs font-semibold uppercase tracking-[0.18em] text-[#E3809E]">Растите с нами</p>
            <h2 data-scene-item id="pros-heading" className="mt-3 font-serif text-2xl leading-tight sm:text-3xl xl:text-4xl">
              Профессионалам и мастерским
            </h2>
            <p data-scene-item className="mt-4 text-sm leading-relaxed text-[#CBBBA8] sm:text-base">
              Собственная витрина, приём заказов, заявки на индивидуальные торты и учёт
              заработка. Присоединяйтесь — заявки покупателей приходят напрямую.
            </p>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {[
              { href: '/for-confectioners', icon: ChefHat, title: 'Стать кондитером', text: 'Регистрация и начало продаж на платформе' },
              { href: '/workshop', icon: Cake, title: 'Мастерская', text: 'Витрина, заказы, заявки, аналитика' },
              { href: '/partners', icon: Handshake, title: 'Партнёрам', text: 'Сотрудничество для магазинов, студий и доставки' },
            ].map((t) => (
              <Link key={t.href} data-scene-item href={t.href} className="flex h-full min-w-0 flex-col gap-1.5 rounded-2xl border border-white/10 bg-white/5 p-5 transition hover:border-[#E3809E] focus-visible:outline-berry">
                <t.icon className="size-5 text-[#E3809E]" aria-hidden />
                <span className="font-semibold leading-snug">{t.title}</span>
                <span className="text-sm leading-relaxed text-[#CBBBA8]">{t.text}</span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* ---------- 13. Информационные направления ---------- */}
      <section aria-label="Дополнительные возможности" data-scene data-bg-stop="milk" className="sheet rounded-3xl py-10">
        <div className="mx-auto max-w-[1400px] px-4 sm:px-6">
          <div data-scene-item className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <MoreTile href="/gift-certificates" icon={Gift} title="Подарочные сертификаты" text="Электронные сертификаты разных номиналов" />
            <MoreTile href="/promotions" icon={Percent} title="Акции" text="Действующие предложения мастеров" />
            <MoreTile href="/blog" icon={Newspaper} title="Блог" text="Истории мастеров и полезные материалы" />
            <MoreTile href="/support" icon={Headset} title="Поддержка" text="Помощь на каждом шаге заказа" />
          </div>
        </div>
      </section>
    </ScrollScenes>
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
        <span className="inline-flex items-center gap-1 text-sm text-[color:var(--page-soft)]">
          <MapPin className="size-3.5" aria-hidden /> {s.conditer_name}{s.city ? `, ${s.city}` : ''}
        </span>
        <span className="mt-auto pt-1 text-sm font-semibold text-[color:var(--page-ink)]">{money(s.price_minor)}{s.price_note ? ` · ${s.price_note}` : ''}</span>
      </div>
    </Link>
  );
}

function ReviewCard({ r }: { r: HomeReview }) {
  return (
    <figure className="flex h-full min-w-0 flex-col gap-3 rounded-2xl border border-line bg-card p-5">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1 font-semibold text-[color:var(--page-ink)]">
          <Star className="size-4 fill-berry text-berry" aria-hidden /> {r.rating}
        </span>
        <figcaption className="text-sm text-[color:var(--page-soft)]">{r.author}</figcaption>
      </div>
      <blockquote className="text-sm leading-relaxed text-[color:var(--page-soft)]">{r.text}</blockquote>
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
      <span className="text-sm leading-relaxed text-[color:var(--page-soft)]">{text}</span>
    </Link>
  );
}
