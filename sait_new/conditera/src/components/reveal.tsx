'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';

/*
  Появление при прокрутке (референс Habitat): блок поднимается и проявляется,
  когда входит в область просмотра. Один раз, без повторов. При
  prefers-reduced-motion или отсутствии IntersectionObserver — контент виден
  сразу, анимация не применяется (доступность §8 ТЗ).
*/
export function Reveal({ children, className = '', delay = 0 }: { children: ReactNode; className?: string; delay?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || typeof IntersectionObserver === 'undefined') { setShown(true); return; }
    const io = new IntersectionObserver(
      (entries) => {
        for (const en of entries) {
          if (en.isIntersecting) { setShown(true); io.disconnect(); break; }
        }
      },
      { threshold: 0.12, rootMargin: '0px 0px -40px 0px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      className={`${className} motion-reduce:!transform-none motion-reduce:!opacity-100 motion-reduce:!transition-none ${
        shown ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-6'
      } transition-[opacity,transform] duration-700 ease-out`}
      style={delay ? { transitionDelay: `${delay}ms` } : undefined}
    >
      {children}
    </div>
  );
}
