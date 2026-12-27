'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  Search, Users, CalendarDays, Heart, ShoppingCart, Wand2, Cake,
  Percent, Gift, BookOpen, Newspaper, CircleHelp, ChefHat, Handshake,
  UserRound, Bell, ClipboardList, ShieldCheck, ChevronDown, type LucideIcon,
} from 'lucide-react';

/*
  Единая публичная боковая навигация (референс Pierre Marcolini): постоянная панель
  разделов на десктопе, группировка по задачам. Только реальные маршруты платформы.
  §4 ТЗ: дубли устранены — главный CTA «Описать желание» живёт в hero и мобильной
  шапке; здесь это навигационный пункт группы «Создать заказ». Группы сворачиваются
  (состояние в localStorage), у авторизованных появляется персональная группа
  «Моё пространство» по ролям (навигация; права проверяются сервером на маршрутах).
*/
export type SideNavItem = { href: string; label: string; icon: LucideIcon; exact?: boolean };
export type SideNavUser = { roles: string[] } | null;
type SideNavGroup = { title: string; items: SideNavItem[] };

const GROUPS: SideNavGroup[] = [
  {
    title: 'Покупателям',
    items: [
      { href: '/catalog', label: 'Каталог', icon: Search, exact: true },
      { href: '/conditers', label: 'Кондитеры', icon: Users },
      { href: '/catalog?type=service', label: 'Услуги', icon: CalendarDays },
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
      { href: '/gift-certificates', label: 'Сертификаты', icon: Gift },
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

// Персональная группа: только реальные разделы; для исполнителей — мастерская,
// для администраторов — панель (серверный guard на каждом маршруте — уже есть).
function personalGroups(roles: string[]): SideNavGroup[] {
  const isPro = roles.some((r) => ['conditer', 'studio', 'admin', 'super_admin'].includes(r));
  const isAdmin = roles.some((r) => r === 'admin' || r === 'super_admin');
  const groups: SideNavGroup[] = [];
  if (isAdmin) {
    groups.push({ title: 'Управление', items: [{ href: '/admin', label: 'Админ-панель', icon: ShieldCheck }] });
  }
  if (isPro) {
    groups.push({ title: 'Исполнение', items: [{ href: '/workshop', label: 'Мастерская', icon: ChefHat }] });
  }
  groups.push({
    title: 'Моё пространство',
    items: [
      { href: '/cabinet', label: 'Кабинет и заказы', icon: ClipboardList, exact: true },
      { href: '/cabinet/favorites', label: 'Избранное', icon: Heart },
      { href: '/cabinet/notifications', label: 'Уведомления', icon: Bell },
      { href: '/cabinet/profile', label: 'Профиль', icon: UserRound },
    ],
  });
  return groups;
}

const FOLD_KEY = 'conditera-sidenav-folded';

export function SideNav({ user }: { user?: SideNavUser }) {
  const pathname = usePathname();
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const [ready, setReady] = useState(false);

  // Восстановление свёрнутых групп после гидратации (без вспышки: до ready все открыты)
  useEffect(() => {
    try {
      const raw = localStorage.getItem(FOLD_KEY);
      if (raw) setFolded(JSON.parse(raw) as Record<string, boolean>);
    } catch { /* приватный режим — просто без восстановления */ }
    setReady(true);
  }, []);

  function toggle(title: string) {
    setFolded((prev) => {
      const next = { ...prev, [title]: !prev[title] };
      try { localStorage.setItem(FOLD_KEY, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  }

  const groups = user?.roles.length ? [...GROUPS.slice(0, 2), ...personalGroups(user.roles), ...GROUPS.slice(2)] : GROUPS;

  return (
    <nav
      aria-label="Разделы платформы"
      className="sticky top-0 z-30 hidden h-dvh w-60 shrink-0 flex-col overflow-y-auto border-r border-line bg-milk/95 backdrop-blur lg:flex"
    >
      <div className="flex flex-col gap-5 px-4 py-6">
        {groups.map((g) => {
          const isFolded = ready && folded[g.title] === true;
          const groupActive = g.items.some((it) => {
            const path = it.href.split('?')[0] ?? it.href;
            return it.exact ? pathname === path : pathname.startsWith(path);
          });
          return (
            <div key={g.title}>
              <button
                type="button"
                onClick={() => toggle(g.title)}
                aria-expanded={!isFolded}
                className={`flex w-full items-center justify-between rounded-xl px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wider transition focus-visible:outline-berry ${
                  groupActive ? 'text-berry' : 'text-graphite-soft hover:text-graphite'
                }`}
              >
                {g.title}
                <ChevronDown className={`size-3.5 transition ${isFolded ? '-rotate-90' : ''} motion-reduce:transition-none`} aria-hidden />
              </button>
              {!isFolded && (
                <ul className="mt-1 flex flex-col gap-1">
                  {g.items.map((it) => {
                    const path = it.href.split('?')[0] ?? it.href;
                    const active = it.exact ? pathname === path : pathname.startsWith(path);
                    return (
                      <li key={it.href}>
                        <Link
                          href={it.href}
                          aria-current={active ? 'page' : undefined}
                          className={`flex h-10 items-center gap-2.5 rounded-xl px-3 text-sm font-medium transition focus-visible:outline-berry ${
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
              )}
            </div>
          );
        })}
      </div>
    </nav>
  );
}
