'use client';

// Переключатель цветовой схемы (палитры) + светлая/тёмная тема.
// Палитра применяется атрибутом data-scheme на <html>; выбор сохраняется в localStorage.
import { useEffect, useRef, useState } from 'react';
import { useTheme } from 'next-themes';
import { Palette, Moon, Sun } from 'lucide-react';
import { SCHEMES, SCHEME_KEY, DEFAULT_SCHEME, isScheme } from '@/lib/theme-schemes';

export function ThemeSwitcher() {
  const { theme, setTheme, resolvedTheme } = useTheme();
  const [scheme, setScheme] = useState<string>(DEFAULT_SCHEME);
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Восстановление схемы после гидрации: inline-скрипт в <head> применяет data-scheme
    // до отрисовки, но React 19 при гидрации снимает атрибуты <html>, отсутствующие в VDOM.
    // Поэтому повторно применяем сохранённый выбор здесь — без вспышки дефолтной палитры.
    const stored = localStorage.getItem(SCHEME_KEY);
    if (stored && isScheme(stored)) {
      setScheme(stored);
      document.documentElement.dataset.scheme = stored;
    }
  }, []);

  useEffect(() => {
    function onDoc(e: MouseEvent) {
      if (open && boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  function pick(slug: string) {
    setScheme(slug);
    localStorage.setItem(SCHEME_KEY, slug);
    document.documentElement.dataset.scheme = slug;
    setOpen(false);
  }

  const nextTheme = resolvedTheme === 'dark' || theme === 'dark' ? 'light' : 'dark';

  return (
    <div className="relative" ref={boxRef}>
      <div className="flex items-center gap-0.5">
        <button
          onClick={() => setTheme(nextTheme)}
          className="rounded-full p-2.5 text-graphite-soft hover:bg-powder-soft touch-target"
          title={nextTheme === 'dark' ? 'Тёмная тема' : 'Светлая тема'}
          aria-label={nextTheme === 'dark' ? 'Включить тёмную тему' : 'Включить светлую тему'}
        >
          {nextTheme === 'dark' ? <Moon className="h-5 w-5" /> : <Sun className="h-5 w-5" />}
        </button>
        <button
          onClick={() => setOpen((v) => !v)}
          className="rounded-full p-2.5 text-graphite-soft hover:bg-powder-soft touch-target"
          title="Цветовая схема"
          aria-label="Выбор цветовой схемы"
          aria-expanded={open}
        >
          <Palette className="h-5 w-5" />
          <span
            className="absolute bottom-1 right-1 h-2.5 w-2.5 rounded-full border border-white"
            style={{ background: SCHEMES.find((s) => s.slug === scheme)?.swatch }}
            aria-hidden
          />
        </button>
      </div>
      {open && (
        <div className="absolute right-0 top-full z-50 mt-1 w-64 rounded-2xl border border-line bg-card p-2 shadow-lg" role="menu" aria-label="Цветовые схемы">
          <p className="px-3 py-1.5 text-xs font-semibold text-warmgray uppercase tracking-wide">Цветовая схема</p>
          {SCHEMES.map((s) => (
            <button
              key={s.slug}
              role="menuitem"
              onClick={() => pick(s.slug)}
              className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left hover:bg-powder-soft ${scheme === s.slug ? 'bg-berry-tint' : ''}`}
            >
              <span className="h-5 w-5 shrink-0 rounded-full border border-line" style={{ background: s.swatch }} aria-hidden />
              <span className="min-w-0">
                <span className="block text-sm font-medium text-graphite">{s.title}</span>
                <span className="block text-xs text-warmgray truncate">{s.hint}</span>
              </span>
              {scheme === s.slug && <span className="ml-auto text-xs font-semibold text-berry">выбрана</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
