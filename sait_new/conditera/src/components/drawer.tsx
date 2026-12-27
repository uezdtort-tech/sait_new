'use client';

/*
  Универсальная выдвижная панель (Drawer) — единый механизм для всех панелей:
  навигация, профиль, корзина, фильтры. Требования ТЗ §4.4:
  - transform-анимация (без reflow), затемнение фона;
  - блокировка фоновой прокрутки только при открытой панели, восстановление при закрытии;
  - закрытие по Escape, по клику на затемнение, явной кнопкой;
  - перенос фокуса внутрь и возврат к открывшему элементу;
  - aria-modal, label; одна активная панель (drawer-store);
  - обработчики навешиваются на время открытого состояния и снимаются при закрытии
    (не накапливаются при повторных открытиях).
*/
import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useDrawerStore } from '@/lib/drawer-store';

export function Drawer({ label, side = 'right', openPanel, children }: {
  label: string;
  side?: 'right' | 'left';
  // Панель монтируется, только когда открыта именно она (одна активная — drawer-store)
  openPanel: boolean;
  children: ReactNode;
}) {
  const open = useDrawerStore((s) => s.open);
  const close = useDrawerStore((s) => s.close);
  const panelRef = useRef<HTMLDivElement>(null);
  const lastTrigger = useRef<HTMLElement | null>(null);

  const isOpen = open !== null && openPanel;

  // Блокировка фоновой прокрутки строго на время открытой панели
  useEffect(() => {
    if (!isOpen) return;
    const prev = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    return () => { document.documentElement.style.overflow = prev; };
  }, [isOpen]);

  // Фокус, Escape, клик вне; очистка при закрытии/размонтировании
  useEffect(() => {
    if (!isOpen) return;
    lastTrigger.current = document.activeElement as HTMLElement;
    const panel = panelRef.current;
    panel?.focus({ preventScroll: true });
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') { e.stopPropagation(); close(); return; }
      if (e.key === 'Tab' && panelRef.current) {
        // Простой цикл фокуса внутри панели
        const els = panelRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])'
        );
        if (!els.length) return;
        const first = els[0]!;
        const last = els[els.length - 1]!;
        if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        else if (e.shiftKey && (document.activeElement === first || document.activeElement === panelRef.current)) { e.preventDefault(); last.focus(); }
      }
    }
    function onPointer(e: PointerEvent) {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) close();
    }
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onPointer);
      lastTrigger.current?.focus?.({ preventScroll: true });
    };
  }, [isOpen, close]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[70]">
      <div aria-hidden className="absolute inset-0 bg-black/40 animate-[fade-in_.2s_ease-out] motion-reduce:animate-none" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        className={`absolute inset-y-0 ${side === 'right' ? 'right-0' : 'left-0'} flex w-full max-w-[420px] flex-col bg-milk shadow-2xl outline-none ${
          side === 'right' ? 'animate-[slide-in-right_.28s_cubic-bezier(0.22,1,0.36,1)]' : 'animate-[slide-in-left_.28s_cubic-bezier(0.22,1,0.36,1)]'
        } motion-reduce:animate-none sm:rounded-l-3xl rounded-none max-[420px]:max-w-full`}
      >
        <button
          type="button"
          onClick={close}
          aria-label="Закрыть панель"
          className="absolute right-3 top-3 z-10 rounded-full bg-card p-2 text-graphite-soft shadow-sm transition hover:text-berry focus-visible:outline-berry"
        >
          <X className="size-5" aria-hidden />
        </button>
        <div className="flex-1 overflow-y-auto overscroll-contain pt-14 pb-6 safe-b">
          {children}
        </div>
      </div>
    </div>
  );
}
