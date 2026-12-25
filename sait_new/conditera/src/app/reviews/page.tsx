import Link from 'next/link';
import { buildSeoMetadata } from '@/lib/seo';
import { query } from '@/lib/db';
import { Star, MessageSquareDashed } from 'lucide-react';

export const metadata = buildSeoMetadata({ title: 'Отзывы', description: 'Отзывы покупателей о кондитерах Conditera — только подтверждённые отзывы после реальных заказов, без искусственных рейтингов.', path: '/reviews' });
export const dynamic = 'force-dynamic';

// Страница отзывов: только реальные, прошедшие модерацию отзывы покупателей (БД).
// Честные агрегаты; при отсутствии отзывов — понятное пустое состояние, не заглушки.
type ReviewRow = {
  id: string; rating: number; text: string; author: string; created_at: string;
  product_title: string | null; product_slug: string | null; product_photo: string | null; conditer_name: string | null;
};

export default async function ReviewsPage() {
  const reviews = await query<ReviewRow>(
    `select r.id, r.rating, r.text, coalesce(pr.display_name, 'Покупатель') as author, r.created_at,
            p.title as product_title, p.slug as product_slug, coalesce(p.photos->0->>'url', '/images/hero-cake.jpg') as product_photo,
            c.display_name as conditer_name
     from public.reviews r
     left join public.products p on p.id = r.product_id
     left join public.profiles pr on pr.id = r.author_id
     left join public.profiles c on c.id = r.conditer_id
     where r.moderation_state = 'approved'
     order by r.created_at desc`
  );

  const avg = reviews.length > 0 ? reviews.reduce((a, r) => a + r.rating, 0) / reviews.length : null;
  const fiveShare = reviews.length > 0 ? Math.round((reviews.filter((r) => r.rating === 5).length / reviews.length) * 100) : null;

  return (
    <div className="mx-auto max-w-5xl px-4 py-8">
      <h1 className="font-display text-3xl font-semibold text-graphite">Отзывы покупателей</h1>
      <p className="mt-2 max-w-2xl text-sm leading-relaxed text-graphite-soft">
        Публикуются только отзывы, прошедшие модерацию. Оставить отзыв можно из карточки заказа в кабинете.
      </p>

      {reviews.length > 0 && avg != null ? (
        <>
          <div className="mt-6 grid gap-4 sm:grid-cols-3 grid-cols-1">
            <div className="card p-5 text-center">
              <p className="font-mono text-3xl font-semibold text-berry">{avg.toFixed(1)}</p>
              <p className="mt-1 text-xs text-warmgray">средняя оценка из 5</p>
            </div>
            <div className="card p-5 text-center">
              <p className="font-mono text-3xl font-semibold text-berry">{reviews.length}</p>
              <p className="mt-1 text-xs text-warmgray">подтверждённых отзывов</p>
            </div>
            <div className="card p-5 text-center">
              <p className="font-mono text-3xl font-semibold text-berry">{fiveShare}%</p>
              <p className="mt-1 text-xs text-warmgray">отзывов с оценкой 5</p>
            </div>
          </div>

          <div className="mt-8 space-y-4">
            {reviews.map((r) => (
              <article key={r.id} className="card flex flex-col gap-3 p-5 sm:flex-row sm:items-start">
                {r.product_photo && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={r.product_photo} alt={r.product_title ?? 'Изделие'} className="h-20 w-20 shrink-0 rounded-xl border border-line object-cover" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="flex items-center gap-0.5" aria-label={`Оценка ${r.rating} из 5`}>
                      {Array.from({ length: 5 }).map((_, i) => (
                        <Star key={i} className={`h-4 w-4 ${i < r.rating ? 'fill-amber-400 text-amber-400' : 'text-line'}`} aria-hidden />
                      ))}
                    </span>
                    <span className="text-xs text-warmgray">{new Date(r.created_at).toLocaleDateString('ru-RU')}</span>
                  </div>
                  <p className="mt-2 text-sm leading-relaxed text-graphite-soft">{r.text}</p>
                  <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-warmgray">
                    <span className="font-medium text-graphite">{r.author}</span>
                    {r.product_slug && (
                      <Link href={`/product/${encodeURIComponent(r.product_slug)}`} className="text-berry hover:underline">
                        {r.product_title}{r.conditer_name ? ` · ${r.conditer_name}` : ''}
                      </Link>
                    )}
                  </div>
                </div>
              </article>
            ))}
          </div>
        </>
      ) : (
        <div className="mt-8 card flex flex-col items-center gap-3 p-10 text-center">
          <MessageSquareDashed className="h-10 w-10 text-warmgray" aria-hidden />
          <p className="font-semibold text-graphite">Отзывов пока нет</p>
          <p className="max-w-md text-sm text-graphite-soft">
            Отзывы появляются после первых завершённых заказов: покупатель оценивает изделие, отзыв
            проходит модерацию и публикуется здесь. Это честное состояние — мы не заполняем страницу
            придуманными отзывами.
          </p>
          <Link href="/catalog" className="btn-primary mt-2">Выбрать изделие</Link>
        </div>
      )}
    </div>
  );
}
