import Link from 'next/link';
import { query, queryOne } from '@/lib/db';
import { currentUser } from '@/lib/http';
import { buildSeoMetadata } from '@/lib/seo';
import { ProductCard } from '@/components/product-card';
import { HeroWish } from '@/components/hero-wish';
import { homeCategories, categoriesTotal, homeConditers, homeServices, homeReviews, homeStats } from '@/lib/home-data';
import { money } from '@/lib/money';
import {
  Cake, Heart, Truck, ShieldCheck, HeartHandshake, Headset,
  Wand2, Search, Bot, ArrowRight, MapPin, Building2, Leaf, Users, Palette, Boxes, CalendarDays,
  CheckCircle2, Clock3, Hammer, Sparkles, Star, Gift,
} from 'lucide-react';

export const dynamic = 'force-dynamic';

export const metadata = buildSeoMetadata({ title: 'Conditera — торты, которые создают настроение', description: 'Платформа «Уездный кондитер»: опишите желание своими словами — подберём готовые изделия, услуги кондитеров или организуем индивидуальный заказ. Прямой расчёт с исполнителем.', path: '/' });

// Способы начать: альтернативные входы в единую систему (§3.2), не отдельные сервисы
const WAYS = [
  { href: '/wish', icon: Wand2, title: 'Описать желание', text: 'Своими словами: повод, дата, бюджет — подберём варианты сами' },
  { href: '/catalog', icon: Search, title: 'Найти готовое', text: 'Каталог изделий и услуг с ценами и сроками' },
  { href: '/constructor', icon: Cake, title: 'Собрать торт', text: 'Конструктор: основа, начинка, декор — предложения кондитеров' },
  { href: '/assistant', icon: Bot, title: 'Спросить AI', text: 'Помощник подскажет по составу, срокам и правилам платформы' },
];

// Экосистема: доступно сегодня — только реально работающие возможности (§3.11, §9)
const ECOSYSTEM_NOW = [
  { icon: Cake, title: 'Готовые изделия', text: 'Каталог тортов, десертов и наборов от частных кондитеров и мастерских' },
  { icon: CalendarDays, title: 'Услуги кондитеров', text: 'Выездной кондитер, мастер-классы, сладкие столы, доставка — заявка и согласование цены' },
  { icon: Wand2, title: 'Индивидуальные заказы', text: 'Конструктор торта и панель желания: заявку видят кондитеры, вы выбираете предложение' },
  { icon: Bot, title: 'AI-ассистент', text: 'Подбор вариантов, ответы по правилам платформы, подготовка обращений' },
  { icon: Heart, title: 'Бонусы и лояльность', text: 'Приветственные баллы и начисления за заказы — учёт в кабинете покупателя' },
  { icon: Users, title: 'Пространство профессионалов', text: 'Мастерская кондитера: витрина, заказы, заявки, учёт заработка' },
];
// Направления развития: честно помечены как «в развитии», не выдаются за действующие
const ECOSYSTEM_NEXT = [
  { icon: Boxes, title: 'Поставщики ингредиентов и декора', text: 'B2B-витрины сырья, упаковки и оборудования для мастерских' },
  { icon: MapPin, title: 'Площадки для праздников', text: 'Залы, лофты и студии — бронирование вместе с десертом' },
  { icon: Building2, title: 'Корпоративные заказы', text: 'Крупные мероприятия и регулярные поставки для организаций' },
  { icon: Palette, title: 'Истории и видео мастеров', text: 'Публикации о мастерских, технологиях и творческом опыте' },
  { icon: Gift, title: 'Подарочные сертификаты', text: 'Электронные сертификаты разных номиналов' },
  { icon: Leaf, title: 'Возврат и переработка', text: 'Обратное движение ресурсов: упаковка, повторное использование, утилизация' },
];

// Как это работает: путь покупателя по реальным процессам платформы (§3.13)
const STEPS = [
  { icon: Wand2, title: 'Опишите, что нужно', text: 'Своими словами: повод, дата, гости, бюджет. Можно приложить фото-референс' },
  { icon: Sparkles, title: 'Система уточняет детали', text: 'Задаёт только важные вопросы и определяет, что именно вам подходит' },
  { icon: Search, title: 'Получите варианты', text: 'Готовые изделия, услуги кондитеров или индивидуальные предложения с ценой и сроком' },
  { icon: CheckCircle2, title: 'Подтвердите заказ', text: 'Выбираете лучший вариант и подтверждаете условия — оплата напрямую исполнителю' },
  { icon: Hammer, title: 'Получите результат', text: 'Кондитер выполняет заказ; статус отслеживается в кабинете, поддержка рядом' },
];

export default async function HomePage() {
  const user = await currentUser().catch(() => null);
  const [products, categories, catsTotal, conditers, services, reviews, stats] = await Promise.all([
    queryHomeProducts(user?.id ?? null),
    homeCategories(8),
    categoriesTotal(),
    homeConditers(4),
    homeServices(4),
    homeReviews(3),
    homeStats(),
  ]);

  return (
    <div className="mx-auto max-w-7xl px-4 py-6">
      {/* Главный экран: описание потребности своими словами + реальный визуал */}
      <section className="overflow-hidden rounded-3xl border border-line bg-card" aria-label="Главный экран">
        <div className="grid grid-cols-1 gap-6 p-6 sm:p-10 lg:grid-cols-[1.15fr_0.85fr] lg:items-center">
          <HeroWish />
          <div className="grid grid-cols-1 gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/images/hero-cake.jpg" alt="Торт ручной работы от кондитера платформы" className="h-44 w-full rounded-2xl object-cover sm:h-56 lg:h-44" />
            <div className="grid grid-cols-2 gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/images/hero-macarons.jpg" alt="Авторские макарони" className="h-28 w-full rounded-2xl object-cover sm:h-32 lg:h-36" />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/images/hero-slice.jpg" alt="Кусочек ягодного торта" className="h-28 w-full rounded-2xl object-cover sm:h-32 lg:h-36" />
            </div>
          </div>
        </div>
        {/* Реальные показатели платформы */}
        <div className="grid grid-cols-2 gap-px border-t border-line bg-line sm:grid-cols-5" aria-label="Показатели платформы">
          {[
            [String(stats.conditers), 'кондитеров и мастерских'],
            [String(stats.goods), 'изделий в каталоге'],
            [String(stats.services), 'услуг кондитеров'],
            [String(stats.reviews), 'подтверждённых отзывов'],
            [String(stats.cities), 'городов присутствия'],
          ].map(([n, label]) => (
            <div key={label} className="bg-card px-4 py-3 text-center">
              <p className="font-mono text-xl font-semibold text-berry">{n}</p>
              <p className="mt-0.5 text-[11px] leading-tight text-warmgray">{label}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Способы начать: альтернативные входы в единую систему */}
      <section className="mt-10" aria-labelledby="ways-title">
        <h2 id="ways-title" className="font-display text-2xl font-semibold text-graphite sm:text-3xl">Способы начать</h2>
        <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4 grid-cols-1">
          {WAYS.map((w) => {
            const Icon = w.icon;
            return (
              <Link key={w.href} href={w.href} className="card group flex flex-col gap-2 p-5 transition hover:border-berry/40 hover:shadow-sm">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-berry-tint">
                  <Icon className="h-5 w-5 text-berry" aria-hidden />
                </span>
                <span className="font-semibold text-graphite">{w.title}</span>
                <span className="text-sm text-graphite-soft">{w.text}</span>
                <span className="mt-auto inline-flex items-center gap-1 pt-2 text-sm font-medium text-berry opacity-0 transition group-hover:opacity-100">
                  Перейти <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                </span>
              </Link>
            );
          })}
        </div>
      </section>

      {/* Кондитеры платформы: реальные профили платформы */}
      <section className="mt-12" aria-labelledby="conditers-title">
        <div className="flex items-end justify-between">
          <div>
            <h2 id="conditers-title" className="font-display text-2xl font-semibold text-graphite sm:text-3xl">Кондитеры платформы</h2>
            <p className="mt-1 text-sm text-graphite-soft">Реальные мастера и мастерские: работы, услуги и отзывы подтверждены платформой</p>
          </div>
          <Link href="/conditers" className="link-action shrink-0">Все кондитеры →</Link>
        </div>
        <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4 grid-cols-1">
          {conditers.map((c) => (
            <article key={c.id} className="card flex flex-col overflow-hidden">
              <div className="flex items-center gap-3 border-b border-line p-4">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={c.photo ?? '/images/confectioner.jpg'} alt={c.name} className="h-14 w-14 rounded-full border border-line object-cover" />
                <div className="min-w-0">
                  <p className="truncate font-semibold text-graphite">{c.name}</p>
                  <p className="text-xs text-warmgray">{c.city ?? 'Город не указан'}</p>
                  {c.rating != null && (
                    <p className="mt-0.5 flex items-center gap-1 text-xs text-graphite">
                      <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" aria-hidden /> {c.rating.toFixed(1)}
                      <span className="text-warmgray">({c.reviews})</span>
                    </p>
                  )}
                </div>
              </div>
              {c.bio && <p className="line-clamp-3 px-4 pt-3 text-sm text-graphite-soft">{c.bio}</p>}
              <div className="mt-auto flex items-center justify-between gap-2 px-4 pb-4 pt-3">
                <p className="text-xs text-warmgray">{c.products} изд. · {c.services} услуг</p>
                <Link href={`/conditer/${c.id}`} className="rounded-lg bg-berry px-3 py-1.5 text-xs font-medium text-white hover:bg-berry-deep">Профиль</Link>
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* Категории каталога: содержательные карточки с реальными изображениями */}
      <section className="mt-12" aria-labelledby="cats-title">
        <div className="flex items-end justify-between">
          <div>
            <h2 id="cats-title" className="font-display text-2xl font-semibold text-graphite sm:text-3xl">Категории</h2>
            <p className="mt-1 text-sm text-graphite-soft">Выберите направление — или опишите желание своими словами</p>
          </div>
          {catsTotal > 8 && <Link href="/catalog" className="link-action shrink-0">Ещё {catsTotal - 8} категорий →</Link>}
        </div>
        <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-4">
          {categories.map((c) => (
            <Link key={c.slug} href={`/catalog?cat=${c.slug}`} className="group overflow-hidden rounded-2xl border border-line bg-card transition hover:border-berry/40 hover:shadow-sm">
              <div className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={c.image} alt={c.title} className="aspect-[4/3] w-full object-cover transition group-hover:scale-[1.02]" />
                {c.products > 0 && (
                  <span className="absolute right-2 top-2 rounded-full bg-milk/90 px-2 py-0.5 font-mono text-[11px] text-graphite">{c.products}</span>
                )}
              </div>
              <p className="p-3 text-sm font-semibold text-graphite">{c.title}</p>
            </Link>
          ))}
        </div>
      </section>

      {/* Популярные изделия */}
      <section className="mt-12" aria-labelledby="pop-title">
        <div className="flex items-end justify-between">
          <div>
            <h2 id="pop-title" className="font-display text-2xl font-semibold text-graphite sm:text-3xl">Популярное</h2>
            <p className="mt-1 text-sm text-graphite-soft">Изделия с подтверждёнными отзывами и новинки витрины</p>
          </div>
          <Link href="/catalog" className="link-action shrink-0">Смотреть все →</Link>
        </div>
        <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4 grid-cols-1">
          {products.map((p) => <ProductCard key={p.slug} p={p} />)}
        </div>
      </section>

      {/* Услуги кондитеров: выезд, мастер-классы, доставка, сладкие столы */}
      {services.length > 0 && (
        <section className="mt-12" aria-labelledby="services-title">
          <div className="flex items-end justify-between">
            <div>
              <h2 id="services-title" className="font-display text-2xl font-semibold text-graphite sm:text-3xl">Услуги кондитеров</h2>
              <p className="mt-1 text-sm text-graphite-soft">Мастер-классы, выездной кондитер, сладкие столы и доставка: заявка — согласование цены — заказ</p>
            </div>
            <Link href="/catalog?type=service" className="link-action shrink-0">Все услуги →</Link>
          </div>
          <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4 grid-cols-1">
            {services.map((s) => (
              <article key={s.id} className="card flex flex-col overflow-hidden">
                <Link href={`/product/${encodeURIComponent(s.slug)}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={s.photo} alt={s.title} className="aspect-[4/3] w-full object-cover" />
                </Link>
                <div className="flex flex-1 flex-col p-4">
                  <Link href={`/product/${encodeURIComponent(s.slug)}`} className="line-clamp-1 font-semibold text-graphite hover:text-berry">{s.title}</Link>
                  <p className="mt-0.5 text-xs text-warmgray">{s.conditer_name}{s.city ? ` · ${s.city}` : ''}</p>
                  {s.price_note && <p className="mt-2 line-clamp-2 text-xs text-graphite-soft">{s.price_note}</p>}
                  <div className="mt-auto flex items-center justify-between pt-3">
                    <p className="font-mono font-semibold text-graphite">от {money(s.price_minor)}</p>
                    <Link href={`/product/${encodeURIComponent(s.slug)}`} className="rounded-lg bg-berry px-3 py-1.5 text-xs font-medium text-white hover:bg-berry-deep">Заказать услугу</Link>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {/* Конструктор тортов: индивидуальное изделие */}
      <section className="mt-12 overflow-hidden rounded-3xl bg-powder-soft" aria-labelledby="builder-title">
        <div className="grid grid-cols-1 gap-6 p-6 sm:p-10 lg:grid-cols-[1fr_0.9fr] lg:items-center">
          <div>
            <h2 id="builder-title" className="font-display text-2xl font-semibold text-graphite sm:text-3xl">Конструктор торта</h2>
            <p className="mt-2 max-w-xl text-sm leading-relaxed text-graphite-soft sm:text-base">
              Соберите индивидуальный торт: основа, начинки, покрытие и декор, при желании — фото-референс.
              Заявку получат кондитеры платформы, вы сравните предложения с ценой и сроком и выберете лучшее.
            </p>
            <div className="mt-4 flex flex-wrap gap-2 text-xs text-graphite-soft">
              {['Основа и диаметр', 'Начинки', 'Покрытие', 'Декор', 'Референс', 'Доставка'].map((t) => (
                <span key={t} className="rounded-full border border-line bg-card px-3 py-1">{t}</span>
              ))}
            </div>
            <Link href="/constructor" className="btn-primary mt-5 inline-flex items-center justify-center gap-2 px-6">
              <Cake className="h-4 w-4" aria-hidden /> Начать конструирование
            </Link>
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/images/p-det-tort.jpg" alt="Индивидуальный детский торт, собранный в конструкторе" className="h-56 w-full rounded-2xl object-cover lg:h-64" />
        </div>
      </section>

      {/* Как это работает: путь по реальным процессам платформы */}
      <section className="mt-12" aria-labelledby="how-title">
        <h2 id="how-title" className="font-display text-2xl font-semibold text-graphite sm:text-3xl">Как это работает</h2>
        <p className="mt-1 text-sm text-graphite-soft">От описания желания до готового результата — пять понятных шагов</p>
        <ol className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-5 grid-cols-1">
          {STEPS.map((s, i) => {
            const Icon = s.icon;
            return (
              <li key={s.title} className="card relative flex flex-col gap-2 p-5">
                <span className="font-mono text-xs font-semibold text-warmgray">0{i + 1}</span>
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-berry-tint">
                  <Icon className="h-5 w-5 text-berry" aria-hidden />
                </span>
                <span className="text-sm font-semibold text-graphite">{s.title}</span>
                <span className="text-xs leading-relaxed text-graphite-soft">{s.text}</span>
              </li>
            );
          })}
        </ol>
      </section>

      {/* Отзывы: только подтверждённые отзывы покупателей */}
      {reviews.length > 0 && (
        <section className="mt-12" aria-labelledby="reviews-title">
          <div className="flex items-end justify-between">
            <div>
              <h2 id="reviews-title" className="font-display text-2xl font-semibold text-graphite sm:text-3xl">Отзывы покупателей</h2>
              <p className="mt-1 text-sm text-graphite-soft">Публикуются только отзывы, прошедшие модерацию</p>
            </div>
            <Link href="/reviews" className="link-action shrink-0">Все отзывы →</Link>
          </div>
          <div className="mt-5 grid gap-4 lg:grid-cols-3 grid-cols-1">
            {reviews.map((r) => (
              <figure key={r.id} className="card flex flex-col p-5">
                <div className="flex items-center gap-1" aria-label={`Оценка ${r.rating} из 5`}>
                  {Array.from({ length: 5 }).map((_, i) => (
                    <Star key={i} className={`h-4 w-4 ${i < r.rating ? 'fill-amber-400 text-amber-400' : 'text-line'}`} aria-hidden />
                  ))}
                </div>
                <blockquote className="mt-3 flex-1 text-sm leading-relaxed text-graphite-soft">«{r.text}»</blockquote>
                <figcaption className="mt-4 flex items-center gap-3 border-t border-line pt-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-graphite">{r.author}</p>
                    {r.product_slug && (
                      <Link href={`/product/${encodeURIComponent(r.product_slug)}`} className="text-xs text-berry hover:underline">
                        {r.product_title}{r.conditer_name ? ` · ${r.conditer_name}` : ''}
                      </Link>
                    )}
                  </div>
                  {r.product_photo && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={r.product_photo} alt={r.product_title ?? 'Изделие'} className="h-11 w-11 rounded-lg border border-line object-cover" />
                  )}
                </figcaption>
              </figure>
            ))}
          </div>
        </section>
      )}

      {/* Экосистема Conditera: доступное сегодня и направления развития — честно разделены */}
      <section className="mt-12 rounded-3xl border border-line bg-card p-6 sm:p-10" aria-labelledby="eco-title">
        <h2 id="eco-title" className="font-display text-2xl font-semibold text-graphite sm:text-3xl">Экосистема Conditera</h2>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-graphite-soft sm:text-base">
          Conditera — не просто витрина тортов, а развивающаяся среда для сладких и праздничных задач:
          покупатели, кондитеры, мастерские и цифровые помощники в одном пространстве. Часть направлений
          уже работает, часть — в развитии; мы честно разделяем эти состояния.
        </p>
        <div className="mt-6 grid gap-6 lg:grid-cols-2 grid-cols-1">
          <div>
            <p className="flex items-center gap-2 text-sm font-bold text-emerald-700">
              <CheckCircle2 className="h-4 w-4" aria-hidden /> Доступно сегодня
            </p>
            <ul className="mt-3 space-y-3">
              {ECOSYSTEM_NOW.map((e) => {
                const Icon = e.icon;
                return (
                  <li key={e.title} className="flex items-start gap-3 rounded-2xl border border-line bg-milk p-4">
                    <Icon className="mt-0.5 h-5 w-5 shrink-0 text-berry" aria-hidden />
                    <div>
                      <p className="text-sm font-semibold text-graphite">{e.title}</p>
                      <p className="mt-0.5 text-xs leading-relaxed text-graphite-soft">{e.text}</p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
          <div>
            <p className="flex items-center gap-2 text-sm font-bold text-amber-700">
              <Clock3 className="h-4 w-4" aria-hidden /> В развитии
            </p>
            <ul className="mt-3 space-y-3">
              {ECOSYSTEM_NEXT.map((e) => {
                const Icon = e.icon;
                return (
                  <li key={e.title} className="flex items-start gap-3 rounded-2xl border border-dashed border-line bg-milk p-4">
                    <Icon className="mt-0.5 h-5 w-5 shrink-0 text-warmgray" aria-hidden />
                    <div>
                      <p className="text-sm font-semibold text-graphite-soft">{e.title}</p>
                      <p className="mt-0.5 text-xs leading-relaxed text-warmgray">{e.text}</p>
                    </div>
                  </li>
                );
              })}
            </ul>
            <p className="mt-3 text-xs text-warmgray">
              Направлениям развития нужны партнёры и поставщики — <Link href="/partners" className="text-berry hover:underline">страница для бизнеса</Link>.
            </p>
          </div>
        </div>
      </section>

      {/* Доверие: подтверждённые принципы платформы */}
      <section className="mt-12 card p-6" aria-label="Почему нам доверяют">
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4 text-sm">
          <div className="flex items-start gap-3">
            <Truck className="mt-0.5 h-6 w-6 shrink-0 text-berry" aria-hidden />
            <p className="text-graphite-soft"><strong className="text-graphite">Прямой расчёт</strong> с кондитером — СБП, карта или наличные</p>
          </div>
          <div className="flex items-start gap-3">
            <ShieldCheck className="mt-0.5 h-6 w-6 shrink-0 text-berry" aria-hidden />
            <p className="text-graphite-soft"><strong className="text-graphite">Защита покупателя</strong> — оплата подтверждается обеими сторонами</p>
          </div>
          <div className="flex items-start gap-3">
            <HeartHandshake className="mt-0.5 h-6 w-6 shrink-0 text-berry" aria-hidden />
            <p className="text-graphite-soft"><strong className="text-graphite">С любовью</strong> к каждому проекту и клиенту</p>
          </div>
          <div className="flex items-start gap-3">
            <Headset className="mt-0.5 h-6 w-6 shrink-0 text-berry" aria-hidden />
            <p className="text-graphite-soft"><strong className="text-graphite">Поддержка 24/7</strong> — чат и AI-помощник</p>
          </div>
        </div>
      </section>

      {/* Кондитерам: приглашение и развитие — без обещаний гарантированного дохода */}
      <section className="mt-12 overflow-hidden rounded-3xl bg-berry-tint" aria-labelledby="pros-title">
        <div className="grid grid-cols-1 gap-6 p-6 sm:p-10 lg:grid-cols-2">
          <div className="rounded-2xl bg-card p-6 shadow-sm">
            <h3 className="font-display text-xl font-semibold text-graphite">Пекёте торты? Ваше место здесь</h3>
            <p className="mt-2 text-sm leading-relaxed text-graphite-soft">
              Разместите изделия и услуги, получайте подходящие заказы и заявки, ведите производство
              в мастерской и учитывайте заработок. Расчёты — напрямую с покупателями, платформа деньги не удерживает.
            </p>
            <Link href="/for-confectioners" className="btn-primary mt-4 inline-flex px-5">Стать кондитером</Link>
          </div>
          <div className="rounded-2xl bg-card p-6 shadow-sm">
            <h3 className="font-display text-xl font-semibold text-graphite">Растём вместе</h3>
            <p className="mt-2 text-sm leading-relaxed text-graphite-soft">
              Уже работаете? Развивайте мастерскую с платформой: расширяйте витрину услугами, принимайте
              заявки из конструктора и панели желания, анализируйте заказы — инструменты растут вместе с вами.
            </p>
            <Link href="/for-confectioners#grow" className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-berry px-5 py-2.5 font-medium text-berry-deep hover:bg-berry-tint">
              Возможности для мастерских <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          </div>
        </div>
      </section>

      {/* Промо-баннер: честная оферта — приветственные баллы */}
      <section className="mt-12 overflow-hidden rounded-3xl bg-powder-soft" aria-label="Бонус новым покупателям">
        <div className="grid lg:grid-cols-[1fr_1.1fr]">
          <div className="flex flex-col justify-center gap-3 p-8 lg:p-12">
            <h2 className="font-display text-3xl font-semibold text-berry">
              Бонусы на первый заказ
              <Heart className="ml-3 inline h-6 w-6 fill-berry text-berry" aria-hidden />
            </h2>
            <p className="text-graphite-soft">
              100 приветственных баллов за регистрацию и бонусы за каждый оплаченный заказ.
              {stats.goods > 0 && <> Витрина: {stats.goods} изделий и {stats.services} услуг от {stats.conditers} кондитеров, {stats.reviews} подтверждённых отзывов.</>}
            </p>
            <div className="pt-2">
              <Link href="/register" className="btn-primary">Получить баллы</Link>
            </div>
          </div>
          <div className="relative min-h-56">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/images/promo-slice.jpg" alt="Кусочек ягодного торта" className="absolute inset-0 h-full w-full object-cover" />
          </div>
        </div>
      </section>
    </div>
  );
}

// Витринные товары: рейтинг, бейджи Хит/Новинка, признак избранного текущего пользователя
async function queryHomeProducts(userId: string | null) {
  const rows = await query<{
    product_id: string; slug: string; title: string; price_minor: string; photos: { url: string }[];
    conditer_id: string; conditer_name: string; weight_g: number | null; min_lead_hours: number;
    rating_avg: string | null; rating_count: string; favorite: boolean; badge: 'hit' | 'new' | null;
  }>(
    `select p.id as product_id, p.slug, p.title, p.price_minor, p.photos, p.conditer_id,
            pr.display_name as conditer_name, p.weight_g, p.min_lead_hours,
            (avg(r.rating) filter (where r.moderation_state = 'approved'))::numeric(3,2) as rating_avg,
            count(distinct r.id) filter (where r.moderation_state = 'approved') as rating_count,
            exists (select 1 from public.favorites f where f.user_id = $1::uuid and f.product_id = p.id) as favorite,
            case
              when coalesce((avg(r.rating) filter (where r.moderation_state = 'approved')), 0) >= 4.8
                   and count(distinct r.id) filter (where r.moderation_state = 'approved') > 0 then 'hit'
              when p.created_at >= now() - interval '7 days' then 'new'
              else null end as badge
     from public.products p
     join public.profiles pr on pr.id = p.conditer_id
     left join public.reviews r on r.product_id = p.id
     where p.is_active = true and p.moderation_state = 'approved'
     group by p.id, pr.display_name
     order by
       (case when coalesce((avg(r.rating) filter (where r.moderation_state = 'approved')), 0) >= 4.8 then 0 else 1 end),
       p.created_at desc
     limit 8`,
    [userId]
  );
  return rows.map((p) => ({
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
  }));
}
