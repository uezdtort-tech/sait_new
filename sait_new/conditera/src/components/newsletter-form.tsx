'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { apiPost } from '@/lib/api-client';

// Подписка на новинки (футер): реальное сохранение адреса с идемпотентностью
export function NewsletterForm() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const res = await apiPost<{ message: string }>('/api/newsletter', { email });
    setBusy(false);
    if (res.ok) {
      toast.success(res.data.message);
      setDone(true);
      setEmail('');
    } else {
      toast.error(res.error.message);
    }
  }

  if (done) {
    return (
      <p className="mt-3 rounded-xl bg-berry-tint p-3 text-sm text-berry">
        Вы в списке рассылки. Отписаться можно в любой момент через поддержку.
      </p>
    );
  }

  return (
    <form onSubmit={submit} className="mt-3 flex flex-wrap items-stretch gap-2">
      <input
        type="email"
        required
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="Ваш email"
        aria-label="Email для рассылки новинок"
        className="input-base min-w-28 flex-1"
      />
      <button type="submit" disabled={busy} className="btn-primary !min-h-0 py-2 text-sm">
        {busy ? '…' : 'Подписаться'}
      </button>
    </form>
  );
}
