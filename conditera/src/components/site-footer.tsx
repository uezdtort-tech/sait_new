import Link from 'next/link';
import { Heart, Send } from 'lucide-react';
import { NewsletterForm } from '@/components/newsletter-form';

export type FooterItem = { slug: string; title: string; path: string };

// Подвал: лого + слоган, пять групп ссылок (покупатели / профессионалы / партнёры /
// о платформе / правовая информация), соцсети, подписка на новинки.
const COLUMNS: { title: string; slugs: string[] }[] = [
  { title: 'Покупателям', slugs: ['foot-wish', 'foot-catalog', 'foot-constructor', 'foot-conditers', 'foot-loyalty', 'foot-delivery', 'foot-faq'] },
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

  return (
    <footer className="mt-auto bg-card border-t border-line">
      <div className="mx-auto grid max-w-7xl gap-8 px-4 py-10 sm:grid-cols-2 lg:grid-cols-6">
        <div className="lg:col-span-2">
          <div className="flex flex-col items-start leading-none">
            <Heart className="h-4 w-4 fill-berry text-berry -mb-0.5" aria-hidden />
            <span className="font-display text-2xl font-semibold text-berry">Conditera</span>
            <span className="text-[9px] font-semibold tracking-[0.35em] text-warmgray uppercase">Cake Studio</span>
          </div>
          <p className="mt-4 max-w-xs text-sm text-graphite-soft">
            Сладкие моменты в красивом формате: опишите желание — платформа организует исполнение.
          </p>
          <p className="mt-3 text-sm text-graphite-soft">Мы рядом:</p>
          <div className="mt-2 flex items-center gap-3">
            <Link href="/support" className="rounded-full p-2 bg-milk-deep text-graphite-soft hover:text-berry touch-target" aria-label="Чат поддержки" title="Чат поддержки">
              <Send className="h-5 w-5" />
            </Link>
            <Link href="/assistant" className="rounded-full p-2 bg-milk-deep text-graphite-soft hover:text-berry touch-target" aria-label="AI-помощник" title="AI-помощник">
              <span className="text-sm font-bold">AI</span>
            </Link>
          </div>
        </div>

        {COLUMNS.map((col) => {
          const its = col.slugs.map((s) => bySlug.get(s)).filter(Boolean) as FooterItem[];
          if (its.length === 0) return null;
          return (
            <nav key={col.title} aria-label={col.title}>
              <p className="text-sm font-bold text-graphite">{col.title}</p>
              <ul className="mt-3 space-y-2 text-sm text-graphite-soft">
                {its.map((i) => (
                  <li key={i.slug}><Link className="hover:text-berry" href={i.path}>{i.title}</Link></li>
                ))}
              </ul>
            </nav>
          );
        })}

        <div>
          <p className="text-sm font-bold text-graphite">Будьте в курсе новинок</p>
          <div className="mt-3"><NewsletterForm /></div>
          <p className="mt-4 text-sm font-bold text-graphite">Правовая информация</p>
          <ul className="mt-2 space-y-2 text-xs text-warmgray">
            {LEGAL.map((l) => (
              <li key={l.path + l.title}><Link className="hover:text-berry" href={l.path}>{l.title}</Link></li>
            ))}
          </ul>
        </div>
      </div>

      <div className="border-t border-line">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-4 text-xs text-warmgray">
          <p>© 2026 Conditera. Все права защищены.</p>
          <div className="flex gap-4">
            <Link href="/privacy" className="hover:text-berry">Конфиденциальность</Link>
            <Link href="/terms" className="hover:text-berry">Соглашение</Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
