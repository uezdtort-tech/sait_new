'use client';

import { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import { apiPost } from '@/lib/api-client';

export default function ResetPage() {
  const router = useRouter();
  const sp = useSearchParams();
  const [token, setToken] = useState(sp.get('token') || '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const res = await apiPost<{ message: string }>('/api/auth/reset', { token, password });
    setBusy(false);
    if (res.ok) {
      toast.success(res.data.message);
      router.push('/login');
    } else {
      toast.error(res.error.message);
    }
  }

  return (
    <div className="mx-auto max-w-md px-4 py-12">
      <h1 className="text-2xl font-bold text-graphite-800">Смена пароля</h1>
      <form onSubmit={submit} className="mt-6 space-y-4 rounded-2xl border border-cream-300 bg-cream-100 p-6">
        <div>
          <label htmlFor="token" className="text-sm font-medium text-graphite-700">Токен восстановления</label>
          <input id="token" required value={token} onChange={(e) => setToken(e.target.value)} className="mt-1 w-full rounded-lg border border-cream-300 bg-white p-3 font-mono text-xs" />
        </div>
        <div>
          <label htmlFor="password" className="text-sm font-medium text-graphite-700">Новый пароль</label>
          <input id="password" type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} className="mt-1 w-full rounded-lg border border-cream-300 bg-white p-3 text-sm" />
        </div>
        <button type="submit" disabled={busy} className="w-full rounded-xl bg-berry-600 px-6 py-3 font-medium text-white hover:bg-berry-700 disabled:opacity-50 touch-target">
          {busy ? 'Сохраняем…' : 'Сменить пароль'}
        </button>
      </form>
    </div>
  );
}
