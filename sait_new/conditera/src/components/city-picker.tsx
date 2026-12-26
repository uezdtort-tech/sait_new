'use client';

// Выбор города в шапке: список — реальный справочник /api/cities,
// выбор сохраняется в localStorage и применяется фильтром (?city=slug) к витрине.
import { useEffect, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { MapPin, ChevronDown } from 'lucide-react';

const LS_KEY = 'conditera-city';

type City = { slug: string; name: string };

export function currentCityName(slug: string, cities: City[]): string {
  return cities.find((c) => c.slug === slug)?.name ?? slug;
}

export default function CityPicker() {
  const [cities, setCities] = useState<City[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState<string>('');
  const pathname = usePathname();
  const router = useRouter();
  const sp = useSearchParams();
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    fetch('/api/cities')
      .then((r) => r.json())
      .then((d: { ok?: boolean; data?: { cities?: City[] } }) => {
        if (alive && d.ok) setCities(d.data?.cities ?? []);
      })
      .catch(() => setCities([]));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const fromUrl = sp.get('city') || '';
    setActive(fromUrl || window.localStorage.getItem(LS_KEY) || '');
  }, [sp]);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const pick = (slug: string) => {
    setOpen(false);
    setActive(slug);
    try {
      if (slug) window.localStorage.setItem(LS_KEY, slug);
      else window.localStorage.removeItem(LS_KEY);
    } catch {
      /* приватный режим — фильтр без сохранения */
    }
    const next = new URLSearchParams(sp.toString());
    if (slug) next.set('city', slug);
    else next.delete('city');
    router.push(`${pathname}?${next.toString()}`);
  };

  const label = active ? cities.find((c) => c.slug === active)?.name ?? active : 'Все города';

  return (
    <div ref={boxRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex min-w-0 items-center gap-1.5 rounded-full border border-stone-300 bg-white px-2 py-1.5 sm:px-3 text-sm font-medium text-stone-700 hover:border-berry hover:text-berry"
        aria-haspopup="listbox"
        aria-expanded={open}
        title="Выбор города"
      >
        <MapPin size={15} className="text-berry" aria-hidden />
        <span className="hidden min-w-0 max-w-24 truncate xl:inline-block">{label}</span>
        <ChevronDown size={14} aria-hidden className="hidden xl:block" />
      </button>
      {open && (
        <div role="listbox" aria-label="Города" className="absolute left-0 top-full z-50 mt-1 w-56 overflow-hidden rounded-xl border border-stone-200 bg-white shadow-lg">
          <button
            type="button"
            role="option"
            aria-selected={!active}
            onClick={() => pick('')}
            className={`block w-full px-4 py-2 text-left text-sm hover:bg-cream ${!active ? 'font-semibold text-berry' : 'text-stone-700'}`}
          >
            Все города
          </button>
          {cities.map((c) => (
            <button
              key={c.slug}
              type="button"
              role="option"
              aria-selected={active === c.slug}
              onClick={() => pick(c.slug)}
              className={`block w-full px-4 py-2 text-left text-sm hover:bg-cream ${active === c.slug ? 'font-semibold text-berry' : 'text-stone-700'}`}
            >
              {c.name}
            </button>
          ))}
          {cities.length === 0 && <div className="px-4 py-3 text-sm text-stone-500">Города загружаются…</div>}
        </div>
      )}
    </div>
  );
}
