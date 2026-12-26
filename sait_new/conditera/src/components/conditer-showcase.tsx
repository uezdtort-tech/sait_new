import Link from 'next/link';
import { MapPin, Star, ArrowRight, ShoppingBag, CalendarDays } from 'lucide-react';
import { FavoriteConditerButton } from '@/components/favorite-conditer-button';
import type { HomeConditerShowcase as Showcase } from '@/lib/home-data';

function RatingLine({ c }: { c: Showcase }) {
  if (c.rating == null && c.reviews === 0 && c.orders === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-graphite-soft">
      {c.rating != null && (
        <span className="inline-flex items-center gap-1 font-medium text-graphite">
          <Star className="size-4 fill-berry text-berry" aria-hidden /> {c.rating.toFixed(1).replace('.', ',')}
          {c.reviews > 0 && <span className="font-normal text-graphite-soft">· {c.reviews} отз.</span>}
        </span>
      )}
      {c.orders > 0 && <span>{c.orders} выполненных заказов</span>}
    </div>
  );
}

function CollectionTile({ c, variant }: { c: Showcase; variant: 'featured' | 'compact' }) {
  const cols = variant === 'featured' ? 'grid-cols-2 sm:grid-cols-3' : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3';
  return (
    <div className={`grid gap-3 ${cols}`}>
      {c.collections.map((col) => (
        <Link
          key={col.slug}
          href={`/catalog?cat=${col.slug}&conditer=${c.id}`}
          className="group/tile relative block overflow-hidden rounded-xl border border-line bg-card focus-visible:outline-berry"
          title={`${col.title} мастера ${c.name} — ${col.count} изд.`}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={col.photo}
            alt={`${col.title} — работа мастера ${c.name}`}
            loading="lazy"
            className="aspect-[4/3] w-full object-cover transition duration-300 group-hover/tile:scale-[1.04]"
          />
          <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/65 to-transparent px-3 pb-2 pt-6 text-white">
            <span className="block text-sm font-semibold leading-tight">{col.title}</span>
            <span className="block text-xs opacity-85">{col.count} изд.</span>
          </span>
        </Link>
      ))}
    </div>
  );
}

// Карточка кондитера как мини-презентация творчества (§2 ТЗ): личность мастера,
// его реальные коллекции по категориям каталога и действия покупателя.
// variant='featured' — крупная композиция (первый мастер), 'compact' — горизонтальная.
export function ConditerShowcase({ c, variant, favorite = false }: { c: Showcase; variant: 'featured' | 'compact'; favorite?: boolean }) {
  const featured = variant === 'featured';
  return (
    <article
      className={
        featured
          ? 'overflow-hidden rounded-3xl border border-line bg-card'
          : 'overflow-hidden rounded-3xl border border-line bg-card'
      }
      aria-label={`Кондитер ${c.name}`}
    >
      <div className={`flex flex-col ${featured ? 'lg:flex-row' : 'lg:flex-row'} ${featured ? '' : 'lg:items-stretch'}`}>
        {/* Первый уровень: личность мастера */}
        <div className={`relative shrink-0 ${featured ? 'lg:w-[38%]' : 'lg:w-[30%]'} min-w-0`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={c.photo ?? '/images/p-vyezd-konditer.jpg'}
            alt={featured ? `Кондитер ${c.name}` : `Кондитер ${c.name} — фото мастерской`}
            loading="lazy"
            className={`w-full object-cover ${featured ? 'aspect-[16/10] lg:aspect-[4/5] lg:h-full' : 'aspect-[16/10] lg:h-full'}`}
          />
          <div className="absolute right-3 top-3">
            <FavoriteConditerButton conditerId={c.id} initial={favorite} />
          </div>
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-4 p-5 sm:p-7">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className={`font-serif leading-tight ${featured ? 'text-2xl sm:text-3xl' : 'text-xl sm:text-2xl'}`}>
                <Link href={`/conditer/${c.id}`} className="hover:text-berry focus-visible:outline-berry">{c.name}</Link>
              </h3>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-graphite-soft">
                {c.city && (
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="size-4" aria-hidden /> {c.city}
                  </span>
                )}
                {c.spec && <span title={c.spec}>{c.spec}</span>}
              </div>
            </div>
            <RatingLine c={c} />
          </div>

          {c.bio && <p className={`text-sm leading-relaxed text-graphite-soft ${featured ? 'line-clamp-3' : 'line-clamp-2'}`}>{c.bio}</p>}

          {/* Второй уровень: коллекция изделий мастера (реальный каталог) */}
          <div className="min-w-0">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-graphite-soft">
              Коллекция мастера
            </p>
            <CollectionTile c={c} variant={variant} />
          </div>

          {/* Третий уровень: действия покупателя */}
          <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
            <Link
              href={`/catalog?conditer=${c.id}`}
              className="inline-flex items-center gap-1.5 rounded-full bg-berry px-4 py-2 text-sm font-semibold text-white transition hover:bg-berry-deep focus-visible:outline-berry"
            >
              <ShoppingBag className="size-4" aria-hidden /> Все изделия · {c.products}
            </Link>
            {c.services > 0 && (
              <Link
                href={`/catalog?type=service&conditer=${c.id}`}
                className="inline-flex items-center gap-1.5 rounded-full border border-line px-4 py-2 text-sm font-semibold text-graphite transition hover:border-berry hover:text-berry focus-visible:outline-berry"
              >
                <CalendarDays className="size-4" aria-hidden /> Услуги · {c.services}
              </Link>
            )}
            <Link
              href={`/conditer/${c.id}`}
              className="inline-flex items-center gap-1 text-sm font-semibold text-berry hover:text-berry-deep focus-visible:outline-berry"
            >
              Профиль мастера <ArrowRight className="size-4" aria-hidden />
            </Link>
          </div>
        </div>
      </div>
    </article>
  );
}
