'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Suspense, useState } from 'react';
import { Heart, LogOut, Search, ShoppingCart, UserRound, Sparkles, ChefHat, ShieldCheck } from 'lucide-react';
import { useCartStore } from '@/lib/cart-store';
import { apiPost } from '@/lib/api-client';
import { AuthModal } from '@/components/auth-modal';
import CityPicker from '@/components/city-picker';
import { ThemeSwitcher } from '@/components/theme-switcher';

export type HeaderItem = { slug: string; title: string; path: string };
export type HeaderUser = { name: string; roles: string[]; activeRole: string } | null;

// Шапка по референсу: лого-антиква с сердцем, активная пилюля «Каталог», поиск, иконки пользователя/избранного/корзины
export function SiteHeader({ items, user }: { items: HeaderItem[]; user: HeaderUser }) {
  const router = useRouter();
  const pathname = usePathname();
  const cartCount = useCartStore((s) => s.items.reduce((a, i) => a + i.qty, 0));
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);

  async function logout() {
    setBusy(true);
    await apiPost('/api/auth/logout', {});
    setBusy(false);
    router.push('/');
    router.refresh();
  }

  function isActive(item: HeaderItem): boolean {
    const base = item.path.split('?')[0]?.split('#')[0] ?? '/';
    if (base === '/catalog') return pathname.startsWith('/catalog') || pathname.startsWith('/product');
    return pathname.startsWith(base) && base !== '/';
  }

  return (
    <>
    <header className="sticky top-0 z-40 bg-milk/95 backdrop-blur border-b border-line">
      <div className="mx-auto flex max-w-7xl items-center gap-2 px-3 py-3 sm:gap-4 sm:px-4">
        {/* Лого: сердце + антиква + «CAKE STUDIO» */}
        <Link href="/" className="flex flex-col items-center shrink-0 leading-none" aria-label="Conditera — на главную">
          <Heart className="h-4 w-4 fill-berry text-berry -mb-0.5" aria-hidden />
          <span className="font-display text-xl font-semibold text-berry sm:text-2xl">Conditera</span>
          <span className="hidden text-[9px] font-semibold tracking-[0.35em] text-warmgray uppercase sm:block">Cake Studio</span>
        </Link>

        {/* Навигация из menu_items, активный пункт — ягодная пилюля */}
        <nav aria-label="Основная навигация" className="hidden lg:flex items-center gap-1 min-w-0">
          {items.slice(0, 7).map((m) => (
            <Link
              key={m.slug}
              href={m.path}
              className={
                isActive(m)
                  ? 'inline-flex items-center gap-1.5 rounded-full bg-berry px-4 py-2 text-sm font-semibold text-white touch-target'
                  : 'rounded-full px-3 py-2 text-sm text-graphite-soft hover:text-graphite hover:bg-powder-soft touch-target'
              }
            >
              {m.title}
            </Link>
          ))}
        </nav>

        {/* Выбор города */}
        <Suspense fallback={null}>
          <CityPicker />
        </Suspense>

        {/* Поиск */}
        <form
          role="search"
          onSubmit={(e) => { e.preventDefault(); router.push(q.trim() ? `/catalog?q=${encodeURIComponent(q.trim())}` : '/catalog'); }}
          className="hidden md:flex flex-1 max-w-64 items-center"
        >
          <div className="relative w-full">
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Поиск тортов..."
              aria-label="Поиск изделий"
              className="input-base !rounded-full pr-4 pl-10 py-2"
            />
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-warmgray" aria-hidden />
          </div>
        </form>

        <div className="ml-auto flex items-center gap-0 sm:gap-1">
          <div className="hidden sm:block"><ThemeSwitcher /></div>
          <Link href="/assistant" className="rounded-full p-2.5 text-graphite-soft hover:bg-powder-soft touch-target" title="AI-помощник" aria-label="AI-помощник">
            <Sparkles className="h-5 w-5 text-berry" />
          </Link>
          {user?.roles.some((r) => r === 'conditer' || r === 'studio') && (
            <Link href="/workshop" className="rounded-full p-2.5 text-graphite-soft hover:bg-powder-soft touch-target" title="Мастерская кондитера" aria-label="Мастерская">
              <ChefHat className="h-5 w-5" />
            </Link>
          )}
          {user?.roles.some((r) => r === 'admin' || r === 'super_admin') && (
            <Link href="/admin" className="rounded-full p-2.5 text-graphite-soft hover:bg-powder-soft touch-target" title="Панель администратора" aria-label="Админ-панель">
              <ShieldCheck className="h-5 w-5" />
            </Link>
          )}
          {user ? (
            <>
              <Link href="/cabinet" className="rounded-full p-2.5 text-graphite-soft hover:bg-powder-soft touch-target" title="Личный кабинет" aria-label="Кабинет">
                <UserRound className="h-5 w-5" />
              </Link>
              <Link href="/cabinet/favorites" className="rounded-full p-2.5 text-graphite-soft hover:bg-powder-soft touch-target" title="Избранное" aria-label="Избранное">
                <Heart className="h-5 w-5" />
              </Link>
              <Link href="/checkout" className="relative rounded-full p-2.5 text-graphite-soft hover:bg-powder-soft touch-target" title="Корзина" aria-label="Корзина">
                <ShoppingCart className="h-5 w-5" />
                {cartCount > 0 && (
                  <span className="absolute -right-0.5 -top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-berry text-[10px] font-bold text-white">{cartCount}</span>
                )}
              </Link>
              <span className="mx-1 hidden max-w-36 truncate text-sm text-graphite-soft xl:inline">{user.name}</span>
              <button onClick={logout} disabled={busy} className="rounded-full p-2.5 text-graphite-soft hover:bg-powder-soft touch-target" title="Выйти" aria-label="Выйти">
                <LogOut className="h-5 w-5" />
              </button>
            </>
          ) : (
            <>
              <Link href="/cabinet/favorites" className="rounded-full p-2.5 text-graphite-soft hover:bg-powder-soft touch-target" title="Избранное" aria-label="Избранное">
                <Heart className="h-5 w-5" />
              </Link>
              <Link href="/checkout" className="relative rounded-full p-2.5 text-graphite-soft hover:bg-powder-soft touch-target" title="Корзина" aria-label="Корзина">
                <ShoppingCart className="h-5 w-5" />
                {cartCount > 0 && (
                  <span className="absolute -right-0.5 -top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-berry text-[10px] font-bold text-white">{cartCount}</span>
                )}
              </Link>
              <button onClick={() => setAuthOpen(true)} className="btn-primary ml-1 !px-3 !py-1.5 text-xs sm:!px-4 sm:!py-2 sm:text-sm">Войти</button>
            </>
          )}
        </div>
      </div>

      {/* Мобильная строка навигации */}
      <div className="lg:hidden border-t border-line px-4 py-2 flex gap-1 overflow-x-auto">
        {items.slice(0, 7).map((m) => (
          <Link
            key={m.slug}
            href={m.path}
            className={`whitespace-nowrap rounded-full px-3 py-1.5 text-sm ${isActive(m) ? 'bg-berry text-white font-semibold' : 'text-graphite-soft hover:bg-powder-soft'}`}
          >
            {m.title}
          </Link>
        ))}
      </div>
    </header>
    {/* Модалка вне <header>: backdrop-blur шапки создаёт containing block и ломает fixed-оверлей */}
    <AuthModal open={authOpen} onClose={() => setAuthOpen(false)} />
    </>
  );
}
