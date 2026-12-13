'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { toast } from 'sonner';
import { apiPost } from '@/lib/api-client';

export default function RegisterPage() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const res = await apiPost('/api/auth/register', { email, password, display_name: name });
    setBusy(false);
    if (res.ok) {
      toast.success('Регистрация завершена — вы вошли как покупатель. Роль кондитера назначает администратор.');
      router.push('/cabinet');
      router.refresh();
    } else {
      toast.error(res.error.message);
    }
  }

  return (
    <div className="mx-auto max-w-md px-4 py-12">
      <h1 className="text-2xl font-bold text-graphite-800">Регистрация</h1>
      <p className="mt-1 text-sm text-graphite-600">Персональная учётная запись: один человек — один аккаунт. Роли (кондитер, студия, партнёр) назначаются администратором платформы.</p>
      <form onSubmit={submit} className="mt-6 space-y-4 rounded-2xl border border-cream-300 bg-cream-100 p-6">
        <div>
          <label htmlFor="name" className="text-sm font-medium text-graphite-700">Как вас зовут</label>
          <input id="name" required value={name} onChange={(e) => setName(e.target.value)} className="mt-1 w-full rounded-lg border border-cream-300 bg-white p-3 text-sm" />
        </div>
        <div>
          <label htmlFor="email" className="text-sm font-medium text-graphite-700">Электронная почта</label>
          <input id="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="mt-1 w-full rounded-lg border border-cream-300 bg-white p-3 text-sm" />
        </div>
        <div>
          <label htmlFor="password" className="text-sm font-medium text-graphite-700">Пароль (минимум 8 символов)</label>
          <input id="password" type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} className="mt-1 w-full rounded-lg border border-cream-300 bg-white p-3 text-sm" />
        </div>
        <button type="submit" disabled={busy} className="w-full rounded-xl bg-berry-600 px-6 py-3 font-medium text-white hover:bg-berry-700 disabled:opacity-50 touch-target">
          {busy ? 'Создаём аккаунт…' : 'Зарегистрироваться'}
        </button>
        <p className="text-center text-sm text-graphite-600">
          Уже есть аккаунт? <Link href="/login" className="text-berry-600 hover:underline">Войти</Link>
        </p>
      </form>
    </div>
  );
}
