'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Heart } from 'lucide-react';

type Slide = {
  photo: string;
  heading: string;
  accent?: boolean;
  sub: string;
  cta: string;
  href: string;
};

// Hero-карусель референса: крупное фото справа, заголовок-антиква слева, ягодная CTA, точки-переключатели
export function HeroCarousel({ slides }: { slides: Slide[] }) {
  const [idx, setIdx] = useState(0);

  useEffect(() => {
    const t = setInterval(() => setIdx((i) => (i + 1) % slides.length), 6000);
    return () => clearInterval(t);
  }, [slides.length]);

  const s = slides[idx];
  if (!s) return null;

  return (
    <section className="overflow-hidden rounded-3xl bg-powder-soft" aria-roledescription="карусель" aria-label="Главные предложения">
      <div className="grid lg:grid-cols-[1fr_1.1fr]">
        <div className="flex flex-col justify-center gap-4 p-8 lg:p-12">
          <h1 className="font-display text-3xl font-semibold leading-tight text-graphite sm:text-4xl lg:text-[44px]">
            {s.heading}
            {s.accent && (
              <>
                {' '}
                <span className="inline-block align-middle">
                  <Heart className="inline h-7 w-7 fill-berry text-berry" aria-label="любовь к десертам" />
                </span>
              </>
            )}
          </h1>
          <p className="max-w-md text-graphite-soft">{s.sub}</p>
          <div className="pt-2">
            <Link href={s.href} className="btn-primary">{s.cta} <span aria-hidden>→</span></Link>
          </div>
          <div className="mt-4 flex gap-2" role="tablist" aria-label="Слайды">
            {slides.map((_, i) => (
              <button
                key={i}
                role="tab"
                aria-selected={i === idx}
                aria-label={`Слайд ${i + 1}`}
                onClick={() => setIdx(i)}
                className={`h-2.5 w-2.5 rounded-full transition ${i === idx ? 'bg-berry' : 'bg-powder hover:bg-berry/50'}`}
              />
            ))}
          </div>
        </div>
        <div className="relative min-h-64">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={s.photo} alt="" className="absolute inset-0 h-full w-full object-cover" />
          <div className="absolute inset-y-0 left-0 hidden w-24 bg-gradient-to-r from-powder-soft to-transparent lg:block" aria-hidden />
        </div>
      </div>
    </section>
  );
}
