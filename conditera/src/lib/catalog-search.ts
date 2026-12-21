// Intent-поиск каталога: текстовый запрос + фильтры (ТЗ 3.4). Все фильтры подтверждены данными БД.
import { query } from '@/lib/db';

export type CatalogSearchParams = {
  q: string;
  catSlug: string;
  city: string;
  fillingId: string;
  maxPriceMinor: number | null;
  minPriceMinor: number | null;
  conditerId: string;
  minRating: number | null;
  excludeAllergens: string[];
  sort: string;
  type: '' | 'good' | 'service'; // товары или услуги (маркетплейс услуг §3)
};

export type CatalogRow = {
  slug: string; title: string; price_minor: string | number; photos: { url: string; alt?: string }[];
  min_lead_hours: number; conditer_name: string; conditer_id: string; weight_g: number | null;
  rating_avg: string | null; rating_count: string; created_at: string; favorite: boolean;
  product_id: string; badge: 'hit' | 'new' | null; kind: 'good' | 'service';
};

export async function catalogSearch(params: CatalogSearchParams, currentUserId: string | null = null): Promise<CatalogRow[]> {
  const { q, catSlug, fillingId, maxPriceMinor, minPriceMinor, conditerId, minRating, excludeAllergens, sort, city, type } = params;
  const where: string[] = [`p.is_active = true`, `p.moderation_state = 'approved'`];
  const args: unknown[] = [currentUserId];
  if (type) {
    args.push(type);
    where.push(`p.kind = $${args.length}`);
  }
  if (city) {
    // CityPicker кладёт в URL slug (tula); в profiles.city хранится название («Тула»).
    // Резолвим slug по справочнику cities, оставляя совместимость с прямым названием.
    args.push(city);
    const cityArg = `$${args.length}`;
    where.push(`pr.city = coalesce((select name from public.cities where slug = ${cityArg}), ${cityArg})`);
  }

  if (catSlug) {
    args.push(catSlug);
    where.push(`(c.slug = $${args.length} or c.parent_id = (select id from public.categories where slug = $${args.length}))`);
  }
  if (q) {
    args.push(q);
    const n = args.length;
    where.push(
      `(p.title % $${n}::text or p.description % $${n}::text
        or p.title ilike '%' || $${n}::text || '%'
        or p.description ilike '%' || $${n}::text || '%'
        or exists (select 1 from public.product_fillings pf join public.fillings f on f.id = pf.filling_id
                   where pf.product_id = p.id and (f.name % $${n}::text or f.name ilike '%' || $${n}::text || '%')))`
    );
  }
  if (fillingId) {
    args.push(fillingId);
    where.push(`exists (select 1 from public.product_fillings pf2 where pf2.product_id = p.id and pf2.filling_id = $${args.length})`);
  }
  if (minPriceMinor !== null && Number.isFinite(minPriceMinor)) {
    args.push(minPriceMinor);
    where.push(`p.price_minor >= $${args.length}`);
  }
  if (maxPriceMinor !== null && Number.isFinite(maxPriceMinor)) {
    args.push(maxPriceMinor);
    where.push(`p.price_minor <= $${args.length}`);
  }
  if (conditerId) {
    args.push(conditerId);
    where.push(`p.conditer_id = $${args.length}::uuid`);
  }
  for (const allergen of excludeAllergens) {
    if (!/^[а-яё\s-]+$/i.test(allergen)) continue; // белые списки значений из UI
    args.push(allergen);
    where.push(`not (p.allergens && ARRAY[$${args.length}::text])`);
  }

  let orderBy = 'p.created_at desc';
  if (q) orderBy = 'similarity(p.title, $2::text) desc';
  else if (sort === 'price_asc') orderBy = 'p.price_minor asc';
  else if (sort === 'price_desc') orderBy = 'p.price_minor desc';
  else if (sort === 'rating') orderBy = 'rating_count desc nulls last, rating_avg desc nulls last';
  else if (sort === 'lead') orderBy = 'p.min_lead_hours asc';

  const havingMin = minRating !== null && Number.isFinite(minRating)
    ? `having coalesce((avg(r.rating) filter (where r.moderation_state = 'approved')), 0) >= ${Number(minRating)}`
    : '';

  const sql = `
    select p.id as product_id, p.slug, p.title, p.price_minor, p.photos, p.min_lead_hours, p.weight_g,
           p.created_at, p.conditer_id, pr.display_name as conditer_name, p.kind,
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
    join public.categories c on c.id = p.category_id
    left join public.reviews r on r.product_id = p.id
    where ${where.join(' and ')}
    group by p.id, pr.display_name
    ${havingMin}
    order by ${orderBy}
    limit 60`;

  return query(sql, args);
}

// Счётчики категорий для сайдбара (референс: «Торты 241, Пирожные 90, …»)
export async function categoryCounts(): Promise<{ slug: string; title: string; count: number }[]> {
  const rows = await query<{ slug: string; title: string; count: string }>(
    `select c.slug, c.title, count(p.id) as count
     from public.categories c
     left join public.products p on (p.category_id = c.id or p.category_id in (select c2.id from public.categories c2 where c2.parent_id = c.id))
       and p.is_active = true and p.moderation_state = 'approved'
     where c.parent_id is null and c.is_active = true
     group by c.slug, c.title, c.sort_order
     order by c.sort_order`
  );
  return rows.map((r) => ({ slug: r.slug, title: r.title, count: Number(r.count) }));
}

// Список исполнителей для фильтра «Кондитер»
// Список исполнителей для фильтра «Кондитер» (с учётом города, если выбран)
export async function conditerOptions(city: string = ''): Promise<{ id: string; name: string }[]> {
  if (city) {
    return query<{ id: string; name: string }>(
      `select distinct p.conditer_id as id, pr.display_name as name
       from public.products p join public.profiles pr on pr.id = p.conditer_id
       where p.is_active = true and p.moderation_state = 'approved'
         and pr.city = coalesce((select name from public.cities where slug = $1), $1)
       order by name`,
      [city]
    );
  }
  return query<{ id: string; name: string }>(
    `select distinct p.conditer_id as id, pr.display_name as name
     from public.products p join public.profiles pr on pr.id = p.conditer_id
     where p.is_active = true and p.moderation_state = 'approved'
     order by name`
  );
}
