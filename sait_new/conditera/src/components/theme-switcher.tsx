'use client';

// Единый пункт «Внешний вид»: светлая/тёмная тема + цветовые схемы в одном меню.
// Два независимых источника настроек сохранены как были:
//  — тема: next-themes (setTheme, класс на <html>, localStorage next-themes);
//  — схема: data-scheme на <html> + conditera-scheme в localStorage.
// Смешивания нет: разделы меню меняют каждый свой источник и никак не влияют друг на друга.
import { useEffect, useRef, useState } from 'react';
import { useTheme } from 'next-themes';
import { Palette, Moon, Sun, Check } from 'lucide-react';
import { SCHEMES, SCHEME_KEY, DEFAULT_SCHEME, isScheme } from '@/lib/theme-schemes';

export function ThemeSwitcher() {
  const { theme, setTheme, resolvedTheme } = useTheme();
  const [scheme, setScheme] = useState<string>(DEFAULT_SCHEME);
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);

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
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setOpen(false);
        btnRef.current?.focus(); // фокус возвращается на триггер — предсказуемое закрытие
      }
    }
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  function pick(slug: string) {
    setScheme(slug);
    localStorage.setItem(SCHEME_KEY, slug);
    document.documentElement.dataset.scheme = slug;
    setOpen(false);
    btnRef.current?.focus();
  }

  const isDark = resolvedTheme === 'dark' || theme === 'dark';

  return (
    <div className="relative" ref={boxRef}>
      <button
        ref={btnRef}
        onClick={() => setOpen((v) => !v)}
        className="flex items-center rounded-full p-2.5 text-graphite-soft hover:bg-powder-soft touch-target"
        title="Внешний вид: тема и цветовая схема"
        aria-label="Внешний вид: тема и цветовая схема"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <Palette className="h-5 w-5" aria-hidden />
        {/* индикатор активной темы: точка-полумесяц тёмная/светлая под палитрой */}
        <span className={`absolute bottom-1 right-1 h-2.5 w-2.5 rounded-full border border-white ${isDark ? 'bg-graphite' : 'bg-amber-300'}`} aria-hidden />
      </button>
      {open && (
        <div className="absolute right-0 top-full z-50 mt-1 w-72 rounded-2xl border border-line bg-card p-2 shadow-lg" role="menu" aria-label="Настройки оформления">
          {/* Тема: light/dark через next-themes; системы нет (enableSystem=false) — не создаём вторую настройку */}
          <p className="px-3 pb-1 pt-1.5 text-xs font-semibold uppercase tracking-wide text-warmgray">Тема</p>
          <div className="mb-1 grid grid-cols-2 gap-1 px-1">
            <button
              type="button"
              role="menuitemradio"
              aria-checked={!isDark}
              onClick={() => setTheme('light')}
              className={`flex items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-medium hover:bg-powder-soft ${!isDark ? 'bg-berry-tint text-berry-deep' : 'text-graphite-soft'}`}
            >
              <Sun className="h-4 w-4" aria-hidden /> Светлая
              {!isDark && <Check className="h-3.5 w-3.5" aria-hidden />}
            </button>
            <button
              type="button"
              role="menuitemradio"
              aria-checked={isDark}
              onClick={() => setTheme('dark')}
              className={`flex items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-medium hover:bg-powder-soft ${isDark ? 'bg-berry-tint text-berry-deep' : 'text-graphite-soft'}`}
            >
              <Moon className="h-4 w-4" aria-hidden /> Тёмная
              {isDark && <Check className="h-3.5 w-3.5" aria-hidden />}
            </button>
          </div>
          <p className="px-3 pb-1 pt-1.5 text-xs font-semibold uppercase tracking-wide text-warmgray">Цветовая схема</p>
          {SCHEMES.map((s) => (
            <button
              key={s.slug}
              type="button"
              role="menuitemradio"
              aria-checked={scheme === s.slug}
              onClick={() => pick(s.slug)}
              className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left hover:bg-powder-soft ${scheme === s.slug ? 'bg-berry-tint' : ''}`}
            >
              <span className="h-5 w-5 shrink-0 rounded-full border border-line" style={{ background: s.swatch }} aria-hidden />
              <span className="min-w-0">
                <span className="block text-sm font-medium text-graphite">{s.title}</span>
                <span className="block text-xs text-warmgray truncate">{s.hint}</span>
              </span>
              {scheme === s.slug && <Check className="ml-auto h-4 w-4 text-berry" aria-hidden />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
