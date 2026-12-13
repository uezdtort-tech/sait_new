import Link from 'next/link';
import { Clock, UserRound } from 'lucide-react';

export function ProductCard({
  slug, title, priceMinor, photo, conditerName, minLeadHours, rating,
}: {
  slug: string; title: string; priceMinor: number; photo: string; conditerName: string; minLeadHours: number; rating?: { avg: number; count: number } | null;
}) {
  return (
    <article className="group flex flex-col overflow-hidden rounded-2xl border border-cream-300 bg-cream-100 transition hover:shadow-md">
      <Link href={`/product/${slug}`} className="block overflow-hidden">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={photo} alt={title} className="aspect-[4/3] w-full object-cover transition group-hover:scale-[1.02]" loading="lazy" />
      </Link>
      <div className="flex flex-1 flex-col gap-1 p-4">
        <Link href={`/product/${slug}`} className="line-clamp-2 text-sm font-semibold text-graphite-800 hover:text-berry-600">
          {title}
        </Link>
        <p className="flex items-center gap-1 text-xs text-graphite-400">
          <UserRound className="h-3.5 w-3.5" aria-hidden /> {conditerName}
        </p>
        <p className="flex items-center gap-1 text-xs text-graphite-400">
          <Clock className="h-3.5 w-3.5" aria-hidden /> от {minLeadHours} ч
        </p>
        {rating && rating.count > 0 && (
          <p className="text-xs text-berry-600">
            ★ {rating.avg.toFixed(1)} · {rating.count} подтверждённых
          </p>
        )}
        <p className="mt-auto pt-2 text-base font-bold text-graphite-800">{moneyFmt(priceMinor)}</p>
      </div>
    </article>
  );
}

function moneyFmt(minor: number): string {
  return new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 0 }).format(minor / 100);
}
