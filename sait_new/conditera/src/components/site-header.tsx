'use client';

/*
  Компактный Header публичной части (ТЗ §4.1–4.2) — постоянное боковое меню
  публичных страниц убрано, контекстные действия раскрываются через Dropdown
  и Drawer (единый drawer-store). Геометрия — общие токены --control-h/--nav-item-h.

  Dropdown Menu (§4.2): раскрытие кликом и наведением (desktop), закрытие по Escape,
  клику вне и выбору пункта, клавиатурная навигация (ArrowDown/ArrowUp), aria-expanded;
  абсолютное позиционирование — без скачков высоты шапки.
*/
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
import {
  Search, Heart, ShoppingCart, UserRound, LogOut, Sparkles, ChefHat,
  ShieldCheck, ChevronDown, Menu, Wand2, Store, Handshake, type LucideIcon,
} from 'lucide-react';
import { useCartStore } from '@/lib/cart-store';
import { useDrawerStore } from '@/lib/drawer-store';
import { apiPost } from '@/lib/api-client';
import { AuthModal } from '@/components/auth-modal';
import CityPicker from '@/components/city-picker';
import { ThemeSwitcher } from '@/components/theme-switcher';
import { BrandLogo } from '@/components/brand-logo';

export type HeaderItem = { slug: string; title: string; path: string };
export type HeaderUser = { name: string; roles: string[]; activeRole: string } | null;
export type HeaderCategory = { slug: string; title: string };

/* Единый Dropdown шапки: одна открытая панель за раз (локальное состояние компонента) */
function HeaderDropdown({ label, items, activePath, match }: {
  label: string;
  items: { href: string; label: string; icon?: LucideIcon }[];
  activePath?: string;
  match?: (pathname: string) => boolean;
}) {
  const [open, setOpen] = useState(false);
  const hoverTimer = useRef<number | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const pathname = usePathname();

  useEffect(() => { setOpen(false); }, [pathname]); // переход закрывает панель
  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) { if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false); }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') { setOpen(false); btnRef.current?.focus(); return; }
      const all = [...rootRef.current!.querySelectorAll<HTMLAnchorElement>('[role="menuitem"]')];
      if (!all.length) return;
      const idx = all.indexOf(document.activeElement as HTMLAnchorElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); (all[idx + 1] ?? all[0])?.focus(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); (all[idx - 1] ?? all[all.length - 1])?.focus(); }
    }
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const isActive = Boolean(
    activePath && (pathname.startsWith(activePath) || pathname.startsWith('/product')) ||
    (match?.(pathname)) ||
    items.some((i) => pathname === i.href.split('?')[0])
  );

  return (
    <div
      ref={rootRef}
      className="relative"
      onMouseEnter={() => { if (hoverTimer.current === null) hoverTimer.current = window.setTimeout(() => setOpen(true), 110); }}
      onMouseLeave={() => { if (hoverTimer.current !== null) { window.clearTimeout(hoverTimer.current); hoverTimer.current = null; } setOpen(false); }}
    >
      <button
        ref={btnRef}
        type="button"
        /* Клик всегда открывает: hover мог открыть панель раньше, toggle по клику
           давал «мгновенное закрытие» при задержке между mouseenter и click (§4.2) */
        onClick={() => setOpen(true)}
        onMouseEnter={() => setOpen(true)}
        aria-expanded={open}
        aria-haspopup="menu"
        className={`inline-flex h-[var(--control-h)] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-sm font-semibold transition focus-visible:outline-berry ${
          open || isActive ? 'bg-berry-tint text-berry' : 'text-graphite hover:bg-powder-soft'
        }`}
      >
        {label}
        <ChevronDown className={`size-3.5 transition ${open ? 'rotate-180' : ''} motion-reduce:transition-none`} aria-hidden />
      </button>
      {open && (
        <div
          role="menu"
          aria-label={label}
          className="absolute left-0 top-[calc(100%+6px)] z-50 w-72 rounded-2xl border border-line bg-card p-2 shadow-xl animate-[fade-in_.16s_ease-out] motion-reduce:animate-none"
        >
          {items.map((it) => (
            <Link
              key={it.href}
              role="menuitem"
              href={it.href}
              onClick={() => setOpen(false)}
              className="flex h-[var(--nav-item-h)] items-center gap-2.5 rounded-xl px-3 text-sm font-medium text-graphite transition hover:bg-powder-soft hover:text-berry focus-visible:bg-berry-tint focus-visible:text-berry focus-visible:outline-berry"
            >
              {it.icon && <it.icon className="size-4.5 shrink-0 text-berry" aria-hidden />}
              <span className="min-w-0 truncate">{it.label}</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

export function SiteHeader({ items, user, categories, infoItems }: {
  items: HeaderItem[];
  user: HeaderUser;
  categories: HeaderCategory[];
  infoItems: { title: string; path: string }[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const cartCount = useCartStore((s) => s.items.reduce((a, i) => a + i.qty, 0));
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const toggleDrawer = useDrawerStore((s) => s.toggle);

  const bySlug = new Map(items.map((i) => [i.slug, i]));
  const isPro = user?.roles.some((r) => ['conditer', 'studio', 'admin', 'super_admin'].includes(r)) ?? false;
  const isAdmin = user?.roles.some((r) => r === 'admin' || r === 'super_admin') ?? false;
  const wish = bySlug.get('menu-wish');

  async function submitSearch(e: React.FormEvent) {
    e.preventDefault();
    router.push(q.trim() ? `/catalog?q=${encodeURIComponent(q.trim())}` : '/catalog');
  }

  async function logout() {
    setBusy(true);
    await apiPost('/api/auth/logout', {});
    setBusy(false);
    router.push('/');
    router.refresh();
  }

  const catalogActive = pathname.startsWith('/catalog') || pathname.startsWith('/product');

  const pill = (active: boolean) =>
    `inline-flex h-[var(--control-h)] shrink-0 items-center whitespace-nowrap rounded-full px-3.5 text-sm font-semibold transition focus-visible:outline-berry ${
      active ? 'bg-berry-tint text-berry' : 'text-graphite hover:bg-powder-soft'
    }`;

  return (
    <>
      <header className="sticky top-0 z-40 w-full border-b border-line bg-milk/95 backdrop-blur supports-[backdrop-filter]:bg-milk/80 overflow-x-clip">
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-1.5 px-2 sm:gap-2 sm:px-4">
          <BrandLogo as="link" variant="light" tagline="adaptive" className="shrink-0" />

          {/* Основная навигация (desktop): dropdown Каталог + прямые ссылки + dropdown Профессионалам */}
          <nav aria-label="Основная навигация" className="ml-2 hidden min-w-0 items-center gap-0.5 lg:flex">
            <HeaderDropdown
              label="Каталог"
              activePath="/catalog"
              match={() => catalogActive}
              items={categories.map((c) => ({ href: `/catalog?cat=${c.slug}`, label: c.title }))}
            />
            <Link href="/conditers" aria-current={pathname === '/conditers' ? 'page' : undefined} className={pill(pathname === '/conditers')}>
              Кондитеры и мастерские
            </Link>
            <Link href="/catalog?type=service" className={pill(false)}>
              Услуги
            </Link>
            <HeaderDropdown
              label="Профессионалам"
              items={[
                { href: '/for-confectioners', label: 'Стать кондитером', icon: ChefHat },
                { href: '/partners', label: 'Партнёрам', icon: Handshake },
                ...(isPro ? [{ href: '/workshop', label: 'Мастерская', icon: Store }] : []),
                ...(isAdmin ? [{ href: '/admin', label: 'Управление платформой', icon: ShieldCheck }] : []),
              ]}
            />
            <HeaderDropdown
              label="Информация"
              items={infoItems.map((i) => ({ href: i.path, label: i.title }))}
            />
          </nav>

          {/* Центр: город и поиск (поиск виден на xl+, иначе — в навигационном Drawer/каталоге) */}
          <div className="flex min-w-0 flex-1 items-center justify-center gap-2 overflow-hidden">
            <Suspense fallback={null}>
              <CityPicker />
            </Suspense>
            <form role="search" onSubmit={submitSearch} className="hidden w-36 shrink-0 xl:block 2xl:w-52">
              <label className="sr-only" htmlFor="site-search">Поиск изделий</label>
              <div className="relative w-full">
                <input
                  id="site-search"
                  type="search"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Поиск…"
                  className="input-base !rounded-full pr-4 pl-10 py-2 [&::-webkit-search-cancel-button]:hidden"
                />
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-warmgray" aria-hidden />
              </div>
            </form>
          </div>

          {/* Правый блок: темы, AI, избранное, корзина (Drawer), профиль (Drawer/вход), CTA */}
          <div className="ml-auto flex shrink-0 items-center gap-0 sm:gap-1">
            <ThemeSwitcher />
            <Link href="/assistant" className="hidden sm:inline-flex rounded-full p-2 text-graphite-soft hover:bg-powder-soft touch-target" title="AI-помощник" aria-label="AI-помощник">
              <Sparkles className="size-5 text-berry" aria-hidden />
            </Link>
            <Link href="/cabinet/favorites" className="hidden sm:inline-flex rounded-full p-2 text-graphite-soft hover:bg-powder-soft touch-target" title="Избранное" aria-label="Избранное">
              <Heart className="size-5" aria-hidden />
            </Link>
            <button
              type="button"
              onClick={() => toggleDrawer('cart')}
              aria-label={`Корзина${cartCount ? `, товаров: ${cartCount}` : ''}`}
              aria-haspopup="dialog"
              className="relative rounded-full p-2 text-graphite-soft transition hover:bg-powder-soft hover:text-berry touch-target focus-visible:outline-berry"
            >
              <ShoppingCart className="size-5" aria-hidden />
              {cartCount > 0 && (
                <span className="absolute -right-0.5 -top-0.5 flex size-5 items-center justify-center rounded-full bg-berry text-[10px] font-bold text-white">{cartCount}</span>
              )}
            </button>

            {user ? (
              <>
                <button
                  type="button"
                  onClick={() => toggleDrawer('profile')}
                  aria-label={`Профиль: ${user.name}`}
                  aria-haspopup="dialog"
                  className="rounded-full p-2 text-graphite-soft transition hover:bg-powder-soft hover:text-berry touch-target focus-visible:outline-berry"
                >
                  <UserRound className="size-5" aria-hidden />
                </button>
                <button onClick={logout} disabled={busy} className="hidden rounded-full p-2 text-graphite-soft hover:bg-powder-soft touch-target sm:block" title="Выйти" aria-label="Выйти">
                  <LogOut className="size-5" aria-hidden />
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => toggleDrawer('profile')}
                  aria-label="Профиль и вход"
                  aria-haspopup="dialog"
                  className="rounded-full p-2 text-graphite-soft transition hover:bg-powder-soft hover:text-berry touch-target focus-visible:outline-berry"
                >
                  <UserRound className="size-5" aria-hidden />
                </button>
                <button onClick={() => setAuthOpen(true)} className="btn-primary !px-3 !py-1.5 text-xs sm:!px-4 sm:!py-2 sm:text-sm">Войти</button>
              </>
            )}

            {wish && (
              <Link href="/wish" className="hidden h-[var(--control-h)] items-center gap-2 rounded-full bg-berry px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-berry-deep focus-visible:outline-berry md:inline-flex">
                <Wand2 className="size-4" aria-hidden /> {wish.title}
              </Link>
            )}

            {/* Бургер: навигационный Drawer (мобильный и компактный desktop) */}
            <button
              type="button"
              onClick={() => toggleDrawer('nav')}
              aria-label="Открыть меню"
              aria-haspopup="dialog"
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-line bg-card text-graphite touch-target transition hover:text-berry focus-visible:outline-berry lg:hidden"
            >
              <Menu className="size-5" aria-hidden />
            </button>
          </div>
        </div>

        {/* Мобильная строка: главное действие «Описать желание» всегда под рукой */}
        {wish && (
          <div className="border-t border-line px-3 py-2 lg:hidden">
            <Link
              href="/wish"
              className={`flex h-10 w-full items-center justify-center gap-2 rounded-xl px-3 text-sm font-semibold touch-target ${pathname.startsWith('/wish') ? 'bg-berry text-white' : 'bg-berry-tint text-berry-deep'}`}
            >
              <Wand2 className="mr-1.5 inline size-4" aria-hidden /> {wish.title}
            </Link>
          </div>
        )}
      </header>
      {/* Модалка вне <header>: backdrop-blur шапки создаёт containing block и ломает fixed-оверлей */}
      <AuthModal open={authOpen} onClose={() => setAuthOpen(false)} />
      {busy && <span className="sr-only">Выполняется выход</span>}
    </>
  );
}
