// Данные главной страницы: только реальные записи из БД (кондитеры, категории, услуги, отзывы).
// Никаких фиктивных показателей: каждый счётчик считается запросом.
import { query, queryOne } from '@/lib/db';

// Изображения категорий: тематические фото/рендеры из публичного набора проекта.
const CATEGORY_IMAGES: Record<string, string> = {
  cakes: '/images/p-tor-medovik.jpg',
  'cakes-wedding': '/images/p-svad-dvuh-yarus.jpg',
  'cakes-children': '/images/p-det-tort.jpg',
  cupcakes: '/images/p-kapkeyki.jpg',
  bento: '/images/p-bento.jpg',
  'desserts-macarons': '/images/p-makaroni.jpg',
  'desserts-cakes': '/images/p-zeffir.jpg',
  gingerbread: '/images/p-pryaniki.jpg',
  'handmade-candy': '/images/p-konfety.jpg',
  'chocolate-sets': '/images/p-konfety.jpg',
  'sweet-tables': '/images/p-sweet-stol.jpg',
  ingredients: '/products/posypka-yagodnaya-100g.svg',
  toppers: '/products/topper-personalizirovannyy.svg',
  candles: '/products/nabor-svechey-cifr.svg',
};

export type HomeCategory = { slug: string; title: string; image: string; products: number };

export async function homeCategories(limit = 8): Promise<HomeCategory[]> {
  const rows = await query<{ slug: string; title: string; products: string }>(
    `select c.slug, c.title,
            (select count(*) from public.products p where p.category_id = c.id and p.is_active = true and p.moderation_state = 'approved')::text as products
     from public.categories c
     where c.is_active = true
     order by c.sort_order
     limit $1`,
    [limit]
  );
  return rows.map((c) => ({
    slug: c.slug,
    title: c.title,
    image: CATEGORY_IMAGES[c.slug] ?? '/images/hero-cake.jpg',
    products: Number(c.products),
  }));
}

export async function categoriesTotal(): Promise<number> {
  const r = await queryOne<{ n: string }>(`select count(*)::text as n from public.categories where is_active = true`);
  return Number(r?.n ?? 0);
}

export type HomeConditer = {
  id: string; name: string; city: string | null; photo: string | null; bio: string | null;
  products: number; services: number; rating: number | null; reviews: number; orders: number;
};

export async function homeConditers(limit = 4): Promise<HomeConditer[]> {
  const rows = await query<{
    id: string; display_name: string; city: string | null; avatar_url: string | null; bio: string | null;
    products: string; services: string; rating_avg: string | null; rating_count: string; orders: string;
  }>(
    `select pr.id, pr.display_name, pr.city, pr.avatar_url, pr.bio,
            (select count(*) from public.products p where p.conditer_id = pr.id and p.is_active = true and p.moderation_state = 'approved' and p.kind = 'good')::text as products,
            (select count(*) from public.products p where p.conditer_id = pr.id and p.is_active = true and p.moderation_state = 'approved' and p.kind = 'service')::text as services,
            (select avg(r.rating)::numeric(3,2) from public.reviews r where r.conditer_id = pr.id and r.moderation_state = 'approved') as rating_avg,
            (select count(*) from public.reviews r where r.conditer_id = pr.id and r.moderation_state = 'approved')::text as rating_count,
            (select count(*) from public.orders o where o.conditer_id = pr.id and o.status = 'completed')::text as orders
     from public.profiles pr
     where pr.account_state = 'active'
       and exists (select 1 from public.user_roles ur join public.roles ro on ro.id = ur.role_id
                   where ur.user_id = pr.id and ro.slug in ('conditer','studio'))
     order by rating_count desc, products desc
     limit $1`,
    [limit]
  );
  return rows.map((c) => ({
    id: c.id,
    name: c.display_name,
    city: c.city,
    photo: c.avatar_url ?? '/images/p-vyezd-konditer.jpg',
    bio: c.bio,
    products: Number(c.products),
    services: Number(c.services),
    rating: c.rating_avg != null ? Number(c.rating_avg) : null,
    reviews: Number(c.rating_count),
    orders: Number(c.orders),
  }));
}

export type HomeService = { id: string; slug: string; title: string; photo: string; price_minor: number; price_note: string | null; conditer_name: string; city: string | null };

export async function homeServices(limit = 4): Promise<HomeService[]> {
  const rows = await query<{ id: string; slug: string; title: string; photo: string; price_minor: string; price_note: string | null; conditer_name: string; city: string | null }>(
    `select p.id, p.slug, p.title, coalesce(p.photos->0->>'url', '/images/p-mk.jpg') as photo,
            p.price_minor, p.price_note, pr.display_name as conditer_name, pr.city
     from public.products p
     join public.profiles pr on pr.id = p.conditer_id
     where p.is_active = true and p.moderation_state = 'approved' and p.kind = 'service'
     order by p.created_at desc
     limit $1`,
    [limit]
  );
  return rows.map((s) => ({ ...s, price_minor: Number(s.price_minor) }));
}

export type HomeReview = {
  id: string; rating: number; text: string; author: string; created_at: string;
  product_title: string | null; product_slug: string | null; product_photo: string | null; conditer_name: string | null;
};

export async function homeReviews(limit = 3): Promise<HomeReview[]> {
  const rows = await query<{ id: string; rating: number; text: string; author: string; created_at: string; product_title: string | null; product_slug: string | null; product_photo: string | null; conditer_name: string | null }>(
    `select r.id, r.rating, r.text, coalesce(pr.display_name, 'Покупатель') as author, r.created_at,
            p.title as product_title, p.slug as product_slug, coalesce(p.photos->0->>'url', '/images/hero-cake.jpg') as product_photo,
            c.display_name as conditer_name
     from public.reviews r
     left join public.products p on p.id = r.product_id
     left join public.profiles pr on pr.id = r.author_id
     left join public.profiles c on c.id = r.conditer_id
     where r.moderation_state = 'approved'
     order by r.created_at desc
     limit $1`,
    [limit]
  );
  return rows;
}

export async function homeStats(): Promise<{ conditers: number; goods: number; services: number; reviews: number; cities: number }> {
  const r = await queryOne<{ conditers: string; goods: string; services: string; reviews: string; cities: string }>(
    `select
       (select count(distinct p.conditer_id) from public.products p where p.is_active = true and p.moderation_state = 'approved')::text as conditers,
       (select count(*) from public.products p where p.is_active = true and p.moderation_state = 'approved' and p.kind = 'good')::text as goods,
       (select count(*) from public.products p where p.is_active = true and p.moderation_state = 'approved' and p.kind = 'service')::text as services,
       (select count(*) from public.reviews r where r.moderation_state = 'approved')::text as reviews,
       (select count(distinct pr.city) from public.profiles pr
          where pr.account_state = 'active' and pr.city is not null
            and exists (select 1 from public.user_roles ur join public.roles ro on ro.id = ur.role_id
                        where ur.user_id = pr.id and ro.slug in ('conditer','studio')))::text as cities`
  );
  return {
    conditers: Number(r?.conditers ?? 0),
    goods: Number(r?.goods ?? 0),
    services: Number(r?.services ?? 0),
    reviews: Number(r?.reviews ?? 0),
    cities: Number(r?.cities ?? 0),
  };
}

// ---------- Новая композиция главной: мастера и их коллекции ----------

// Идентификаторы мастеров в избранном покупателя (favorite_conditers) — для initial-состояния сердец
export async function homeFavoriteConditerIds(userId: string | null): Promise<string[]> {
  if (!userId) return [];
  const rows = await query<{ conditer_id: string }>(
    `select conditer_id from public.favorite_conditers where user_id = $1`,
    [userId]
  ).catch(() => []);
  return rows.map((r) => r.conditer_id);
}

export type ConditerCollectionCategory = { slug: string; title: string; count: number; photo: string };

export type HomeConditerShowcase = HomeConditer & {
  /** Специализация — реальные категории мастера, в которых есть опубликованные изделия */
  spec: string;
  /** Коллекции: только категории с реальными опубликованными изделиями мастера */
  collections: ConditerCollectionCategory[];
};

// Мастера для витрины «Мастера и их коллекции»: активные профили с ролями conditer/studio,
// у которых есть опубликованные изделия; коллекции формируются из фактического каталога
// (products по category, is_active, moderation_state='approved') — без дублирующего источника.
export async function homeConditerShowcases(limit = 5): Promise<HomeConditerShowcase[]> {
  const conditers = await query<{
    id: string; display_name: string; city: string | null; avatar_url: string | null; bio: string | null;
    products: string; services: string; rating_avg: string | null; rating_count: string; orders: string;
  }>(
    `select pr.id, pr.display_name, pr.city, pr.avatar_url, pr.bio,
            (select count(*) from public.products p where p.conditer_id = pr.id and p.is_active = true and p.moderation_state = 'approved' and p.kind = 'good')::text as products,
            (select count(*) from public.products p where p.conditer_id = pr.id and p.is_active = true and p.moderation_state = 'approved' and p.kind = 'service')::text as services,
            (select avg(r.rating)::numeric(3,2) from public.reviews r where r.conditer_id = pr.id and r.moderation_state = 'approved') as rating_avg,
            (select count(*) from public.reviews r where r.conditer_id = pr.id and r.moderation_state = 'approved')::text as rating_count,
            (select count(*) from public.orders o where o.conditer_id = pr.id and o.status = 'completed')::text as orders
     from public.profiles pr
     where pr.account_state = 'active'
       and exists (select 1 from public.user_roles ur join public.roles ro on ro.id = ur.role_id
                   where ur.user_id = pr.id and ro.slug in ('conditer','studio'))
       and exists (select 1 from public.products p where p.conditer_id = pr.id and p.is_active = true and p.moderation_state = 'approved' and p.kind = 'good')
     order by products desc, rating_count desc
     limit $1`,
    [limit]
  );
  if (conditers.length === 0) return [];

  // Категории всех выбранных мастеров одним запросом: фото-представитель — последнее изделие категории
  const rows = await query<{ conditer_id: string; slug: string; title: string; n: string; photo: string | null }>(
    `select p.conditer_id, c.slug, c.title, count(*)::text as n,
            (array_agg(p.photos->0->>'url' order by p.created_at desc))[1] as photo
     from public.products p
     join public.categories c on c.id = p.category_id and c.is_active = true
     where p.conditer_id = any($1::uuid[]) and p.is_active = true and p.moderation_state = 'approved' and p.kind = 'good'
     group by p.conditer_id, c.slug, c.title, c.sort_order
     order by c.sort_order`,
    [conditers.map((c) => c.id)]
  );

  return conditers.map((c) => {
    const collections = rows
      .filter((r) => r.conditer_id === c.id)
      .map((r) => ({ slug: r.slug, title: r.title, count: Number(r.n), photo: r.photo ?? '/images/hero-cake.jpg' }));
    return {
      id: c.id,
      name: c.display_name,
      city: c.city,
      photo: c.avatar_url ?? '/images/p-vyezd-konditer.jpg',
      bio: c.bio,
      products: Number(c.products),
      services: Number(c.services),
      rating: c.rating_avg != null ? Number(c.rating_avg) : null,
      reviews: Number(c.rating_count),
      orders: Number(c.orders),
      spec: collections.slice(0, 3).map((r) => r.title).join(', '),
      collections,
    };
  });
}

export type HomeFreshWork = {
  productId: string; slug: string; title: string; priceMinor: number; photo: string;
  conditerName: string; conditerId: string; categoryTitle: string | null; createdAt: string; favorite: boolean; isNew: boolean;
};

// Свежие работы: новые опубликованные изделия каталога; по одному изделию на мастера
// (row_number), чтобы секция показывала разнообразие маркетплейса, а не одного мастера.
export async function homeFreshWorks(userId: string | null = null, limit = 8): Promise<HomeFreshWork[]> {
  const rows = await query<{
    id: string; slug: string; title: string; price_minor: string; photo: string | null;
    conditer_name: string; conditer_id: string; category_title: string | null; created_at: string; rn: string; favorite: boolean; is_new: boolean;
  }>(
    `select id, slug, title, price_minor, photo, conditer_name, conditer_id, category_title, created_at, rn,
            created_at >= now() - interval '7 days' as is_new,
            exists (select 1 from public.favorites f where f.user_id = $2::uuid and f.product_id = id) as favorite
     from (
       select p.id, p.slug, p.title, p.price_minor,
              coalesce(p.photos->0->>'url', '/images/hero-cake.jpg') as photo,
              pr.display_name as conditer_name, pr.id as conditer_id, c.title as category_title,
              p.created_at,
              row_number() over (partition by p.conditer_id order by p.created_at desc) as rn
       from public.products p
       join public.profiles pr on pr.id = p.conditer_id and pr.account_state = 'active'
       left join public.categories c on c.id = p.category_id
       where p.is_active = true and p.moderation_state = 'approved' and p.kind = 'good'
     ) t
     where rn <= 3
     order by created_at desc
     limit $1`,
    [limit, userId]
  );
  return rows.map((r) => ({
    productId: r.id,
    slug: r.slug,
    title: r.title,
    priceMinor: Number(r.price_minor),
    photo: r.photo ?? '/images/hero-cake.jpg',
    conditerName: r.conditer_name,
    conditerId: r.conditer_id,
    categoryTitle: r.category_title,
    createdAt: r.created_at,
    isNew: r.is_new,
    favorite: r.favorite,
  }));
}

// Популярные изделия: высокий рейтинг или недавняя публикация (секция 5 композиции).
// Данные для полноценных ProductCard: избранное, бейджи hit/new, вес, срок изготовления.
export type HomePopular = {
  productId: string; slug: string; title: string; priceMinor: number; photo: string;
  conditerName: string; conditerId: string; weightG: number | null; minLeadHours: number;
  rating: { avg: number; count: number } | null; badge: 'hit' | 'new' | null; favorite: boolean;
};

export async function homePopular(userId: string | null, limit = 8): Promise<HomePopular[]> {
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
     limit $2`,
    [userId, limit]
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
