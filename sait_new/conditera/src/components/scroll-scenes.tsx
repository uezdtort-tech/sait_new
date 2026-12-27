'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { ScrollDirector } from '@/lib/scroll/director';

/*
  Точка монтирования сценарной системы на странице: обёртка содержимого,
  прогресс-бар и один экземпляр ScrollDirector. Корректная очистка при
  размонтировании (переходы между маршрутами).
*/
export function ScrollScenes({ children }: { children: ReactNode }) {
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const director = new ScrollDirector();
    director.init(el);
    return () => director.destroy();
  }, []);

  return (
    <>
      {/* Прогресс прокрутки страницы: тонкая ягодная полоса, только transform */}
      <div
        id="page-progress"
        aria-hidden
        className="pointer-events-none fixed inset-x-0 top-0 z-[60] h-0.5 origin-left scale-x-0 bg-berry motion-reduce:hidden"
      />
      <div ref={rootRef} className="contents">
        {children}
      </div>
    </>
  );
}
