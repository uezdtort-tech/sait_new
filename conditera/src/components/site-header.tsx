'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Cake, LogOut, Search, ShoppingCart, UserRound, Sparkles, MessageCircleHeart } from 'lucide-react';
import { useCartStore } from '@/lib/cart-store';
import { apiPost } from '@/lib/api-client';

export type HeaderItem = { slug: string; title: string; path: string };
export type HeaderUser = { name: string; roles: string[]; activeRole: string } | null;

const ROLE_TITLES: Record<string, string> = {
  client: 'Покупатель', conditer: 'Кондитер', admin: 'Администратор', moderator: 'Модератор',
  support: 'Поддержка', partner: 'Партнёр лояльности', studio: 'Студия',
};

export function SiteHeader({ items, user }: { items: HeaderItem[]; user: HeaderUser }) {
  const router = useRouter();
  const cartCount = useCartStore((s) => s.items.reduce((a, i) => a + i.qty, 0));
  const [busy, setBusy] = useState(false);

  async function logout() {
    setBusy(true);
    await apiPost('/api/auth/logout', {});
    setBusy(false);
    router.push('/');
    router.refresh();
  }

  return (
    <header className="sticky top-0 z-40 border-b border-cream-300 bg-cream-100/95 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3">
        <Link href="/" className="flex items-center gap-2 shrink-0">
          <Cake className="h-7 w-7 text-berry-600" aria-hidden />
          <span className="text-lg font-bold tracking-tight text-graphite-800">
            Кондитера<span className="text-berry-600">.ру</span>
          </span>
        </Link>
        <nav aria-label="Основная навигация" className="hidden md:flex md:items-center md:gap-1 flex-1 min-w-0">
          {items.slice(0, 8).map((m) => (
            <Link
              key={m.slug}
              href={m.path}
              className="rounded-lg px-3 py-2 text-sm text-graphite-600 hover:bg-cream-200 hover:text-graphite-800 touch-target"
            >
              {m.title}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-1">
          <Link href="/assistant" className="rounded-lg p-2 text-graphite-600 hover:bg-cream-200 touch-target" title="AI-помощник (голос и чат)" aria-label="AI-помощник">
            <Sparkles className="h-5 w-5 text-berry-600" />
          </Link>
          <Link href="/support" className="rounded-lg p-2 text-graphite-600 hover:bg-cream-200 touch-target" title="Чат поддержки" aria-label="Поддержка">
            <MessageCircleHeart className="h-5 w-5" />
          </Link>
          <Link href="/cabinet" className="rounded-lg p-2 text-graphite-600 hover:bg-cream-200 touch-target" title="Корзина и кабинет" aria-label="Корзина">
            <span className="relative inline-block">
              <ShoppingCart className="h-5 w-5" />
              {cartCount > 0 && (
                <span className="absolute -right-2 -top-2 rounded-full bg-berry-600 px-1.5 text-[10px] font-semibold text-white">{cartCount}</span>
              )}
            </span>
          </Link>
          {user ? (
            <div className="flex items-center gap-1">
              <Link href="/cabinet" className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-cream-200 touch-target">
                <UserRound className="h-4 w-4" />
                <span className="hidden sm:inline max-w-32 truncate">{user.name}</span>
                <span className="rounded-full bg-berry-100 px-2 py-0.5 text-[11px] text-berry-700">{ROLE_TITLES[user.activeRole] ?? user.activeRole}</span>
              </Link>
              <button onClick={logout} disabled={busy} className="rounded-lg p-2 text-graphite-600 hover:bg-cream-200 touch-target" title="Выйти" aria-label="Выйти">
                <LogOut className="h-5 w-5" />
              </button>
            </div>
          ) : (
            <Link href="/login" className="rounded-lg bg-berry-600 px-4 py-2 text-sm font-medium text-white hover:bg-berry-700 touch-target">
              Войти
            </Link>
          )}
        </div>
      </div>
      <div className="md:hidden border-t border-cream-300 px-4 py-2 flex gap-1 overflow-x-auto">
        {items.slice(0, 6).map((m) => (
          <Link key={m.slug} href={m.path} className="whitespace-nowrap rounded-lg px-3 py-1.5 text-sm text-graphite-600 hover:bg-cream-200">
            {m.title}
          </Link>
        ))}
      </div>
    </header>
  );
}

export function SearchHint() {
  return (
    <span className="inline-flex items-center gap-1 text-sm text-graphite-400">
      <Search className="h-4 w-4" />
      «торт без орехов на 12 человек к субботе»
    </span>
  );
}
