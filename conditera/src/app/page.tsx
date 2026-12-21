import Link from 'next/link';
import { query, queryOne } from '@/lib/db';
import { currentUser } from '@/lib/http';
import { ProductCard } from '@/components/product-card';
import { HeroCarousel } from '@/components/hero-carousel';
import { Cake, Cookie, Candy, Croissant, Gift, Star, Heart, Truck, ShieldCheck, HeartHandshake, Headset } from 'lucide-react';

export const dynamic = 'force-dynamic';

// Категории витрины референса: направления каталога + индивидуальный заказ
const CATEGORIES = [
  { slug: 'cakes', title: 'Торты', icon: Cake },
  { slug: 'bento-cupcakes', title: 'Капкейки', icon: Cookie },
  { slug: 'desserts', title: 'Десерты', icon: Candy },
  { slug: 'baking', title: 'Выпечка', icon: Croissant },
  { slug: 'chocolate', title: 'Наборы', icon: Gift },
  { slug: '__custom', title: 'Конструктор торта', icon: Star, href: '/constructor' },
];

export default async function HomePage() {
  const user = await currentUser().catch(() => null);
  const [products, stats] = await Promise.all([
    queryHomeProducts(user?.id ?? null),
    queryOne<{ confectioners: string; products: string; reviews: string }>(
      `select (select count(distinct conditer_id) from public.products where is_active = true and moderation_state = 'approved')::text as confectioners,
              (select count(*) from public.products where is_active = true and moderation_state = 'approved')::text as products,
              (select count(*) from public.reviews where moderation_state = 'approved')::text as reviews`
    ),
  ]);

  const slides = [
    { photo: '/images/hero-cake.jpg', heading: 'Торты, которые создают настроение', accent: true, sub: 'Авторские десерты для особых моментов вашей жизни', cta: 'Перейти в каталог', href: '/catalog' },
    { photo: '/images/hero-macarons.jpg', heading: 'Авторские десерты от лучших кондитеров', sub: 'Натуральные ингредиенты • Ручная работа • Ваш город', cta: 'Смотреть витрину', href: '/catalog' },
    { photo: '/images/hero-slice.jpg', heading: 'Приветственные баллы на первый заказ', sub: 'Зарегистрируйтесь — бонусы начислятся сразу и ждут в кабинете', cta: 'Получить баллы', href: '/register' },
  ];

  return (
    <div className="mx-auto max-w-7xl px-4 py-6">
      {/* Hero-карусель */}
      <HeroCarousel slides={slides} />

      {/* Панель желания: единая точка входа — опишите потребность, система подберёт варианты */}
      <section className="mt-6 overflow-hidden rounded-3xl bg-powder-soft" aria-label="Опишите, что вы хотите">
        <div className="grid gap-4 p-6 sm:p-8 lg:grid-cols-[1.4fr_1fr] lg:items-center">
          <div>
            <h2 className="font-display text-2xl font-semibold text-graphite sm:text-3xl">Опишите, что вы хотите — мы подберём</h2>
            <p className="mt-2 max-w-2xl text-sm text-graphite-soft sm:text-base">
              Не нужно разбираться в категориях и искать исполнителя: напишите своими словами повод, дату и бюджет —
              Conditera сама предложит готовые изделия, услуги кондитеров или организует индивидуальный заказ.
            </p>
          </div>
          <div className="lg:text-right">
            <Link href="/wish" className="btn-primary inline-flex items-center justify-center px-6">Сформулировать желание</Link>
            <p className="mt-2 text-xs text-warmgray">Бесплатно · без обязательств · видно реальные варианты</p>
          </div>
        </div>
      </section>

      {/* Категории-иконки */}
      <nav aria-label="Категории" className="mt-6 grid grid-cols-3 gap-3 sm:grid-cols-6">
        {CATEGORIES.map((c) => {
          const Icon = c.icon;
          return (
            <Link
              key={c.slug}
              href={c.href ?? `/catalog?cat=${c.slug}`}
              className="card flex flex-col items-center gap-2 p-4 text-center transition hover:border-berry/40 hover:shadow-sm"
            >
              <Icon className="h-6 w-6 text-berry" aria-hidden />
              <span className="text-xs font-medium text-graphite sm:text-sm">{c.title}</span>
            </Link>
          );
        })}
      </nav>

      {/* Популярное */}
      <section className="mt-10" aria-labelledby="pop-title">
        <div className="flex items-center justify-between">
          <h2 id="pop-title" className="font-display text-2xl font-semibold text-graphite sm:text-3xl">Популярное</h2>
          <Link href="/catalog" className="link-action">Смотреть все →</Link>
        </div>
        <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {products.map((p) => <ProductCard key={p.slug} p={p} />)}
        </div>
      </section>

      {/* Доверие */}
      <section className="mt-10 card p-6" aria-label="Почему нам доверяют">
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4 text-sm">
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

      {/* Промо-баннер: честная оферта — приветственные баллы */}
      <section className="mt-10 overflow-hidden rounded-3xl bg-powder-soft" aria-label="Бонус новым покупателям">
        <div className="grid lg:grid-cols-[1fr_1.1fr]">
          <div className="flex flex-col justify-center gap-3 p-8 lg:p-12">
            <h2 className="font-display text-3xl font-semibold text-berry">
              Бонусы на первый заказ
              <Heart className="ml-3 inline h-6 w-6 fill-berry text-berry" aria-hidden />
            </h2>
            <p className="text-graphite-soft">
              100 приветственных баллов за регистрацию и бонусы за каждый оплаченный заказ.
              {stats && <> Витрина: {stats.products} изделий от {stats.confectioners} кондитеров, {stats.reviews} подтверждённых отзывов.</>}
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
