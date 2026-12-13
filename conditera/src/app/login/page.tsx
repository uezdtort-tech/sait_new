'use client';

import { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { toast } from 'sonner';
import { apiPost } from '@/lib/api-client';

export default function LoginPage() {
  const router = useRouter();
  const sp = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const res = await apiPost('/api/auth/login', { email, password });
    setBusy(false);
    if (res.ok) {
      router.push(sp.get('next') || '/cabinet');
      router.refresh();
    } else {
      toast.error(res.error.message);
    }
  }

  return (
    <div className="mx-auto max-w-md px-4 py-12">
      <h1 className="text-2xl font-bold text-graphite-800">Вход</h1>
      <form onSubmit={submit} className="mt-6 space-y-4 rounded-2xl border border-cream-300 bg-cream-100 p-6">
        <div>
          <label htmlFor="email" className="text-sm font-medium text-graphite-700">Электронная почта</label>
          <input id="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="mt-1 w-full rounded-lg border border-cream-300 bg-white p-3 text-sm" />
        </div>
        <div>
          <label htmlFor="password" className="text-sm font-medium text-graphite-700">Пароль</label>
          <input id="password" type="password" required value={password} onChange={(e) => setPassword(e.target.value)} className="mt-1 w-full rounded-lg border border-cream-300 bg-white p-3 text-sm" />
        </div>
        <button type="submit" disabled={busy} className="w-full rounded-xl bg-berry-600 px-6 py-3 font-medium text-white hover:bg-berry-700 disabled:opacity-50 touch-target">
          {busy ? 'Вход…' : 'Войти'}
        </button>
        <p className="text-center text-sm text-graphite-600">
          Нет аккаунта? <Link href="/register" className="text-berry-600 hover:underline">Зарегистрироваться</Link>
        </p>
        <p className="text-center text-sm">
          <Link href="/forgot" className="text-graphite-400 hover:text-berry-600">Забыли пароль?</Link>
        </p>
      </form>
      <p className="mt-4 text-xs text-graphite-400">
        OAuth (Yandex ID / VK ID / Google) — сменяемые провайдеры входа; в этой среде их секреты не настроены, доступен вход по почте.
      </p>
    </div>
  );
}
