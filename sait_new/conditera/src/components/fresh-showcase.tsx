'use client';

import { useCallback, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, MapPin } from 'lucide-react';
import { FavoriteButton } from '@/components/favorite-button';
import { AddToCartButton } from '@/components/add-to-cart-button';
import { money } from '@/lib/money';
import type { HomeFreshWork } from '@/lib/home-data';

/*
  Многослойная витрина «Свежие работы» (принцип референса #products): все слои
  изображений и информационный блок управляются ОДНИМ состоянием idx — при
  переключении каждый слой сдвигается на соседнюю позицию (transform/opacity/scale),
  поэтому композиция движется синхронно и не может рассинхронизироваться.
  Слоты: центр, лево, право, два фоновых; позиции вне радиуса 2 скрыты.
  Управление: кнопки, стрелки клавиатуры, свайп, клик по боковому слою.
  При prefers-reduced-motion слои двигаются без анимации (motion-reduce:transition-none).
*/

type Slot = 'center' | 'right' | 'left' | 'back-right' | 'back-left' | 'hidden';

function slotFor(offset: number, n: number): Slot {
  if (offset === 0) return 'center';
  if (n <= 2) return offset === 1 ? 'right' : 'hidden';
  if (offset === 1) return 'right';
  if (offset === n - 1) return 'left';
  if (offset === 2) return 'back-right';
  if (offset === n - 2) return 'back-left';
  return 'hidden';
}

const SLOT_STYLE: Record<Slot, { left: number; top: number; scale: number; opacity: number; z: number; w: string }> = {
  center: { left: 50, top: 50, scale: 1, opacity: 1, z: 30, w: '44%' },
  right: { left: 79, top: 50, scale: 0.62, opacity: 0.92, z: 20, w: '30%' },
  left: { left: 21, top: 50, scale: 0.62, opacity: 0.92, z: 20, w: '30%' },
  'back-right': { left: 95, top: 44, scale: 0.45, opacity: 0.45, z: 10, w: '20%' },
  'back-left': { left: 5, top: 44, scale: 0.45, opacity: 0.45, z: 10, w: '20%' },
  hidden: { left: 50, top: 50, scale: 0.3, opacity: 0, z: 0, w: '20%' },
};

export function FreshShowcase({ works }: { works: HomeFreshWork[] }) {
  const n = works.length;
  const [idx, setIdx] = useState(0);
  const touchX = useRef<number | null>(null);

  const go = useCallback((dir: 1 | -1) => setIdx((v) => (v + dir + n) % n), [n]);

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'ArrowRight') { e.preventDefault(); go(1); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); }
  }
  function onPointerDown(e: React.PointerEvent) { touchX.current = e.clientX; }
  function onPointerUp(e: React.PointerEvent) {
    if (touchX.current == null) return;
    const dx = e.clientX - touchX.current;
    touchX.current = null;
    if (Math.abs(dx) > 40) go(dx < 0 ? 1 : -1);
  }

  if (n === 0) return null;
  const current = works[idx];
  if (!current) return null;

  return (
    <section
      aria-labelledby="fresh-heading"
      aria-roledescription="карусель"
      aria-label="Свежие работы мастеров"
      className="mt-14"
    >
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-berry">Только что опубликовано</p>
          <h2 id="fresh-heading" className="mt-2 font-serif text-2xl sm:text-3xl">Свежие работы мастеров</h2>
        </div>
        <div className="flex items-center gap-3">
          <span className="font-mono text-sm text-graphite-soft" aria-live="polite">{idx + 1} / {n}</span>
          <button
            type="button"
            onClick={() => go(-1)}
            aria-label="Предыдущая работа"
            className="rounded-full border border-line bg-card p-2.5 text-graphite transition hover:border-berry hover:text-berry focus-visible:outline-berry touch-target"
          >
            <ArrowLeft className="size-4.5" aria-hidden />
          </button>
          <button
            type="button"
            onClick={() => go(1)}
            aria-label="Следующая работа"
            className="rounded-full border border-line bg-card p-2.5 text-graphite transition hover:border-berry hover:text-berry focus-visible:outline-berry touch-target"
          >
            <ArrowRight className="size-4.5" aria-hidden />
          </button>
        </div>
      </div>

      <div
        className="grid grid-cols-1 gap-6 rounded-3xl border border-line bg-card p-4 sm:p-6 lg:grid-cols-[0.85fr_1.15fr] lg:gap-8 lg:p-8"
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
      >
        {/* Информационный блок текущей работы — синхронно со сценой */}
        <div className="order-2 flex min-w-0 flex-col justify-center lg:order-1" aria-live="polite">
          <div key={idx} className="animate-fresh-in motion-reduce:animate-none">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-berry">{current.isNew ? 'Новая работа' : 'Из коллекции'}</p>
            <h3 className="mt-2 font-serif text-2xl leading-tight sm:text-3xl">{current.title}</h3>
            <p className="mt-2 inline-flex items-center gap-1.5 text-sm text-graphite-soft">
              <MapPin className="size-4" aria-hidden />
              <Link href={`/conditer/${current.conditerId}`} className="font-medium text-graphite hover:text-berry focus-visible:outline-berry">
                {current.conditerName}
              </Link>
              {current.categoryTitle ? ` · ${current.categoryTitle}` : ''}
            </p>
            <p className="mt-4 font-mono text-2xl text-graphite">{money(current.priceMinor)}</p>
            <div className="mt-5 flex flex-wrap items-center gap-2.5">
              <AddToCartButton
                product={{
                  productId: current.productId,
                  slug: current.slug,
                  title: current.title,
                  priceMinor: current.priceMinor,
                  conditerId: current.conditerId,
                  conditerName: current.conditerName,
                  photo: current.photo,
                }}
                label="В корзину"
              />
              <Link
                href={`/product/${current.slug}`}
                className="inline-flex items-center gap-2 rounded-full border border-line px-5 py-2.5 text-sm font-semibold text-graphite transition hover:border-berry hover:text-berry focus-visible:outline-berry"
              >
                Открыть работу
              </Link>
              <FavoriteButton productId={current.productId} initial={current.favorite} size="page" />
            </div>
          </div>
          <p className="mt-6 text-xs text-graphite-soft lg:max-w-xs">
            Свайп или стрелки ← → переключают работы; клик по боковому слою выводит его в центр.
          </p>
        </div>

        {/* Сцена слоёв: одно состояние idx двигает все изображения (позиции в % сцены) */}
        <div
          className="relative order-1 h-[400px] select-none overflow-hidden rounded-2xl border border-line bg-milk/60 sm:h-[460px] lg:order-2 lg:h-[540px]"
          tabIndex={0}
          role="group"
          aria-label={`Работа ${idx + 1} из ${n}: ${current.title}`}
        >
          {works.map((w, i) => {
            const offset = (i - idx + n) % n;
            const slot = slotFor(offset, n);
            const st = SLOT_STYLE[slot];
            const isCenter = slot === 'center';
            return (
              <div
                key={w.productId}
                className="absolute top-1/2 transition-[left,top,transform,opacity,width] duration-500 ease-out motion-reduce:transition-none"
                style={{
                  left: `${st.left}%`,
                  top: `${st.top}%`,
                  transform: `translate(-50%, -50%) scale(${st.scale})`,
                  opacity: st.opacity,
                  width: st.w,
                  zIndex: st.z,
                  pointerEvents: isCenter ? 'auto' : slot === 'hidden' ? 'none' : 'auto',
                  visibility: slot === 'hidden' ? 'hidden' : 'visible',
                }}
              >
                <button
                  type="button"
                  onClick={() => (isCenter ? undefined : setIdx(i))}
                  tabIndex={isCenter ? 0 : -1}
                  aria-hidden={!isCenter}
                  className={`block w-full cursor-pointer overflow-hidden rounded-2xl border border-line bg-card shadow-md focus-visible:outline-berry ${isCenter ? 'shadow-xl' : ''}`}
                  aria-label={isCenter ? undefined : `${w.title} — показать в центре`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={w.photo}
                    alt={isCenter ? `${w.title} — кондитер ${w.conditerName}` : ''}
                    loading={isCenter ? 'eager' : 'lazy'}
                    draggable={false}
                    className="aspect-[3/4] w-full object-cover"
                  />
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
