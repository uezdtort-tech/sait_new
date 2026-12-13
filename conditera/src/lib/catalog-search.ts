// Intent-поиск каталога: текстовый запрос + фильтры (ТЗ 3.4). Параметры извлекаются на сервере SQL,
// совпадение состава/доступности/цены объясняется на странице результатов.
import { query } from '@/lib/db';

export type CatalogSearchParams = {
  q: string;
  catSlug: string;
  fillingId: string;
  maxPriceMinor: number | null;
  sort: string;
};

export type CatalogRow = {
  slug: string; title: string; price_minor: string | number; photos: { url: string; alt?: string }[];
  min_lead_hours: number; conditer_name: string; rating_avg: string | null; rating_count: string;
};

export async function catalogSearch(params: CatalogSearchParams): Promise<CatalogRow[]> {
  const { q, catSlug, fillingId, maxPriceMinor, sort } = params;
  const where: string[] = [`p.is_active = true`, `p.moderation_state = 'approved'`];
  const args: unknown[] = [];
  const join: string[] = [];
  let joinFillings = false;

  if (catSlug) {
    // категория или любая её подкатегория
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
    joinFillings = true;
    where.push(`exists (select 1 from public.product_fillings pf2 where pf2.product_id = p.id and pf2.filling_id = $${args.length})`);
  }
  if (maxPriceMinor !== null && Number.isFinite(maxPriceMinor)) {
    args.push(maxPriceMinor);
    where.push(`p.price_minor <= $${args.length}`);
  }

  const orderBy =
    sort === 'price_asc' ? 'p.price_minor asc'
    : sort === 'price_desc' ? 'p.price_minor desc'
    : sort === 'rating' ? 'rating_count desc nulls last, rating_avg desc nulls last'
    : sort === 'lead' ? 'p.min_lead_hours asc'
    : q ? `similarity(p.title, $1::text) desc` : 'p.created_at desc';

  const sql = `
    select p.slug, p.title, p.price_minor, p.photos, p.min_lead_hours, pr.display_name as conditer_name,
           (avg(r.rating) filter (where r.moderation_state = 'approved'))::numeric(3,2) as rating_avg,
           count(distinct r.id) filter (where r.moderation_state = 'approved') as rating_count
    from public.products p
    join public.profiles pr on pr.id = p.conditer_id
    join public.categories c on c.id = p.category_id
    left join public.reviews r on r.product_id = p.id
    where ${where.join(' and ')}
    group by p.id, pr.display_name
    order by ${orderBy}
    limit 60`;

  return query(sql, args);
}
