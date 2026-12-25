import Link from 'next/link';
import { BookOpenCheck, CreditCard, LifeBuoy, MessageCircleQuestion, Sparkles, Truck } from 'lucide-react';
import { SupportChat } from '@/components/support-chat';
import { buildSeoMetadata } from '@/lib/seo';

export const metadata = buildSeoMetadata({ title: 'Поддержка', description: 'Поддержка Conditera: помощь покупателям и кондитерам — вопросы по заказам, заявкам, спорам и работе платформы.', path: '/support' });
export const dynamic = 'force-dynamic';

// Быстрые ответы над чатом: типовые темы закрываются документами платформы,
// чат остаётся для личных вопросов по заказам и заявкам.
const QUICK_LINKS = [
  { href: '/faq', icon: MessageCircleQuestion, title: 'Частые вопросы', text: 'Заказ, оплата, сроки, аллергены, бонусы' },
  { href: '/payment', icon: CreditCard, title: 'Оплата и расчёты', text: 'Как устроен прямой расчёт с исполнителем' },
  { href: '/delivery', icon: Truck, title: 'Доставка', text: 'Самовывоз, курьер, пункты выдачи' },
  { href: '/terms#disputes', icon: BookOpenCheck, title: 'Споры и возвраты', text: 'Правила разрешения спорных ситуаций' },
  { href: '/assistant', icon: Sparkles, title: 'AI-помощник', text: 'Подскажет по подбору и оформлению заказа' },
];

export default function SupportPage() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <h1 className="text-2xl font-bold text-graphite">Поддержка</h1>
      <p className="mt-2 text-sm text-graphite-soft">
        Живой чат с командой платформы: история сообщений сохраняется — при повторном входе контекст
        не теряется. Ниже — быстрые ответы по типовым темам.
      </p>
      <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 grid-cols-1">
        {QUICK_LINKS.map((l) => (
          <Link key={l.href} href={l.href} className="card flex items-start gap-3 p-4 transition hover:border-berry/40">
            <l.icon className="mt-0.5 h-5 w-5 shrink-0 text-berry" aria-hidden />
            <span>
              <span className="block text-sm font-semibold text-graphite">{l.title}</span>
              <span className="mt-1 block text-xs text-graphite-soft">{l.text}</span>
            </span>
          </Link>
        ))}
      </div>
      <div className="mt-6 flex items-center gap-2 text-sm font-semibold text-graphite">
        <LifeBuoy className="h-5 w-5 text-berry" aria-hidden /> Чат поддержки
      </div>
      <div className="mt-4">
        <SupportChat />
      </div>
    </div>
  );
}
