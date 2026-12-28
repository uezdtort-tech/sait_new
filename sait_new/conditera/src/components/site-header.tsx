'use client';

/*
  Компактный Header публичной части с восстановленным Mega Menu.

  ИСТОРИЯ (ТЗ §2): прежняя реализация найдена в git-истории — snapshot 9c5655a и
  коммит db041ec («шапка — единый пункт «Внешний вид», три зоны, доступные
  подменю»): пилюли-приоритеты + широкая раскрывающаяся панель с группами
  Покупателям / Профессионалам / Бизнесу, открытие кликом и наведением, закрытие
  по Escape / клику вне / выбору пункта, фокус на первый пункт при открытии.
  Архивы conditera-source-2026-12-13/15.tar.gz подтверждают ту же структуру.

  ВОССТАНОВЛЕНО: широкая Mega-панель (на всю ширину контейнера шапки — границы
  соответствуют Header, ТЗ §6) с колонками «Каталог» (категории из БД) и тремя
  группами menu_items. ОПТИМИЗИРОВАНО: узкие конкурирующие Dropdown «Информация»
  и «Профессионалам» убраны (их пункты — в Mega-панели, дубли устранены), клик
  всегда открывает панель (устранён рассинхрон hover+click), клавиатурное
  открытие передаёт фокус в панель, при наведении фокус не крадётся.
  Геометрия — общие токены --control-h / --nav-item-h (ТЗ §6).

  Механика (ТЗ §3.2): клик открывает, повторный клик закрывает (если панель
  была открыта кликом; после hover-открытия клик её оставляет), закрытие при
  выборе маршрута, Escape, клике вне и уходе мыши из шапки; переключение
  панелей одна (drawer-store), без мерцания и сдвигов макета.
*/
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
import {
  Search, Heart, ShoppingCart, UserRound, LogOut, Sparkles, ChevronDown,
  Menu, Wand2, Store, Handshake, ClipboardList, LifeBuoy, ChefHat, type LucideIcon,
} from 'lucide-react';
import { useCartStore } from '@/lib/cart-store';
import { useDrawerStore } from '@/lib/drawer-store';
import { apiPost } from '@/lib/api-client';
import { AuthModal } from '@/components/auth-modal';
import CityPicker from '@/components/city-picker';
import { ThemeSwitcher } from '@/components/theme-switcher';
import { BrandLogo } from '@/components/brand-logo';
import { buildNavigation, isActivePath, isGroupActive, SERVICES_PATH, type NavItem, type NavGroup } from '@/lib/navigation';

export type HeaderItem = { slug: string; title: string; path: string };
export type HeaderUser = { name: string; roles: string[]; activeRole: string } | null;
export type HeaderCategory = { slug: string; title: string };

const GROUP_ICONS: Record<string, LucideIcon> = {
  'menu-recipes': ChefHat,
  'menu-loyalty': Heart,
  'menu-delivery': LifeBuoy,
  'menu-payment': ClipboardList,
  'menu-support': LifeBuoy,
  'menu-faq': ClipboardList,
  'menu-for-pros': ChefHat,
  'menu-workshop': Store,
  'menu-cabinet': ClipboardList,
  'menu-partners': Handshake,
  'menu-suppliers': Handshake,
  'menu-corporate': Handshake,
  'menu-venues': Store,
};

function MegaLink({ item, onNavigate }: { item: NavItem; onNavigate: () => void }) {
  const Icon = GROUP_ICONS[item.slug];
  return (
    <Link
      role="menuitem"
      href={item.path}
      onClick={onNavigate}
      className="flex h-[var(--nav-item-h)] items-center gap-2.5 rounded-xl px-3 text-sm font-medium text-graphite transition hover:bg-powder-soft hover:text-berry focus-visible:bg-berry-tint focus-visible:text-berry focus-visible:outline-berry"
    >
      {Icon && <Icon className="size-4.5 shrink-0 text-berry" aria-hidden />}

      <span className="min-w-0 truncate">{item.title}</span>
    </Link>
  );
}

function MegaColumn({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="mb-1.5 px-3 text-[11px] font-bold uppercase tracking-wider text-warmgray">{title}</p>
      <div className="flex flex-col gap-0.5">{children}</div>
    </div>
  );
}

export function SiteHeader({ items, user, categories }: {
  items: HeaderItem[];
  user: HeaderUser;
  categories: HeaderCategory[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const cartCount = useCartStore((s) => s.items.reduce((a, i) => a + i.qty, 0));
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [megaOpen, setMegaOpen] = useState(false);
  // Панель открыта наведением: клик не должен её закрывать (устранён рассинхрон hover+click)
  const openedByHover = useRef(false);
  const megaBtnRef = useRef<HTMLButtonElement>(null);
  const megaRootRef = useRef<HTMLDivElement>(null);
  const toggleDrawer = useDrawerStore((s) => s.toggle);

  // Единый источник навигации (menu_items БД → пилюли + группы Mega-панели)
  const nav = buildNavigation(items);
  const isPro = user?.roles.some((r) => ['conditer', 'studio', 'admin', 'super_admin'].includes(r)) ?? false;
  const isAdmin = user?.roles.some((r) => r === 'admin' || r === 'super_admin') ?? false;
  const wish = nav.bySlug.get('menu-wish');

  // Ролевые пункты в Mega-панели: Мастерская видна только профессионалам,
  // Управление — только администраторам (скрытие пункта не заменяет серверные guard'ы)
  const megaGroups: NavGroup[] = nav.mega.map((g) => ({
    ...g,
    items: g.items.filter((it) => {
      if (it.slug === 'menu-workshop') return isPro;
      if (it.slug === 'menu-cabinet') return true;
      if (it.slug === 'menu-for-pros') return true;
      return true;
    }),
  })).filter((g) => g.items.length > 0);
  if (isAdmin) {
    const pro = megaGroups.find((g) => g.label === 'Профессионалам');
    if (pro && !pro.items.some((i) => i.slug === 'menu-admin')) {
      pro.items.push({ slug: 'menu-admin', title: 'Управление платформой', path: '/admin' });
    }
  }

  // Закрытие: Escape (фокус возвращается на кнопку), клик вне, выбор маршрута
  useEffect(() => { setMegaOpen(false); }, [pathname]);
  useEffect(() => {
    if (!megaOpen) return;
    function onDoc(e: MouseEvent) {
      if (megaRootRef.current && !megaRootRef.current.contains(e.target as Node)) setMegaOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') { setMegaOpen(false); megaBtnRef.current?.focus(); return; }
      if (e.key === 'ArrowDown' && megaBtnRef.current === document.activeElement) {
        e.preventDefault();
        megaRootRef.current?.querySelector<HTMLAnchorElement>('[role="menuitem"]')?.focus();
      }
    }
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [megaOpen]);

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

  function closeMega() {
    setMegaOpen(false);
    openedByHover.current = false;
  }

  /* Закрытие после выбора пункта: отложенное, чтобы не размонтировать Link до
     старта перехода (панель также закроется по смене pathname — это резерв). */
  function closeMegaDeferred() {
    setTimeout(closeMega, 0);
  }

  const pill = (active: boolean) =>
    // px-2.5 на xl- (узкая шапка: без наложений на лого/город), px-3.5 на широких
    `inline-flex h-[var(--control-h)] shrink-0 items-center whitespace-nowrap rounded-full px-2.5 text-sm font-semibold transition focus-visible:outline-berry xl:px-3.5 ${
      active ? 'bg-berry-tint text-berry' : 'text-graphite hover:bg-powder-soft'
    }`;

  const megaActive = isGroupActive(megaGroups.flatMap((g) => g.items), pathname) || megaOpen;

  return (
    <>
      <header
        ref={megaRootRef}
        className="sticky top-0 z-40 w-full border-b border-line bg-milk/95 backdrop-blur supports-[backdrop-filter]:bg-milk/80 overflow-x-clip"
        /* Уход мыши из шапки (включая Mega-панель) закрывает панель, открытую наведением */
        onMouseLeave={() => { if (openedByHover.current) closeMega(); }}
      >
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-1.5 px-2 sm:gap-2 sm:px-4">
          <BrandLogo as="link" variant="light" tagline="adaptive" className="shrink-0" />

          {/* Основная навигация: пилюли-приоритеты + «Ещё» (Mega Menu), восстановлено из db041ec */}
          <nav aria-label="Основная навигация" className="ml-1 hidden min-w-0 items-center gap-0.5 lg:flex">
            {nav.primary.filter((m) => m.slug !== 'menu-wish').map((m) => (
              <Link
                key={m.slug}
                href={m.path}
                aria-current={isActivePath(m.path, pathname) ? 'page' : undefined}
                className={pill(isActivePath(m.path, pathname))}
              >
                {m.slug === 'menu-catalog' ? 'Каталог' : m.title}
              </Link>
            ))}
            {/* Триггер Mega Menu: пилюля «Ещё» (Услуги — подраздел каталога в панели) */}
            <button
              ref={megaBtnRef}
              type="button"
              onClick={() => {
                if (megaOpen && !openedByHover.current) closeMega();
                else { setMegaOpen(true); openedByHover.current = false; }
              }}
              onMouseEnter={() => { openedByHover.current = true; setMegaOpen(true); }}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') openedByHover.current = false; }}
              aria-expanded={megaOpen}
              aria-haspopup="menu"
              className={pill(megaActive) + ' gap-1'}
            >
              Ещё
              <ChevronDown className={`size-3.5 transition ${megaOpen ? 'rotate-180' : ''} motion-reduce:transition-none`} aria-hidden />
            </button>
          </nav>

          {/* Центр: город и поиск */}
          <div className="flex min-w-0 flex-1 items-center justify-center gap-2 overflow-hidden">
            <Suspense fallback={null}>
              <CityPicker />
            </Suspense>
            <form role="search" onSubmit={submitSearch} className="hidden w-36 min-w-0 xl:block 2xl:w-52">
              <label className="sr-only" htmlFor="site-search">Поиск изделий</label>
              <div className="relative w-full">
                <input
                  id="site-search"
                  type="search"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Поиск…"
                  className="input-base !rounded-full !pr-4 !pl-10 py-2 [&::-webkit-search-cancel-button]:hidden"
                />
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-warmgray" aria-hidden />
              </div>
            </form>
          </div>

          {/* Правый блок: темы, AI, избранное, корзина (Drawer), профиль (Drawer/вход), CTA, бургер */}
          <div className="ml-auto flex shrink-0 items-center gap-0 sm:gap-1">
            <ThemeSwitcher />
            <Link href="/assistant" className="hidden sm:inline-flex items-center justify-center rounded-full p-2 text-graphite-soft hover:bg-powder-soft touch-target" title="AI-помощник" aria-label="AI-помощник">
              <Sparkles className="size-5 text-berry" aria-hidden />
            </Link>
            <Link href="/cabinet/favorites" className="hidden sm:inline-flex items-center justify-center rounded-full p-2 text-graphite-soft hover:bg-powder-soft touch-target" title="Избранное" aria-label="Избранное">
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
              <button onClick={() => setAuthOpen(true)} className="btn-primary !px-3 !py-1.5 text-xs sm:!px-4 sm:!py-2 sm:text-sm">Войти</button>
            )}

            {/* Главное действие платформы — пилюля-CTA (старое поведение menu-wish) */}
            {wish && (
              <Link
                href="/wish"
                className={`hidden h-[var(--control-h)] items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-sm font-semibold shadow-sm transition focus-visible:outline-berry md:inline-flex xl:px-4 ${
                  isActivePath(wish.path, pathname) ? 'bg-berry text-white' : 'bg-berry-tint text-berry-deep hover:bg-berry hover:text-white'
                }`}
              >
                <Wand2 className="size-4" aria-hidden /> {wish.title}
              </Link>
            )}

            {/* Бургер: мобильный Drawer-навигатор (та же структура групп — единый источник) */}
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

        {/* Mobile: главное действие всегда под рукой (e2e-контракт мобильной шапки) */}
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

        {/* ВОССТАНОВЛЕННОЕ MEGA MENU: широкая панель на всю ширину шапки (границы совпадают
            с Header), колонки «Каталог» + три группы menu_items; открыта — одна за раз,
            не конфликтует с Drawer (z-70) и мобильной строкой */}
        {megaOpen && (
          <div
            role="menu"
            aria-label="Дополнительные разделы"
            className="absolute inset-x-0 top-full z-50 border-b border-line bg-card shadow-xl animate-[fade-in_.16s_ease-out] motion-reduce:animate-none"
          >
            <div className="mx-auto grid max-w-7xl grid-cols-2 gap-x-6 gap-y-4 px-4 py-5 sm:grid-cols-3 lg:grid-cols-[1.1fr_1fr_1fr_1fr]">
              <MegaColumn title="Каталог">
                <Link
                  role="menuitem"
                  href="/catalog"
                  onClick={closeMegaDeferred}
                  className="flex h-[var(--nav-item-h)] items-center rounded-xl px-3 text-sm font-semibold text-berry transition hover:bg-powder-soft focus-visible:outline-berry"
                >
                  Весь каталог
                </Link>
                <Link
                  role="menuitem"
                  href={SERVICES_PATH}
                  onClick={closeMegaDeferred}
                  className="flex h-[var(--nav-item-h)] items-center rounded-xl px-3 text-sm font-medium text-graphite transition hover:bg-powder-soft hover:text-berry focus-visible:bg-berry-tint focus-visible:text-berry focus-visible:outline-berry"
                >
                  Услуги кондитеров
                </Link>
                {categories.slice(0, 7).map((c) => (
                  <Link
                    key={c.slug}
                    role="menuitem"
                    href={`/catalog?cat=${c.slug}`}
                    onClick={closeMegaDeferred}
                    className="flex h-[var(--nav-item-h)] items-center rounded-xl px-3 text-sm font-medium text-graphite transition hover:bg-powder-soft hover:text-berry focus-visible:bg-berry-tint focus-visible:text-berry focus-visible:outline-berry"
                  >
                    <span className="min-w-0 truncate">{c.title}</span>
                  </Link>
                ))}
              </MegaColumn>
              {megaGroups.map((g) => (
                <MegaColumn key={g.label} title={g.label}>
                  {g.items.map((it) => <MegaLink key={it.slug} item={it} onNavigate={closeMegaDeferred} />)}
                </MegaColumn>
              ))}
            </div>
          </div>
        )}
      </header>
      {/* Модалка вне <header>: backdrop-blur шапки создаёт containing block и ломает fixed-оверлей */}
      <AuthModal open={authOpen} onClose={() => setAuthOpen(false)} />
      {busy && <span className="sr-only">Выполняется выход</span>}
    </>
  );
}
