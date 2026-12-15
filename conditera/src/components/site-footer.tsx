import Link from 'next/link';
import { Heart, Send } from 'lucide-react';
import { NewsletterForm } from '@/components/newsletter-form';

export type FooterItem = { slug: string; title: string; path: string };

// Подвал по референсу: лого + слоган, колонки «Покупателям» / «О компании», соцсети, подписка на новинки
export function SiteFooter({ items }: { items: FooterItem[] }) {
  const buyers = items.filter((i) => ['foot-delivery', 'foot-payment', 'foot-return', 'foot-faq'].includes(i.slug));
  const company = items.filter((i) => ['foot-about', 'foot-contact', 'foot-terms', 'foot-privacy'].includes(i.slug));

  return (
    <footer className="mt-auto bg-card border-t border-line">
      <div className="mx-auto grid max-w-7xl gap-8 px-4 py-10 sm:grid-cols-2 lg:grid-cols-5">
        <div className="lg:col-span-1">
          <div className="flex flex-col items-start leading-none">
            <Heart className="h-4 w-4 fill-berry text-berry -mb-0.5" aria-hidden />
            <span className="font-display text-2xl font-semibold text-berry">Conditera</span>
            <span className="text-[9px] font-semibold tracking-[0.35em] text-warmgray uppercase">Cake Studio</span>
          </div>
          <p className="mt-4 text-sm text-graphite-soft">Сладкие моменты в красивом формате</p>
        </div>

        <nav aria-label="Покупателям">
          <p className="text-sm font-bold text-graphite">Покупателям</p>
          <ul className="mt-3 space-y-2 text-sm text-graphite-soft">
            {buyers.map((i) => (
              <li key={i.slug}><Link className="hover:text-berry" href={i.path}>{i.title}</Link></li>
            ))}
          </ul>
        </nav>

        <nav aria-label="О компании">
          <p className="text-sm font-bold text-graphite">О компании</p>
          <ul className="mt-3 space-y-2 text-sm text-graphite-soft">
            {company.map((i) => (
              <li key={i.slug}><Link className="hover:text-berry" href={i.path}>{i.title}</Link></li>
            ))}
          </ul>
        </nav>

        <div>
          <p className="text-sm font-bold text-graphite">Мы в соцсетях</p>
          <div className="mt-3 flex items-center gap-3">
            {/* Внешние соцсети подключаются при настройке бизнес-аккаунтов; пока — служебные точки присутствия платформы */}
            <Link href="/support" className="rounded-full p-2 bg-milk-deep text-graphite-soft hover:text-berry touch-target" aria-label="Чат поддержки" title="Чат поддержки">
              <Send className="h-5 w-5" />
            </Link>
            <Link href="/about#contact" className="rounded-full p-2 bg-milk-deep text-graphite-soft hover:text-berry touch-target" aria-label="О платформе" title="О платформе">
              <Heart className="h-5 w-5" />
            </Link>
            <Link href="/assistant" className="rounded-full p-2 bg-milk-deep text-graphite-soft hover:text-berry touch-target" aria-label="AI-помощник" title="AI-помощник">
              <span className="text-sm font-bold">AI</span>
            </Link>
          </div>
        </div>

        <div>
          <p className="text-sm font-bold text-graphite">Будьте в курсе новинок</p>
          <NewsletterForm />
        </div>
      </div>

      <div className="border-t border-line">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-4 text-xs text-warmgray">
          <p>© 2026 Conditera. Все права защищены.</p>
          <div className="flex gap-4">
            <Link href="/privacy" className="hover:text-berry">Политика конфиденциальности</Link>
            <Link href="/terms" className="hover:text-berry">Пользовательское соглашение</Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
