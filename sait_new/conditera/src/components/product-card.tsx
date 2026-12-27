import Link from 'next/link';
import { ShoppingCart } from 'lucide-react';
import { FavoriteButton } from '@/components/favorite-button';
import { AddToCartButton } from '@/components/add-to-cart-button';
import { ProductPhoto } from '@/components/product-photo';

export type ProductCardData = {
  productId: string;
  slug: string;
  title: string;
  priceMinor: number;
  photo: string;
  conditerName: string;
  conditerId: string;
  weightG?: number | null;
  minLeadHours?: number;
  rating?: { avg: number; count: number } | null;
  badge?: 'hit' | 'new' | null;
  favorite?: boolean;
  kind?: 'good' | 'service';
};

function formatWeight(g: number | null | undefined): string | null {
  if (!g) return null;
  return g >= 1000 ? `${(g / 1000).toFixed(1).replace('.', ',')} кг` : `${g} г`;
}

// Карточка каталога: фото с бейджем и сердцем, название, рейтинг, мета, цена,
// для услуги — бейдж «Услуга» и кнопка «Заказать» (заявка и согласование), для изделия — «В корзину».
export function ProductCard({ p }: { p: ProductCardData }) {
  const weight = formatWeight(p.weightG);
  return (
    <article className="group flex min-w-0 flex-col overflow-hidden rounded-2xl border border-line bg-card transition hover:shadow-md">
      <div className="relative min-w-0">
        <Link href={`/product/${p.slug}`} className="block overflow-hidden">
          <ProductPhoto src={p.photo} alt={p.title} className="aspect-[4/3] w-full object-cover transition group-hover:scale-[1.02]" />
        </Link>
        {p.kind === 'service' && (
          <span className="absolute left-3 top-3 rounded-full bg-berry-tint px-3 py-1 text-xs font-semibold text-berry" title="Услуга: заказ через заявку и согласование условий">
            Услуга
          </span>
        )}
        {!p.kind || p.kind !== 'service' ? p.badge && (
          <span className={`absolute left-3 top-3 rounded-full px-3 py-1 text-xs font-semibold ${p.badge === 'hit' ? 'bg-berry text-white' : 'bg-powder text-berry'}`}>
            {p.badge === 'hit' ? 'Хит' : 'Новинка'}
          </span>
        ) : p.badge === 'hit' && (
          <span className="absolute left-3 top-12 rounded-full bg-berry text-white px-3 py-1 text-xs font-semibold">Хит</span>
        )}
        <div className="absolute right-3 top-3">
          <FavoriteButton productId={p.productId} initial={p.favorite ?? false} />
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-1 p-4">
        <Link href={`/product/${p.slug}`} className="line-clamp-1 text-sm font-semibold text-graphite hover:text-berry">
          {p.title}
        </Link>
        <p className="line-clamp-1 text-xs text-warmgray">{p.conditerName}</p>
        {p.rating && p.rating.count > 0 ? (
          <p className="flex items-center gap-1 text-xs text-graphite-soft">
            <span className="text-berry" aria-hidden>★</span>
            <span className="font-semibold">{p.rating.avg.toFixed(1)}</span>
            <span className="text-warmgray">({p.rating.count})</span>
          </p>
        ) : (
          <p className="text-xs text-warmgray">Новый товар</p>
        )}
        {(weight || p.minLeadHours) && (
          <p className="text-xs text-warmgray">
            {[weight, p.minLeadHours ? `от ${p.minLeadHours} ч` : null].filter(Boolean).join(' • ')}
          </p>
        )}
        <div className="mt-auto flex items-end justify-between pt-3">
          <p className="num text-lg font-bold text-graphite">
            {p.kind === 'service' ? 'от ' : ''}{new Intl.NumberFormat('ru-RU').format(Math.round(p.priceMinor / 100))}
            <span className="ml-1 text-sm font-semibold text-warmgray">₽</span>
          </p>
        </div>
        {p.kind === 'service' ? (
          <Link href={`/product/${encodeURIComponent(p.slug)}`} className="flex w-full items-center justify-center gap-2 rounded-lg bg-berry px-4 py-2 text-sm font-medium text-white transition hover:bg-berry-deep">
            Заказать услугу
          </Link>
        ) : (
          <AddToCartButton
            product={{ productId: p.productId, slug: p.slug, title: p.title, priceMinor: p.priceMinor, conditerId: p.conditerId, conditerName: p.conditerName, photo: p.photo }}
          />
        )}
      </div>
    </article>
  );
}
