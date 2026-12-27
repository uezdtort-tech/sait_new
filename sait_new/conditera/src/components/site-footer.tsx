import Link from 'next/link';
import { Send } from 'lucide-react';
import { NewsletterForm } from '@/components/newsletter-form';
import { BrandLogo } from '@/components/brand-logo';

export type FooterItem = { slug: string; title: string; path: string };

/*
  Подвал по ТЗ §6.2: тёмный шоколадный фон с лёгкой зернистой фактурой, кремовая
  типографика, аккуратные разделители. Палитра футера фиксирована (фирменная
  структура не зависит от темы сайта): шоколад #2A2018, крем #F3EADC/#CBBBA8,
  осветлённый ягодный для фирменного знака #E3809E.

  Группы ссылок фиксированы (четыре композиционные колонки + правовой блок) — CMS
  не может создать случайную пятую колонку. CMS-пункт, не входящий в композицию,
  попадает в предусмотренную группу «О платформе», если его путь ещё не
  представлен в футере (дубли по полному пути отфильтровываются: /payment,
  /privacy, /terms#disputes уже покрыты правовым блоком).
*/
const CHOCO = 'bg-[#2A2018]';
const CREAM = 'text-[#F3EADC]';
const CREAM_SOFT = 'text-[#CBBBA8]';
const CREAM_MUTED = 'text-[#A79B8A]';
const DIVIDER = 'border-white/10';

// Зернистая фактура: тайловый SVG-шум (feTurbulence), лёгкая непрозрачность
const GRAIN =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.8' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E\")";

const COLUMNS: { title: string; slugs: string[] }[] = [
  { title: 'Покупателям', slugs: ['foot-wish', 'foot-catalog', 'foot-constructor', 'foot-conditers', 'foot-promotions', 'foot-certificates', 'foot-loyalty', 'foot-delivery', 'foot-faq', 'foot-blog'] },
  { title: 'Профессионалам', slugs: ['foot-for-pros', 'foot-workshop', 'foot-recipes', 'foot-loyalty-pro'] },
  { title: 'Партнёрам', slugs: ['foot-partners', 'foot-suppliers', 'foot-corporate', 'foot-couriers'] },
  { title: 'О платформе', slugs: ['foot-about', 'foot-reviews', 'foot-contact', 'foot-terms'] },
];
const LEGAL: { title: string; path: string }[] = [
  { title: 'Политика конфиденциальности', path: '/privacy' },
  { title: 'Пользовательское соглашение', path: '/terms' },
  { title: 'Правила возвратов и споров', path: '/terms#disputes' },
  { title: 'Условия оплаты', path: '/payment' },
  { title: 'Условия доставки', path: '/delivery' },
];

export function SiteFooter({ items }: { items: FooterItem[] }) {
  const bySlug = new Map(items.map((i) => [i.slug, i]));
  const usedSlugs = new Set(COLUMNS.flatMap((c) => c.slugs));
  const usedPaths = new Set([
    ...LEGAL.map((l) => l.path),
    ...COLUMNS.flatMap((c) => c.slugs)
      .map((s) => bySlug.get(s)?.path)
      .filter((p): p is string => Boolean(p)),
  ]);
  // Новые CMS-ссылки (не из композиции, путь ещё не представлен) → группа «О платформе»
  const extra = items.filter((i) => !usedSlugs.has(i.slug) && !usedPaths.has(i.path));

  return (
    // Раскрытие футера (референс Habitat): sticky bottom-0 — футер прижат к низу
    // вьюпорта и «выезжает» из-под страницы (main z-10 непрозрачный сверху);
    // работает в обе стороны прокрутки без JavaScript.
    <footer className={`relative mt-auto ${CHOCO} ${CREAM_SOFT} sticky bottom-0 z-0 rounded-t-[2rem]`}>
      {/* Зернистая фактура поверх шоколадного фона */}
      <div aria-hidden className="pointer-events-none absolute inset-0 opacity-[0.05]" style={{ backgroundImage: GRAIN }} />
      {/* Редакционный призыв: крупная антиква перед навигацией (не дублирует ссылки) */}
      <div className="relative mx-auto max-w-7xl px-4 pt-10 sm:px-6">
        <p className="max-w-2xl font-serif text-2xl leading-tight text-[#F3EADC] sm:text-3xl">
          Найдите своего кондитера — опишите желание, остальное организуем
        </p>
        <p className="mt-2 text-sm text-[#A79B8A]">Платформа прямых расчётов между покупателем и мастером.</p>
      </div>
      <div className="relative mx-auto grid max-w-7xl gap-8 px-4 py-10 sm:grid-cols-2 lg:grid-cols-6">
        <div className="lg:col-span-2">
          {/* Бренд-блок: единый BrandLogo (dark) — та же композиция, что в шапке, цвета под тёмный фон */}
          <BrandLogo variant="dark" tagline="always" />
          <p className="mt-4 max-w-xs text-sm">
            Сладкие моменты в красивом формате: опишите желание — платформа организует исполнение.
          </p>
          <p className="mt-3 text-sm">Мы рядом:</p>
          <div className="mt-2 flex items-center gap-3">
            <Link href="/support" className="rounded-full bg-white/10 p-2 hover:bg-white/20 touch-target" aria-label="Чат поддержки" title="Чат поддержки">
              <Send className="h-5 w-5" />
            </Link>
            <Link href="/assistant" className="rounded-full bg-white/10 p-2 hover:bg-white/20 touch-target" aria-label="AI-помощник" title="AI-помощник">
              <span className="text-sm font-bold">AI</span>
            </Link>
          </div>
        </div>

        {COLUMNS.map((col) => {
          const its = col.slugs.map((s) => bySlug.get(s)).filter(Boolean) as FooterItem[];
          if (its.length === 0) return null;
          const isLast = col === COLUMNS[COLUMNS.length - 1];
          const links = isLast ? [...its, ...extra] : its;
          return (
            <nav key={col.title} aria-label={col.title}>
              <p className={`text-sm font-bold ${CREAM}`}>{col.title}</p>
              <ul className="mt-3 space-y-2 text-sm">
                {links.map((i) => (
                  <li key={i.slug}><Link className="hover:text-white" href={i.path}>{i.title}</Link></li>
                ))}
              </ul>
            </nav>
          );
        })}

        <div>
          <p className={`text-sm font-bold ${CREAM}`}>Будьте в курсе новинок</p>
          <div className="mt-3"><NewsletterForm /></div>
          <p className={`mt-4 text-sm font-bold ${CREAM}`}>Правовая информация</p>
          <ul className={`mt-2 space-y-2 text-xs ${CREAM_MUTED}`}>
            {LEGAL.map((l) => (
              <li key={l.path + l.title}><Link className="hover:text-white" href={l.path}>{l.title}</Link></li>
            ))}
          </ul>
        </div>
      </div>

      <div className={`relative border-t ${DIVIDER}`}>
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-4 text-xs text-[#8E8271]">
          <p>© 2026 Conditera. Все права защищены.</p>
          <div className="flex gap-4">
            <Link href="/privacy" className="hover:text-white">Конфиденциальность</Link>
            <Link href="/terms" className="hover:text-white">Соглашение</Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
