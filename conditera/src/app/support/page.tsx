import { SupportChat } from '@/components/support-chat';

export const metadata = { title: 'Поддержка' };
export const dynamic = 'force-dynamic';

export default function SupportPage() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <h1 className="text-2xl font-bold text-graphite-800">Поддержка</h1>
      <p className="mt-2 text-sm text-graphite-600">
        Realtime-чат (socket.io через основной gateway). Каждое сообщение сохраняется в базе — контекст не теряется при повторном входе.
      </p>
      <div className="mt-6">
        <SupportChat />
      </div>
    </div>
  );
}
