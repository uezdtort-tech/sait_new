'use client';

// Шапка: лого-антиква с сердцем, пилюли навигации, dropdown-группы «Покупателям» /
// «Профессионалам» / «Бизнесу» (desktop), поиск, иконки пользователя/избранного/корзины.
// Группы — представление над menu_items: пункты не дублируются, ни один не ведёт в пустоту.
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
import { Heart, LogOut, Search, ShoppingCart, UserRound, Sparkles, ChefHat, ShieldCheck, ChevronDown, Menu, X, Wand2 } from 'lucide-react';
import { useCartStore } from '@/lib/cart-store';
import { apiPost } from '@/lib/api-client';
import { AuthModal } from '@/components/auth-modal';
import CityPicker from '@/components/city-picker';
import { ThemeSwitcher } from '@/components/theme-switcher';
import { BrandLogo } from '@/components/brand-logo';

export type HeaderItem = { slug: string; title: string; path: string };
export type HeaderUser = { name: string; roles: string[]; activeRole: string } | null;

// Группы навигации: пункты выбираются из menu_items по slug (источник данных один — БД)
const GROUPS: { label: string; slugs: string[] }[] = [
  { label: 'Покупателям', slugs: ['menu-recipes', 'menu-loyalty', 'menu-delivery', 'menu-payment', 'menu-support', 'menu-faq'] },
  { label: 'Профессионалам', slugs: ['menu-for-pros', 'menu-workshop', 'menu-cabinet'] },
  { label: 'Бизнесу', slugs: ['menu-partners', 'menu-suppliers', 'menu-corporate', 'menu-venues'] },
];
const PRIMARY = ['menu-catalog', 'menu-constructor', 'menu-conditers'];
/* «Описать желание» (menu-wish) исключена из PRIMARY (§4 ТЗ: одно логичное место
   для действия): desktop — крупная CTA в hero, мобильный — большая кнопка шапки.
   Навигационный пункт остаётся в сайднаве (группа «Создать заказ»). */

export function SiteHeader({ items, user }: { items: HeaderItem[]; user: HeaderUser }) {
  const router = useRouter();
  const pathname = usePathname();
  const cartCount = useCartStore((s) => s.items.reduce((a, i) => a + i.qty, 0));
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);

  const bySlug = new Map(items.map((i) => [i.slug, i]));
  // Доступность dropdown «Ещё»: Escape и клик вне закрывают, фокус возвращается на кнопку
  const moreRef = useRef<HTMLDivElement>(null);
  const moreBtnRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!openGroup) return;
    function onDoc(e: MouseEvent) {
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) setOpenGroup(null);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape' && openGroup) {
        setOpenGroup(null);
        moreBtnRef.current?.focus();
      }
    }
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [openGroup]);
  // при открытии меню фокус — на первый пункт (клавиатурная навигация)
  useEffect(() => {
    if (openGroup === 'more') moreRef.current?.querySelector<HTMLAnchorElement>('[role="menuitem"]')?.focus();
  }, [openGroup]);
  // Ролевая навигация (ТЗ §10): «Мастерская» видна только исполнителям/админам —
  // скрытие пункта не заменяет серверную проверку на /workshop (там отдельный guard).
  const isPro = Boolean(user?.roles.some((r) => ['conditer', 'studio', 'admin', 'super_admin'].includes(r)));
  if (!isPro) bySlug.delete('menu-workshop');
  const primary = PRIMARY.map((s) => bySlug.get(s)).filter(Boolean) as HeaderItem[];
  // Активная мобильная пилюля может лежать за краем скролл-полосы — выводим её в видимую область
  const activePillRef = useRef<HTMLAnchorElement | null>(null);
  useEffect(() => {
    activePillRef.current?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }, [pathname]);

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

  function groupActive(slugs: string[]): boolean {
    return slugs.some((s) => {
      const it = bySlug.get(s);
      return it ? isActive(it) : false;
    });
  }

  return (
    <>
    <header className="sticky top-0 z-40 bg-milk/95 backdrop-blur border-b border-line overflow-x-clip">
      {/* overflow-x-clip: правый блок иконок вылезал на 7px при 1280px (см. ui-sweep) */}
      <div className="mx-auto flex max-w-7xl items-center gap-2 px-2 py-3 sm:gap-2.5 sm:px-4">
        {/* Лого: единый BrandLogo (light) — ссылка на главную; подпись скрыта < sm (компактная шапка) */}
        <BrandLogo as="link" variant="light" tagline="adaptive" className="shrink-0" />

        {/* Навигация: основные пилюли + dropdown-группы (desktop) */}
        <nav aria-label="Основная навигация" className="hidden xl:flex items-center gap-0.5" onMouseLeave={() => setOpenGroup(null)}>
          {primary.map((m) => (
            <Link
              key={m.slug}
              href={m.path}
              className={
                isActive(m)
                  ? 'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-berry px-2 py-2 text-sm font-semibold text-white touch-target'
                  : m.slug === 'menu-wish'
                    ? 'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-berry-tint px-2 py-2 text-sm font-semibold text-berry-deep hover:bg-berry hover:text-white touch-target'
                    : 'inline-flex shrink-0 whitespace-nowrap rounded-full px-2 py-2 text-sm text-graphite-soft hover:text-graphite hover:bg-powder-soft touch-target'
              }
            >
              {m.slug === 'menu-wish' && <Wand2 className="h-4 w-4" aria-hidden />}
              {m.title}
            </Link>
          ))}
          {/* Объединённый dropdown: три группы в одном меню — компактная шапка без переполнения */}
          <div className="relative" ref={moreRef}>
            <button
              ref={moreBtnRef}
              type="button"
              onClick={() => setOpenGroup(openGroup === 'more' ? null : 'more')}
              onMouseEnter={() => setOpenGroup('more')}
              aria-expanded={openGroup === 'more'}
              aria-haspopup="menu"
              className={
                groupActive(GROUPS.flatMap((g) => g.slugs))
                  ? 'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-berry-tint px-2 py-2 text-sm font-semibold text-berry-deep touch-target'
                  : 'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-2 text-sm text-graphite-soft hover:text-graphite hover:bg-powder-soft touch-target'
              }
            >
              Ещё
              <ChevronDown className={`h-3.5 w-3.5 transition ${openGroup === 'more' ? 'rotate-180' : ''}`} aria-hidden />
            </button>
            {openGroup === 'more' && (
              <div className="absolute left-0 top-full z-50 mt-1 w-72 rounded-2xl border border-line bg-card p-3 shadow-lg" role="menu" aria-label="Дополнительные разделы">
                {GROUPS.map((g) => {
                  const its = g.slugs.map((sl) => bySlug.get(sl)).filter(Boolean) as HeaderItem[];
                  if (its.length === 0) return null;
                  return (
                    <div key={g.label} className="mb-1 last:mb-0">
                      <p className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-warmgray">{g.label}</p>
                      {its.map((m) => (
                        <Link
                          key={m.slug}
                          href={m.path}
                          onClick={() => setOpenGroup(null)}
                          role="menuitem"
                          className={
                            isActive(m)
                              ? 'block rounded-xl bg-berry-tint px-3 py-2 text-sm font-semibold text-berry-deep'
                              : 'block rounded-xl px-3 py-2 text-sm text-graphite-soft hover:bg-powder-soft hover:text-graphite'
                          }
                        >
                          {m.title}
                        </Link>
                      ))}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </nav>

        {/* Центральная зона: город и поиск — одна адаптивная группа (город виден всегда,
            поиск — на xl+, на <xl поиск в мобильном меню; CityPicker в DOM ровно один) */}
        <div className="flex min-w-0 flex-1 items-center justify-center gap-2 overflow-hidden">
          <Suspense fallback={null}>
            <CityPicker />
          </Suspense>
          <form
            role="search"
            onSubmit={(e) => { e.preventDefault(); router.push(q.trim() ? `/catalog?q=${encodeURIComponent(q.trim())}` : '/catalog'); }}
            className="hidden w-36 shrink-0 xl:block 2xl:w-52"
          >
            <div className="relative w-full">
              <input
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Поиск…"
                aria-label="Поиск изделий"
                className="input-base !rounded-full pr-4 pl-10 py-2 [&::-webkit-search-cancel-button]:hidden"
              />
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-warmgray" aria-hidden />
            </div>
          </form>
        </div>

        <div className="ml-auto flex items-center gap-0 sm:gap-1">
          <ThemeSwitcher />
          {/* AI-помощник: скрыт в шапке на <sm (фикс переполнения 360px) — остаётся
              доступным с мобильных через кнопку AI в футере (есть на каждой странице) */}
          <Link href="/assistant" className="hidden sm:inline-flex rounded-full p-2 text-graphite-soft hover:bg-powder-soft touch-target" title="AI-помощник" aria-label="AI-помощник">
            <Sparkles className="h-5 w-5 text-berry" />
          </Link>
          {user?.roles.some((r) => r === 'conditer' || r === 'studio') && (
            <Link href="/workshop" className="rounded-full p-2 text-graphite-soft hover:bg-powder-soft touch-target" title="Мастерская кондитера" aria-label="Мастерская">
              <ChefHat className="h-5 w-5" />
            </Link>
          )}
          {user?.roles.some((r) => r === 'admin' || r === 'super_admin') && (
            <Link href="/admin" className="rounded-full p-2 text-graphite-soft hover:bg-powder-soft touch-target" title="Панель администратора" aria-label="Админ-панель">
              <ShieldCheck className="h-5 w-5" />
            </Link>
          )}
          {user ? (
            <>
              <Link href="/cabinet" className="rounded-full p-2 text-graphite-soft hover:bg-powder-soft touch-target" title="Личный кабинет" aria-label="Кабинет">
                <UserRound className="h-5 w-5" />
              </Link>
              {/* Избранное: иконка скрыта на <sm (переполнение 360px при входе); кабинет → раздел «Избранное» */}
              <Link href="/cabinet/favorites" className="hidden sm:inline-flex rounded-full p-2 text-graphite-soft hover:bg-powder-soft touch-target" title="Избранное" aria-label="Избранное">
                <Heart className="h-5 w-5" />
              </Link>
              <Link href="/checkout" className="relative rounded-full p-2 text-graphite-soft hover:bg-powder-soft touch-target" title="Корзина" aria-label="Корзина">
                <ShoppingCart className="h-5 w-5" />
                {cartCount > 0 && (
                  <span className="absolute -right-0.5 -top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-berry text-[10px] font-bold text-white">{cartCount}</span>
                )}
              </Link>
              {/* Имя пользователя в шапке не показывается: при полном наборе иконок
                  правый блок выталкивался за max-w-7xl (1523>1440 на xl, §8 — переполнение).
                  Имя доступно в кабинете и мобильном меню; иконка кабинета имеет aria-label. */}
              <button onClick={logout} disabled={busy} className="rounded-full p-2 text-graphite-soft hover:bg-powder-soft touch-target" title="Выйти" aria-label="Выйти">
                <LogOut className="h-5 w-5" />
              </button>
            </>
          ) : (
            <>
              <Link href="/cabinet/favorites" className="rounded-full p-2 text-graphite-soft hover:bg-powder-soft touch-target" title="Избранное" aria-label="Избранное">
                <Heart className="h-5 w-5" />
              </Link>
              <Link href="/checkout" className="relative rounded-full p-2 text-graphite-soft hover:bg-powder-soft touch-target" title="Корзина" aria-label="Корзина">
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

      {/* Мобильная навигация (ТЗ §5.4): главное действие «Описать желание» + компактные пилюли
          «Каталог / Конструктор / Кондитеры» + раскрывающееся группированное меню (без длинной ленты) */}
      <div className="xl:hidden border-t border-line px-3 py-2">
        <div className="flex items-center gap-2">
          <Link
            href="/wish"
            onClick={() => setOpenGroup(null)}
            className={`flex-1 rounded-xl px-3 py-2 text-sm font-semibold text-center touch-target ${pathname.startsWith('/wish') ? 'bg-berry text-white' : 'bg-berry-tint text-berry-deep'}`}
          >
            <Wand2 className="mr-1.5 inline h-4 w-4" aria-hidden /> Описать желание
          </Link>
          <button
            type="button"
            onClick={() => setMobileOpen(!mobileOpen)}
            aria-expanded={mobileOpen}
            aria-label={mobileOpen ? 'Закрыть меню' : 'Открыть меню'}
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-line touch-target ${mobileOpen ? 'bg-berry text-white' : 'bg-card text-graphite'}`}
          >
            {mobileOpen ? <X className="h-5 w-5" aria-hidden /> : <Menu className="h-5 w-5" aria-hidden />}
          </button>
        </div>
        <div className="mt-2 flex gap-1 overflow-x-auto">
          {primary.map((m) => (
            <Link
              key={m.slug}
              href={m.path}
              ref={isActive(m) ? activePillRef : undefined}
              className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-sm touch-target ${isActive(m) ? 'bg-berry text-white font-semibold' : 'text-graphite-soft hover:bg-powder-soft'}`}
            >
              {m.title}
            </Link>
          ))}
        </div>
        {mobileOpen && (
          <nav aria-label="Мобильное меню" className="mt-2 rounded-2xl border border-line bg-card p-3 shadow-lg">
            {/* Поиск и избранное: на <sm этих действий нет в шапке — полноценный доступ в меню */}
            <form
              role="search"
              onSubmit={(e) => { e.preventDefault(); setMobileOpen(false); router.push(q.trim() ? `/catalog?q=${encodeURIComponent(q.trim())}` : '/catalog'); }}
              className="mb-2"
            >
              <div className="relative">
                <input
                  type="search"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Поиск изделий…"
                  aria-label="Поиск изделий"
                  className="input-base !rounded-full pr-4 pl-10 py-2 [&::-webkit-search-cancel-button]:hidden"
                />
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-warmgray" aria-hidden />
              </div>
            </form>
            <Link
              href="/cabinet/favorites"
              onClick={() => setMobileOpen(false)}
              className={`mb-1 block rounded-xl px-3 py-2.5 text-sm touch-target ${pathname.startsWith('/cabinet/favorites') ? 'bg-berry-tint font-semibold text-berry-deep' : 'text-graphite-soft hover:bg-powder-soft'}`}
            >
              <Heart className="mr-2 inline h-4 w-4" aria-hidden /> Избранное
            </Link>
            {GROUPS.map((g) => {
              const its = g.slugs.map((s) => bySlug.get(s)).filter(Boolean) as HeaderItem[];
              if (its.length === 0) return null;
              return (
                <div key={g.label} className="border-b border-line py-2 last:border-b-0">
                  <p className="px-2 text-xs font-bold uppercase tracking-wide text-warmgray">{g.label}</p>
                  <ul className="mt-1">
                    {its.map((m) => (
                      <li key={m.slug}>
                        <Link
                          href={m.path}
                          onClick={() => setMobileOpen(false)}
                          className={`block rounded-xl px-3 py-2.5 text-sm touch-target ${isActive(m) ? 'bg-berry-tint font-semibold text-berry-deep' : 'text-graphite-soft hover:bg-powder-soft'}`}
                        >
                          {m.title}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </nav>
        )}
      </div>
    </header>
    {/* Модалка вне <header>: backdrop-blur шапки создаёт containing block и ломает fixed-оверлей */}
    <AuthModal open={authOpen} onClose={() => setAuthOpen(false)} />
    </>
  );
}
