'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { toast } from 'sonner';
import { apiPost } from '@/lib/api-client';

export default function ForgotPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [devToken, setDevToken] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const res = await apiPost<{ message: string; dev_token?: string; smtp_configured: boolean }>('/api/auth/recover', { email });
    setBusy(false);
    if (res.ok) {
      toast.success(res.data.message);
      if (res.data.dev_token) setDevToken(res.data.dev_token);
    } else {
      toast.error(res.error.message);
    }
  }

  return (
    <div className="mx-auto max-w-md px-4 py-12">
      <h1 className="text-2xl font-bold text-graphite-800">Восстановление пароля</h1>
      <p className="mt-1 text-sm text-graphite-600">Одноразовая ссылка/токен отправляется через настроенный SMTP. Токен действует 1 час, после смены пароля все сессии завершаются.</p>
      <form onSubmit={submit} className="mt-6 space-y-4 rounded-2xl border border-cream-300 bg-cream-100 p-6">
        <div>
          <label htmlFor="email" className="text-sm font-medium text-graphite-700">Электронная почта</label>
          <input id="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="mt-1 w-full rounded-lg border border-cream-300 bg-white p-3 text-sm" />
        </div>
        <button type="submit" disabled={busy} className="w-full rounded-xl bg-berry-600 px-6 py-3 font-medium text-white hover:bg-berry-700 disabled:opacity-50 touch-target">
          {busy ? 'Отправляем…' : 'Запросить восстановление'}
        </button>
        <p className="text-center text-sm"><Link href="/login" className="text-berry-600 hover:underline">Вернуться к входу</Link></p>
      </form>
      {devToken && (
        <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm">
          <p className="font-semibold text-amber-800">SMTP не настроен (dev-среда)</p>
          <p className="mt-1 text-amber-800">Письмо не отправлено. Для проверки сценария восстановления используйте токен:</p>
          <p className="mt-2 break-all font-mono text-xs text-graphite-700">{devToken}</p>
          <button onClick={() => router.push(`/reset?token=${encodeURIComponent(devToken)}`)} className="mt-3 rounded-lg bg-amber-600 px-4 py-2 text-sm font-medium text-white touch-target">
            Перейти к смене пароля
          </button>
        </div>
      )}
    </div>
  );
}
