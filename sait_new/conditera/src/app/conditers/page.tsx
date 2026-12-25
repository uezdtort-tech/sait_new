import Link from 'next/link';
import { buildSeoMetadata } from '@/lib/seo';
import { query } from '@/lib/db';
import { BadgeCheck } from 'lucide-react';

export const dynamic = 'force-dynamic';
export const metadata = buildSeoMetadata({ title: 'Кондитеры', description: 'Кондитеры и мастерские Conditera: витрины с реальными изделиями, подтверждёнными отзывами и рейтингами — выбирайте исполнителя по фактам.', path: '/conditers' });

// Каталог исполнителей платформы: реальные кондитеры/студии с их товарами и рейтингами.
// Поддерживает фильтр по выбранному городу (?city=).
type ConditersSearchParams = { city?: string };

export default async function ConditersPage({ searchParams }: { searchParams: Promise<ConditersSearchParams> }) {
  const sp = await searchParams;
  const city = sp.city?.trim() || '';
  // EXISTS вместо JOIN: исполнитель с несколькими подходящими ролями (conditer+studio)
  // выводится ровно один раз; JOIN размножал строки профиля.
  const conditers = await query<{ id: string; display_name: string; city: string | null; products: string; orders: string; rating_avg: string | null; rating_count: string }>(
    `select pr.id, pr.display_name, pr.city,
            (select count(*) from public.products p where p.conditer_id = pr.id and p.is_active = true and p.moderation_state = 'approved')::text as products,
            (select count(*) from public.orders o where o.conditer_id = pr.id and o.status = 'completed')::text as orders,
            (select avg(r.rating)::numeric(3,2) from public.reviews r where r.conditer_id = pr.id and r.moderation_state = 'approved') as rating_avg,
            (select count(*) from public.reviews r where r.conditer_id = pr.id and r.moderation_state = 'approved')::text as rating_count
     from public.profiles pr
     where pr.account_state = 'active'
       and exists (
         select 1 from public.user_roles ur
         join public.roles ro on ro.id = ur.role_id
         where ur.user_id = pr.id and ro.slug in ('conditer','studio')
       )
       and ($1::text = '' or pr.city = coalesce((select name from public.cities where slug = $1), $1))
     order by rating_count desc, products desc`,
    [city]
  );

  return (
    <div className="mx-auto max-w-7xl px-4 py-6">
      <h1 className="font-display text-3xl font-semibold text-graphite">Кондитеры</h1>
      <p className="mt-2 max-w-2xl text-sm text-graphite-soft">
        Все исполнители платформы: реальные профили, подтверждённые заказы и отзывы покупателей. Расчёт — напрямую с исполнителем.
      </p>
      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {conditers.map((c) => (
          <Link key={c.id} href={`/conditer/${c.id}`} className="card group flex items-center gap-4 p-5 transition hover:border-berry/40 hover:shadow-sm">
            <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-berry-tint font-display text-xl font-semibold text-berry" aria-hidden>
              {c.display_name.trim().charAt(0).toUpperCase()}
            </span>
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 font-semibold text-graphite group-hover:text-berry">
                <span className="truncate">{c.display_name}</span>
                <BadgeCheck className="h-4 w-4 shrink-0 text-berry" aria-label="Роль подтверждена" />
              </p>
              <p className="text-sm text-graphite-soft">
                {c.city ?? 'Регион не указан'} · {c.products} изделий
                {Number(c.orders) > 0 && ` · ${c.orders} заказов`}
              </p>
              {Number(c.rating_count) > 0 && (
                <p className="text-sm text-graphite-soft"><span className="text-berry" aria-hidden>★</span> {Number(c.rating_avg).toFixed(1)} ({c.rating_count})</p>
              )}
            </div>
          </Link>
        ))}
        {conditers.length === 0 && <p className="text-sm text-warmgray">Исполнители скоро появятся.</p>}
      </div>
    </div>
  );
}
