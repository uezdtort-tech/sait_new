'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  Home, ClipboardList, Gift, Heart, Bell, UserRound, ShoppingCart, Wand2, Cake,
  ChefHat, FolderOpen, Store, LifeBuoy, ShieldCheck, Activity, PanelLeftClose,
  PanelLeftOpen, CalendarDays, Package, Boxes, type LucideIcon,
} from 'lucide-react';

/*
  Общая оболочка рабочих пространств (референс Baselane): боковая панель разделов
  (сворачивается до иконок), верхняя панель с заголовком и переключателем пространств,
  центральная рабочая область. Пункты навигации — только реальные маршруты; права
  проверяются серверно на каждом маршруте (guard в page.tsx) — скрытие пункта не
  является защитой доступа. Мобильный: чипы-разделы в один горизонтальный ряд.
*/

export type WorkspaceSpace = 'buyer' | 'conditer' | 'studio' | 'admin';
type IconKey = 'home' | 'orders' | 'wishes' | 'favorites' | 'bell' | 'profile' | 'cart' | 'wish' | 'cake' | 'workshop' | 'projects' | 'catalog' | 'storefront' | 'support' | 'admin' | 'health' | 'production' | 'ingredients' | 'warehouse';

const ICONS: Record<IconKey, LucideIcon> = {
  home: Home, orders: ClipboardList, wishes: Gift, favorites: Heart, bell: Bell, profile: UserRound,
  cart: ShoppingCart, wish: Wand2, cake: Cake, workshop: ChefHat, projects: FolderOpen,
  catalog: Store, storefront: Store, support: LifeBuoy, admin: ShieldCheck, health: Activity,
  production: CalendarDays, ingredients: Package, warehouse: Boxes,
};

type Item = { href: string; label: string; icon: IconKey; exact?: boolean };
type SpaceDef = { title: string; short: string; items: Item[] };

const SPACES: Record<WorkspaceSpace, SpaceDef> = {
  buyer: {
    title: 'Пространство покупателя',
    short: 'Покупатель',
    items: [
      { href: '/cabinet', label: 'Обзор и заказы', icon: 'orders', exact: true },
      { href: '/cabinet/wishes', label: 'Мои желания', icon: 'wishes' },
      { href: '/cabinet/favorites', label: 'Избранное', icon: 'favorites' },
      { href: '/cabinet/notifications', label: 'Уведомления', icon: 'bell' },
      { href: '/cabinet/profile', label: 'Профиль', icon: 'profile' },
      { href: '/checkout', label: 'Корзина', icon: 'cart' },
      { href: '/wish', label: 'Описать желание', icon: 'wish' },
      { href: '/constructor', label: 'Конструктор', icon: 'cake' },
      { href: '/support', label: 'Поддержка', icon: 'support' },
    ],
  },
  // Частный кондитер и мастерская: реальные сущности совпадают (витрина, заказы,
  // заявки, каталог, профиль); пространство мастерской — расширенный набор.
  conditer: {
    title: 'Мастерская кондитера',
    short: 'Кондитер',
    items: [
      { href: '/workshop', label: 'Обзор и входящие', icon: 'workshop', exact: true },
      { href: '/workshop/production', label: 'Производство', icon: 'production' },
      { href: '/workshop/ingredients', label: 'Ингредиенты', icon: 'ingredients' },
      { href: '/workshop/warehouse', label: 'Склад и закупки', icon: 'warehouse' },
      { href: '/my-projects', label: 'Мои проекты', icon: 'projects' },
      { href: '/cabinet/catalog', label: 'Товары и услуги', icon: 'catalog' },
      { href: '/cabinet', label: 'Финансы и заказы', icon: 'orders' },
      { href: '/cabinet/notifications', label: 'Уведомления', icon: 'bell' },
      { href: '/cabinet/profile', label: 'Профиль', icon: 'profile' },
    ],
  },
  studio: {
    title: 'Рабочее пространство мастерской',
    short: 'Мастерская',
    items: [
      { href: '/workshop', label: 'Обзор и заказы', icon: 'workshop', exact: true },
      { href: '/workshop/production', label: 'Производственный план', icon: 'production' },
      { href: '/workshop/ingredients', label: 'Номенклатура', icon: 'ingredients' },
      { href: '/workshop/warehouse', label: 'Склад и закупки', icon: 'warehouse' },
      { href: '/my-projects', label: 'Мои проекты', icon: 'projects' },
      { href: '/cabinet/catalog', label: 'Каталог и витрина', icon: 'storefront' },
      { href: '/cabinet', label: 'Финансы и заказы', icon: 'orders' },
      { href: '/cabinet/notifications', label: 'Уведомления', icon: 'bell' },
      { href: '/cabinet/profile', label: 'Настройки', icon: 'profile' },
    ],
  },
  admin: {
    title: 'Управление платформой',
    short: 'Управление',
    items: [
      { href: '/admin', label: 'Обзор платформы', icon: 'admin', exact: true },
      { href: '/admin/health', label: 'Health Center', icon: 'health' },
    ],
  },
};

// Переключатель пространств в верхней панели: только доступные пользователю
function otherSpaces(space: WorkspaceSpace, roles: string[]): { href: string; label: string }[] {
  const out: { href: string; label: string }[] = [{ href: '/', label: 'Публичный сайт' }];
  const isPro = roles.some((r) => ['conditer', 'studio', 'admin', 'super_admin'].includes(r));
  if (space !== 'buyer' && !roles.includes('admin') && !roles.includes('super_admin')) out.push({ href: '/cabinet', label: 'Покупатель' });
  if (space !== 'conditer' && space !== 'studio' && (roles.includes('conditer') || roles.includes('studio'))) out.push({ href: '/workshop', label: 'Мастерская' });
  if (space !== 'admin' && (roles.includes('admin') || roles.includes('super_admin'))) out.push({ href: '/admin', label: 'Управление' });
  void isPro;
  return out;
}

const FOLD_KEY = 'conditera-ws-folded';

export function WorkspaceShell({ space, roles, userName, extraItems = [], children }: {
  space: WorkspaceSpace;
  roles: string[];
  userName: string;
  extraItems?: { href: string; label: string; icon: IconKey; exact?: boolean }[];
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [folded, setFolded] = useState(false);
  const def = SPACES[space];
  const spaces = otherSpaces(space, roles);
  const items: Item[] = [...def.items, ...extraItems];

  useEffect(() => {
    try { setFolded(localStorage.getItem(FOLD_KEY) === '1'); } catch { /* ignore */ }
  }, []);
  function toggle() {
    setFolded((v) => {
      try { localStorage.setItem(FOLD_KEY, v ? '0' : '1'); } catch { /* ignore */ }
      return !v;
    });
  }

  return (
    <div className="mx-auto max-w-[1400px] px-3 py-4 sm:px-6 sm:py-6">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[auto_1fr]">
        {/* Боковая панель разделов пространства */}
        <nav
          aria-label={`Разделы: ${def.title}`}
          className={`rounded-2xl border border-line bg-card p-2 ${folded ? 'lg:w-[68px]' : 'lg:w-60'} transition-[width] motion-reduce:transition-none`}
        >
          <div className={`flex items-center justify-between gap-1 px-2 py-1.5 ${folded ? 'lg:flex-col-reverse' : ''}`}>
            {!folded && <p className="truncate text-[11px] font-bold uppercase tracking-wider text-graphite-soft">{def.short}</p>}
            <button
              type="button"
              onClick={toggle}
              aria-expanded={!folded}
              aria-label={folded ? 'Развернуть панель' : 'Свернуть панель'}
              className="hidden rounded-lg p-2 text-graphite-soft hover:bg-powder-soft focus-visible:outline-berry lg:inline-flex"
            >
              {folded ? <PanelLeftOpen className="size-4.5" aria-hidden /> : <PanelLeftClose className="size-4.5" aria-hidden />}
            </button>
          </div>
          <ul className={`flex gap-1 overflow-x-auto lg:flex-col lg:overflow-visible ${folded ? 'flex-col' : 'lg:mt-1'}`}>
            {items.map((it) => {
              const path = it.href.split('#')[0] ?? it.href;
              const active = it.exact ? pathname === path : pathname.startsWith(path);
              const Icon = ICONS[it.icon];
              return (
                <li key={it.href} className={folded ? 'w-full' : 'shrink-0 lg:shrink'}>
                  <Link
                    href={it.href}
                    aria-current={active ? 'page' : undefined}
                    title={it.label}
                    className={`flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium transition focus-visible:outline-berry ${
                      active ? 'bg-berry-tint text-berry' : 'text-graphite hover:bg-powder-soft'
                    } ${folded ? 'lg:justify-center lg:px-2' : ''}`}
                  >
                    <Icon className="size-4.5 shrink-0" aria-hidden />
                    <span className={`whitespace-nowrap ${folded ? 'lg:hidden' : ''}`}>{it.label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        {/* Рабочая область: верхняя панель + контент */}
        <div className="min-w-0">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-card px-4 py-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-bold text-graphite">{def.title}</p>
              <p className="truncate text-xs text-graphite-soft">{userName}</p>
            </div>
            <div className="flex items-center gap-2">
              {spaces.map((s) => (
                <Link key={s.href} href={s.href} className="rounded-full border border-line px-3 py-1.5 text-xs font-semibold text-graphite-soft transition hover:border-berry hover:text-berry focus-visible:outline-berry">
                  {s.label}
                </Link>
              ))}
            </div>
          </div>
          <div className="min-w-0">{children}</div>
        </div>
      </div>
    </div>
  );
}
