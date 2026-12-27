/*
  ЕДИНЫЙ ИСТОЧНИК ДАННЫХ НАВИГАЦИИ Conditera (ТЗ §3.3).
  Обслуживает: Desktop Mega Menu, мобильный Drawer-навигатор, контекстные ссылки.
  Footer продолжает использовать menu_items (location='footer') из той же таблицы.

  Структура групп восстановлена по старой реализации (коммит db041ec «шапка — три
  зоны, доступные подменю», snapshot 9c5655a): пилюли-приоритеты + широкая панель
  с тремя группами. Пункты НЕ дублируются: каждый slug встречается один раз,
  группы с нулём реальных пунктов отбрасываются (не бывает пустых блоков).
  Доступность маршрутов гарантируется БД (menu_items.is_visible) и серверными
  guard'ами (скрытие пункта не заменяет проверку прав, ТЗ §3.3).
*/
export type NavItem = { slug: string; title: string; path: string };
export type NavGroup = { label: string; items: NavItem[] };

// Приоритетные пилюли старой шапки (слева направо)
/* Первичные пилюли шапки: Каталог, Кондитеры, Конструктор (самостоятельное
   направление, ТЗ §2.1). «Описать желание» (menu-wish) — главное действие
   справа, не конкурирующая пилюля. Услуги — подраздел каталога (колонка
   «Каталог» Mega-панели), не отдельный пункт шапки. */
export const NAV_PRIMARY_SLUGS = ['menu-catalog', 'menu-conditers', 'menu-constructor'] as const;
export const SERVICES_PATH = '/catalog?type=service';

// Группы Mega-панели — восстановленный состав db041ec
const NAV_GROUP_DEFS: { label: string; slugs: readonly string[] }[] = [
  { label: 'Покупателям', slugs: ['menu-recipes', 'menu-loyalty', 'menu-delivery', 'menu-payment', 'menu-support', 'menu-faq'] },
  { label: 'Профессионалам', slugs: ['menu-for-pros', 'menu-workshop', 'menu-cabinet'] },
  { label: 'Бизнесу', slugs: ['menu-partners', 'menu-suppliers', 'menu-corporate', 'menu-venues'] },
];

export type BuiltNavigation = {
  primary: NavItem[];
  mega: NavGroup[];
  bySlug: Map<string, NavItem>;
};

/* Собирает модель навигации из menu_items (БД). Пустые группы не попадают в UI. */
export function buildNavigation(items: NavItem[]): BuiltNavigation {
  const bySlug = new Map(items.map((i) => [i.slug, i]));
  const primary = NAV_PRIMARY_SLUGS.map((s) => bySlug.get(s)).filter(Boolean) as NavItem[];
  const mega: NavGroup[] = [];
  for (const def of NAV_GROUP_DEFS) {
    const groupItems = def.slugs
      .map((sl) => bySlug.get(sl))
      .filter((x): x is NavItem => Boolean(x));
    // Дедупликация по slug (пункт не может повторяться в нескольких группах)
    const unique = groupItems.filter((it, i, arr) => arr.findIndex((x) => x.slug === it.slug) === i);
    if (unique.length > 0) mega.push({ label: def.label, items: unique });
  }
  return { primary, mega, bySlug };
}

/* Активность пилюли/группы по текущему маршруту (старое поведение isActive/groupActive) */
export function isActivePath(path: string, pathname: string): boolean {
  const base = path.split('?')[0]?.split('#')[0] ?? '/';
  if (base === '/catalog') return pathname.startsWith('/catalog') || pathname.startsWith('/product');
  if (base === '/') return pathname === '/';
  return pathname.startsWith(base);
}

export function isGroupActive(items: NavItem[], pathname: string): boolean {
  return items.some((it) => isActivePath(it.path, pathname));
}
