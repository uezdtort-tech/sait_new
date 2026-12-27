'use client';

import { SlidersHorizontal } from 'lucide-react';
import { useDrawerStore } from '@/lib/drawer-store';

/*
  Кнопка «Фильтры» каталога (мобильные и компактные ширины, где серверный сайдбар
  скрыт): открывает единый Drawer фильтров с ТЕКУЩИМИ параметрами поиска и
  реальными категориями. Параметры — те же GET-параметры серверного каталога.
*/
export function CatalogFiltersButton({ params, categories }: {
  params: { q?: string; cat?: string; min?: string; max?: string; sort?: string; type?: string };
  categories: { slug: string; title: string }[];
}) {
  const toggle = useDrawerStore((s) => s.toggle);
  return (
    <button
      type="button"
      onClick={() => toggle('filters', { ...params, categories })}
      aria-haspopup="dialog"
      className="inline-flex h-[var(--control-h)] shrink-0 items-center gap-2 rounded-full border border-line bg-card px-4 text-sm font-semibold text-graphite transition hover:border-berry hover:text-berry focus-visible:outline-berry lg:hidden"
    >
      <SlidersHorizontal className="size-4.5 text-berry" aria-hidden /> Фильтры
    </button>
  );
}
