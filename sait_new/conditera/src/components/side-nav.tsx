'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Search, Users, CalendarDays, Heart, ShoppingCart, Wand2, Cake,
  Percent, Gift, BookOpen, Newspaper, CircleHelp, ChefHat, Handshake, type LucideIcon,
} from 'lucide-react';

// Боковая навигация (референс Pierre Marcolini): постоянная панель разделов на десктопе,
// группировка по задачам покупателя. Только реальные маршруты платформы (§4 ТЗ).
type SideNavItem = { href: string; label: string; icon: LucideIcon; exact?: boolean };
type SideNavGroup = { title: string; items: SideNavItem[] };

const GROUPS: SideNavGroup[] = [
  {
    title: 'Покупателям',
    items: [
      { href: '/catalog', label: 'Каталог', icon: Search, exact: true },
      { href: '/conditers', label: 'Кондитеры', icon: Users },
      { href: '/catalog?type=service', label: 'Услуги', icon: CalendarDays },
      { href: '/cabinet/favorites', label: 'Избранное', icon: Heart },
      { href: '/checkout', label: 'Корзина', icon: ShoppingCart },
    ],
  },
  {
    title: 'Создать заказ',
    items: [
      { href: '/wish', label: 'Описать желание', icon: Wand2 },
      { href: '/constructor', label: 'Конструктор торта', icon: Cake },
    ],
  },
  {
    title: 'Информация',
    items: [
      { href: '/promotions', label: 'Акции', icon: Percent },
      { href: '/gift-certificates', label: 'Подарочные сертификаты', icon: Gift },
      { href: '/recipes', label: 'Рецепты', icon: BookOpen },
      { href: '/blog', label: 'Блог', icon: Newspaper },
      { href: '/faq', label: 'Помощь', icon: CircleHelp },
    ],
  },
  {
    title: 'Профессионалам',
    items: [
      { href: '/for-confectioners', label: 'Стать кондитером', icon: ChefHat },
      { href: '/partners', label: 'Партнёрам', icon: Handshake },
    ],
  },
];

export function SideNav() {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Разделы платформы"
      className="sticky top-0 z-30 hidden h-dvh w-60 shrink-0 flex-col overflow-y-auto border-r border-line bg-milk/95 backdrop-blur lg:flex"
    >
      <nav className="flex flex-col gap-5 px-4 py-6">
        {GROUPS.map((g) => (
          <div key={g.title}>
            <p className="mb-1.5 px-2 text-[11px] font-semibold uppercase tracking-wider text-graphite-soft">{g.title}</p>
            <ul className="flex flex-col gap-0.5">
              {g.items.map((it) => {
                const path = it.href.split('?')[0] ?? it.href;
                const active = it.exact ? pathname === path : pathname.startsWith(path) && path !== '/' ? true : pathname === path;
                return (
                  <li key={it.href}>
                    <Link
                      href={it.href}
                      aria-current={active ? 'page' : undefined}
                      className={`flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm font-medium transition focus-visible:outline-berry ${
                        active ? 'bg-berry-tint text-berry' : 'text-graphite hover:bg-powder-soft'
                      }`}
                    >
                      <it.icon className="size-4.5 shrink-0" aria-hidden />
                      {it.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
    </nav>
  );
}
