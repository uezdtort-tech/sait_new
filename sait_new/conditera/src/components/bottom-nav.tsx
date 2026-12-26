'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Home, Search, Wand2, Heart, ShoppingCart, type LucideIcon } from 'lucide-react';
import { useCartStore } from '@/lib/cart-store';

// Нижняя навигация быстрых действий (§4 ТЗ): постоянная компактная панель на мобильных,
// удобная для управления одной рукой (5 целей в пределах большого пальца).
// На десктопе не показывается: там постоянная боковая панель и верхняя шапка.
type BottomItem = { href: string; label: string; icon: LucideIcon };

const ITEMS: BottomItem[] = [
  { href: '/', label: 'Главная', icon: Home },
  { href: '/catalog', label: 'Каталог', icon: Search },
  { href: '/wish', label: 'Желание', icon: Wand2 },
  { href: '/cabinet/favorites', label: 'Избранное', icon: Heart },
  { href: '/checkout', label: 'Корзина', icon: ShoppingCart },
];

export function BottomNav() {
  const pathname = usePathname();
  const cartCount = useCartStore((s) => s.items.reduce((a, i) => a + i.qty, 0));
  return (
    <nav
      aria-label="Быстрые действия"
      className="fixed inset-x-0 bottom-0 z-50 border-t border-line bg-milk/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
    >
      <ul className="mx-auto grid max-w-md grid-cols-5">
        {ITEMS.map((it) => {
          const active = it.href === '/' ? pathname === '/' : pathname.startsWith(it.href);
          const badge = it.href === '/checkout' && cartCount > 0 ? cartCount : null;
          return (
            <li key={it.href}>
              <Link
                href={it.href}
                aria-current={active ? 'page' : undefined}
                className={`relative flex min-h-[56px] flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[11px] font-medium transition focus-visible:outline-berry ${
                  active ? 'text-berry' : 'text-graphite-soft'
                }`}
              >
                <span className="relative">
                  <it.icon className="size-5" aria-hidden />
                  {badge != null && (
                    <span className="absolute -right-2 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-berry px-1 text-[10px] font-bold text-white">
                      {badge}
                    </span>
                  )}
                </span>
                {it.label}
                {active && <span className="absolute inset-x-4 top-0 h-0.5 rounded-full bg-berry" aria-hidden />}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
