'use client';

// Галерея изделия: главное фото = первое загруженное, остальные ниже в уменьшенном виде.
// Клик по миниатюре подгружает её вместо основной. Максимум 10 фото.
import { useState } from 'react';

type Photo = { url: string; alt?: string };

export function ProductGallery({ photos, title }: { photos: Photo[]; title: string }) {
  const [active, setActive] = useState(0);
  const list = photos.slice(0, 10);
  const main = list[Math.min(active, list.length - 1)];

  return (
    <div>
      <div className="overflow-hidden rounded-3xl border border-line bg-card">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={main?.url} alt={main?.alt ?? title} className="aspect-square w-full object-cover" />
      </div>
      {list.length > 1 && (
        <div className="mt-3 flex flex-wrap gap-3" role="listbox" aria-label="Фото товара">
          {list.map((ph, i) => (
            <button
              key={`${ph.url}-${i}`}
              type="button"
              role="option"
              aria-selected={i === active}
              aria-label={`Фото ${i + 1}: ${ph.alt ?? title}`}
              onClick={() => setActive(i)}
              className={`relative h-20 w-20 overflow-hidden rounded-xl border transition hover:opacity-90 ${
                i === active ? 'border-berry ring-2 ring-berry/30' : 'border-line'
              }`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={ph.url} alt="" className="h-full w-full object-cover" />
              {i === 0 && active !== 0 && (
                <span className="absolute bottom-0 left-0 right-0 bg-berry/80 py-0.5 text-[10px] font-medium text-white">главное</span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
