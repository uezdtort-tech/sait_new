import { SupportChat } from '@/components/support-chat';
import { buildSeoMetadata } from '@/lib/seo';

export const metadata = buildSeoMetadata({ title: 'Поддержка', description: 'Поддержка Conditera: помощь покупателям и кондитерам — вопросы по заказам, заявкам, спорам и работе платформы.', path: '/support' });
export const dynamic = 'force-dynamic';

export default function SupportPage() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <h1 className="text-2xl font-bold text-graphite">Поддержка</h1>
      <p className="mt-2 text-sm text-graphite-soft">
        Realtime-чат (socket.io через основной gateway). Каждое сообщение сохраняется в базе — контекст не теряется при повторном входе.
      </p>
      <div className="mt-6">
        <SupportChat />
      </div>
    </div>
  );
}
