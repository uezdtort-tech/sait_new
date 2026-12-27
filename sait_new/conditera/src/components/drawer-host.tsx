'use client';

/*
  Единая точка содержимого выдвижных панелей (ТЗ §4.3): навигация, профиль,
  корзина, фильтры каталога. Панели используют реальные источники данных:
  cart-store (корзина), props сессии (профиль), URL-параметры каталога (фильтры),
  menu_items и categories из БД (навигация). Одновременно открыта одна панель.
*/
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import {
  Search, Users, CalendarDays, Heart, ShoppingCart, Wand2, Cake, Percent, Gift,
  BookOpen, Newspaper, CircleHelp, ChefHat, Handshake, UserRound, Bell, ClipboardList,
  LifeBuoy, LogOut, Store, SlidersHorizontal, Minus, Plus, Trash2, ArrowRight,
} from 'lucide-react';
import { Drawer } from '@/components/drawer';
import { ListGroup, type ListGroupItem } from '@/components/list-group';
import { useDrawerStore } from '@/lib/drawer-store';
import { useCartStore } from '@/lib/cart-store';
import { apiPost } from '@/lib/api-client';
import { money } from '@/lib/money';
import { AuthModal } from '@/components/auth-modal';

export type DrawerHostUser = { name: string; roles: string[] } | null;
export type DrawerCategory = { slug: string; title: string };

const SORTS = [
  { value: 'relevant', label: 'По релевантности' },
  { value: 'price_asc', label: 'Цена: сначала дешевле' },
  { value: 'price_desc', label: 'Цена: сначала дороже' },
  { value: 'rating', label: 'По рейтингу' },
] as const;

export function DrawerHost({ user, categories, infoItems }: {
  user: DrawerHostUser;
  categories: DrawerCategory[];
  infoItems: { slug: string; title: string; path: string }[];
}) {
  const open = useDrawerStore((s) => s.open);
  const close = useDrawerStore((s) => s.close);
  // Авторизация: единая модалка на уровне host (вне Drawer — transform-анимация
  // панели создала бы containing block для fixed-оверлея модалки)
  const [authOpen, setAuthOpen] = useState(false);
  const router = useRouter();

  function afterNavigate() {
    close();
    // Прокрутка вверх при переходе по разделам из панели
    requestAnimationFrame(() => window.scrollTo(0, 0));
  }

  const isPro = user?.roles.some((r) => ['conditer', 'studio', 'admin', 'super_admin'].includes(r)) ?? false;

  const navGroups: { title: string; items: ListGroupItem[] }[] = useMemo(() => [
    {
      title: 'Покупателям',
      items: [
        { href: '/catalog', label: 'Каталог изделий', icon: Search },
        { href: '/conditers', label: 'Кондитеры и мастерские', icon: Users },
        { href: '/catalog?type=service', label: 'Услуги кондитеров', icon: CalendarDays },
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
      items: infoItems.map((i) => ({ href: i.path, label: i.title })),
    },
    {
      title: 'Профессионалам',
      items: [
        { href: '/for-confectioners', label: 'Стать кондитером', icon: ChefHat },
        { href: '/partners', label: 'Партнёрам', icon: Handshake },
        ...(isPro ? [{ href: '/workshop', label: 'Мастерская', icon: Store }] : []),
      ],
    },
  ], [infoItems, isPro]);

  return (
    <>
      {/* --- Навигационный Drawer --- */}
      <Drawer label="Навигация по платформе" side="left" openPanel={open === 'nav'}>
        <nav aria-label="Мобильное меню" className="px-4">
          {!user && (
            <div className="mb-5 rounded-2xl border border-line bg-card p-4">
              <p className="text-sm font-semibold text-graphite">Добро пожаловать в Conditera</p>
              <p className="mt-1 text-xs leading-relaxed text-graphite-soft">Войдите, чтобы собирать избранное, отслеживать заказы и описывать желания.</p>
              <ProfileAuthActions onRequestAuth={() => { close(); setAuthOpen(true); }} />
            </div>
          )}
          {navGroups.map((g) => (
            <div key={g.title}>
              <p className="mb-1.5 mt-1 px-1 text-[11px] font-bold uppercase tracking-wider text-graphite-soft">{g.title}</p>
              <ListGroup items={g.items} onNavigate={afterNavigate} />
            </div>
          ))}
          {/* Категории каталога — реальные, из БД */}
          <p className="mb-1.5 mt-1 px-1 text-[11px] font-bold uppercase tracking-wider text-graphite-soft">Категории каталога</p>
          <ListGroup
            items={categories.map((c) => ({ href: `/catalog?cat=${c.slug}`, label: c.title }))}
            onNavigate={afterNavigate}
          />
        </nav>
      </Drawer>

      {/* --- Drawer профиля и настроек --- */}
      <Drawer label="Профиль" openPanel={open === 'profile'}>
        <div className="px-4">
          {user ? (
            <>
              <div className="mb-5 flex items-center gap-3 rounded-2xl border border-line bg-card p-4">
                <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-berry-tint text-berry" aria-hidden>
                  <UserRound className="size-5" />
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-bold text-graphite">{user.name}</span>
                  <span className="block text-xs text-graphite-soft">{isPro ? 'Профессиональный аккаунт' : 'Покупатель'}</span>
                </span>
              </div>
              <ListGroup
                items={[
                  ...(isPro ? [{ href: '/workshop', label: 'Мастерская', icon: Store }] : []),
                  { href: '/cabinet', label: 'Кабинет и заказы', icon: ClipboardList },
                  { href: '/cabinet/favorites', label: 'Избранное', icon: Heart },
                  { href: '/cabinet/notifications', label: 'Уведомления', icon: Bell },
                  { href: '/cabinet/profile', label: 'Профиль и настройки', icon: UserRound },
                  { href: '/support', label: 'Поддержка', icon: LifeBuoy },
                ]}
                onNavigate={afterNavigate}
              />
              <ProfileLogoutButton onDone={afterNavigate} />
            </>
          ) : (
            <>
              <p className="mb-1 text-sm font-bold text-graphite">Войдите в аккаунт</p>
              <p className="mb-4 text-xs leading-relaxed text-graphite-soft">
                Личные заказы, избранное, бонусные баллы и рабочее пространство — после входа.
              </p>
              <ProfileAuthActions onRequestAuth={() => { close(); setAuthOpen(true); }} />
              <ListGroup
                items={[
                  { href: '/forgot', label: 'Восстановить доступ', icon: CircleHelp },
                  { href: '/support', label: 'Поддержка', icon: LifeBuoy },
                ]}
                onNavigate={afterNavigate}
              />
            </>
          )}
        </div>
      </Drawer>

      {/* --- Drawer корзины --- */}
      <CartPanel onNavigate={afterNavigate} />

      {/* --- Drawer фильтров каталога --- */}
      <FiltersPanel onNavigate={router.back} />

      {/* Единая модальная авторизация (вне Drawer) */}
      <AuthModal open={authOpen} onClose={() => setAuthOpen(false)} />
    </>
  );
}

/* Вход/регистрация: переиспользуем существующую модальную авторизацию (открывается
   на уровне DrawerHost) — не дублируем формы */
function ProfileAuthActions({ onRequestAuth }: { onRequestAuth: () => void }) {
  return (
    <div className="mt-3 flex gap-2">
      <button
        type="button"
        onClick={onRequestAuth}
        className="h-[var(--control-h)] flex-1 rounded-full bg-berry px-5 text-sm font-semibold text-white transition hover:bg-berry-deep focus-visible:outline-berry"
      >
        Войти или создать аккаунт
      </button>
    </div>
  );
}

function ProfileLogoutButton({ onDone }: { onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  async function logout() {
    setBusy(true);
    await apiPost('/api/auth/logout', {});
    onDone();
    router.push('/');
    router.refresh();
  }
  return (
    <button
      type="button"
      onClick={logout}
      disabled={busy}
      className="mt-2 flex h-[var(--nav-item-h)] w-full items-center gap-2.5 rounded-xl px-3 text-sm font-medium text-graphite transition hover:bg-powder-soft hover:text-berry focus-visible:outline-berry disabled:opacity-60"
    >
      <LogOut className="size-4.5 shrink-0" aria-hidden /> Выйти из аккаунта
    </button>
  );
}

/* Корзина: реальные позиции cart-store; цены серверно проверяются при оформлении (существующая логика) */
function CartPanel({ onNavigate }: { onNavigate: () => void }) {
  const open = useDrawerStore((s) => s.open);
  const items = useCartStore((s) => s.items);
  const setQty = useCartStore((s) => s.setQty);
  const remove = useCartStore((s) => s.remove);
  const total = useMemo(() => items.reduce((a, i) => a + i.priceMinor * i.qty, 0), [items]);
  const conditers = useMemo(() => new Set(items.map((i) => i.conditerId)), [items]);
  if (open !== 'cart') return null;
  return (
    <Drawer label="Корзина" openPanel={open === 'cart'}>
      <div className="px-4">
        {items.length === 0 ? (
          <div className="py-10 text-center">
            <ShoppingCart className="mx-auto size-8 text-berry" aria-hidden />
            <p className="mt-3 text-sm font-semibold text-graphite">Корзина пока пуста</p>
            <p className="mt-1 text-xs text-graphite-soft">Загляните в каталог — там авторские торты и десерты мастеров.</p>
            <Link href="/catalog" onClick={onNavigate} className="mt-4 inline-flex h-[var(--control-h)] items-center rounded-full bg-berry px-6 text-sm font-semibold text-white transition hover:bg-berry-deep focus-visible:outline-berry">
              В каталог <ArrowRight className="ml-1.5 size-4" aria-hidden />
            </Link>
          </div>
        ) : (
          <>
            <ul className="flex flex-col gap-3">
              {items.map((i) => (
                <li key={i.productId} className="flex gap-3 rounded-2xl border border-line bg-card p-3">
                  {i.photo ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={i.photo} alt={i.title} className="h-16 w-16 shrink-0 rounded-xl object-cover" />
                  ) : (
                    <span aria-hidden className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl bg-berry-tint text-berry"><ShoppingCart className="size-5" /></span>
                  )}
                  <div className="min-w-0 flex-1">
                    <Link href={`/product/${i.slug}`} onClick={onNavigate} className="line-clamp-2 text-sm font-semibold leading-snug text-graphite hover:text-berry">{i.title}</Link>
                    <p className="mt-0.5 truncate text-xs text-graphite-soft">{i.conditerName}</p>
                    <div className="mt-1.5 flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1">
                        <button type="button" aria-label={`Уменьшить количество: ${i.title}`} onClick={() => setQty(i.productId, i.qty - 1)} className="flex size-8 items-center justify-center rounded-full border border-line text-graphite transition hover:border-berry hover:text-berry focus-visible:outline-berry"><Minus className="size-3.5" aria-hidden /></button>
                        <span className="w-7 text-center text-sm font-semibold">{i.qty}</span>
                        <button type="button" aria-label={`Увеличить количество: ${i.title}`} onClick={() => setQty(i.productId, i.qty + 1)} className="flex size-8 items-center justify-center rounded-full border border-line text-graphite transition hover:border-berry hover:text-berry focus-visible:outline-berry"><Plus className="size-3.5" aria-hidden /></button>
                        <button type="button" aria-label={`Удалить: ${i.title}`} onClick={() => remove(i.productId)} className="ml-1 flex size-8 items-center justify-center rounded-full text-graphite-soft transition hover:text-berry focus-visible:outline-berry"><Trash2 className="size-4" aria-hidden /></button>
                      </span>
                      <span className="text-sm font-bold text-graphite">{money(i.priceMinor * i.qty)}</span>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
            {/* Бизнес-правило платформы: заказ оформляется у одного исполнителя */}
            {conditers.size > 1 && (
              <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800">
                В корзине позиции разных исполнителей — оформите их отдельными заказами: сначала оставьте в корзине изделия одного мастера.
              </p>
            )}
            <div className="mt-4 flex items-center justify-between rounded-2xl border border-line bg-card px-4 py-3">
              <span className="text-sm text-graphite-soft">Товары ({items.reduce((a, i) => a + i.qty, 0)})</span>
              <span className="text-base font-bold text-graphite">{money(total)}</span>
            </div>
            <Link
              href="/checkout"
              onClick={onNavigate}
              aria-disabled={conditers.size > 1}
              className={`mt-3 flex h-[var(--control-h)] items-center justify-center rounded-full text-sm font-semibold text-white transition focus-visible:outline-berry ${conditers.size > 1 ? 'pointer-events-none bg-graphite-soft' : 'bg-berry hover:bg-berry-deep'}`}
            >
              Перейти к оформлению
            </Link>
            <p className="mt-2 text-center text-[11px] leading-relaxed text-graphite-soft">
              Итоговая стоимость подтверждается при оформлении; расчёт — напрямую с кондитером.
            </p>
          </>
        )}
      </div>
    </Drawer>
  );
}

/* Фильтры каталога: реальные URL-параметры серверного поиска (q/cat/min/max/sort) */
function FiltersPanel({ onNavigate }: { onNavigate: () => void }) {
  // Хуки до условного рендера (правила React); панель невидима, пока фильтры не открыты
  const open = useDrawerStore((s) => s.open);
  const payload = useDrawerStore((s) => s.payload);
  const router = useRouter();
  const params = (payload ?? {}) as { q?: string; cat?: string; min?: string; max?: string; sort?: string; type?: string; categories?: DrawerCategory[] };
  const [cat, setCat] = useState(params.cat ?? '');
  const [min, setMin] = useState(params.min ?? '');
  const [max, setMax] = useState(params.max ?? '');
  const [sort, setSort] = useState(params.sort ?? 'relevant');
  if (open !== 'filters') return null;
  const p = params;
  const cats = p.categories ?? [];
  function apply(e: React.FormEvent) {
    e.preventDefault();
    const params = new URLSearchParams();
    if (p.type) params.set('type', p.type); // сохранение контекста (например, услуги)
    if (p.q) params.set('q', p.q);
    if (cat) params.set('cat', cat);
    if (min) params.set('min', min);
    if (max) params.set('max', max);
    if (sort && sort !== 'relevant') params.set('sort', sort);
    router.push(`/catalog${params.toString() ? `?${params.toString()}` : ''}`);
    useDrawerStore.getState().close();
  }
  return (
    <Drawer label="Фильтры каталога" openPanel={open === 'filters'}>
      <form onSubmit={apply} className="px-4">
        <p className="mb-3 flex items-center gap-2 text-sm font-bold text-graphite">
          <SlidersHorizontal className="size-4.5 text-berry" aria-hidden /> Фильтры и сортировка
        </p>
        <fieldset className="mb-5">
          <legend className="mb-1.5 px-1 text-[11px] font-bold uppercase tracking-wider text-graphite-soft">Сортировка</legend>
          <div className="flex flex-col gap-0.5">
            {SORTS.map((s) => (
              <label key={s.value} className="flex h-[var(--nav-item-h)] cursor-pointer items-center gap-2.5 rounded-xl px-3 text-sm font-medium text-graphite transition hover:bg-powder-soft has-checked:bg-berry-tint has-checked:text-berry">
                <input type="radio" name="sort" value={s.value} checked={sort === s.value} onChange={() => setSort(s.value)} className="accent-berry" />
                {s.label}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="mb-5">
          <legend className="mb-1.5 px-1 text-[11px] font-bold uppercase tracking-wider text-graphite-soft">Категория</legend>
          <div className="flex flex-col gap-0.5">
            <label className="flex h-[var(--nav-item-h)] cursor-pointer items-center gap-2.5 rounded-xl px-3 text-sm font-medium text-graphite transition hover:bg-powder-soft has-checked:bg-berry-tint has-checked:text-berry">
              <input type="radio" name="cat" value="" checked={cat === ''} onChange={() => setCat('')} className="accent-berry" /> Все категории
            </label>
            {cats.map((c) => (
              <label key={c.slug} className="flex h-[var(--nav-item-h)] cursor-pointer items-center gap-2.5 rounded-xl px-3 text-sm font-medium text-graphite transition hover:bg-powder-soft has-checked:bg-berry-tint has-checked:text-berry">
                <input type="radio" name="cat" value={c.slug} checked={cat === c.slug} onChange={() => setCat(c.slug)} className="accent-berry" /> {c.title}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="mb-5">
          <legend className="mb-1.5 px-1 text-[11px] font-bold uppercase tracking-wider text-graphite-soft">Цена, ₽</legend>
          <div className="flex items-center gap-2">
            <input inputMode="numeric" placeholder="от" value={min} onChange={(e) => setMin(e.target.value.replace(/\D/g, ''))} aria-label="Цена от, рублей" className="h-[var(--control-h)] w-full rounded-xl border border-line bg-card px-3 text-sm outline-none focus:border-berry" />
            <span className="text-graphite-soft">—</span>
            <input inputMode="numeric" placeholder="до" value={max} onChange={(e) => setMax(e.target.value.replace(/\D/g, ''))} aria-label="Цена до, рублей" className="h-[var(--control-h)] w-full rounded-xl border border-line bg-card px-3 text-sm outline-none focus:border-berry" />
          </div>
        </fieldset>
        <div className="flex gap-2">
          <button type="button" onClick={() => { setCat(''); setMin(''); setMax(''); setSort('relevant'); }} className="h-[var(--control-h)] rounded-full border border-line px-5 text-sm font-semibold text-graphite transition hover:border-berry hover:text-berry focus-visible:outline-berry">
            Сбросить
          </button>
          <button type="submit" className="h-[var(--control-h)] flex-1 rounded-full bg-berry px-5 text-sm font-semibold text-white transition hover:bg-berry-deep focus-visible:outline-berry">
            Показать результаты
          </button>
        </div>
      </form>
    </Drawer>
  );
}
