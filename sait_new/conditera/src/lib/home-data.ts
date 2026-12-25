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
    photo: c.avatar_url ?? '/images/confectioner.jpg',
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
