'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { apiPatch } from '@/lib/api-client';

const ROLE_TITLES: Record<string, string> = {
  client: 'Покупатель', conditer: 'Кондитер', studio: 'Студия', admin: 'Администратор', moderator: 'Модератор',
  support: 'Поддержка', partner: 'Партнёр лояльности', super_admin: 'Владелец платформы',
};

export function ProfileForm({ initial, ownedRoles, allRoleSlugs }: {
  initial: { display_name: string; city: string; phone: string; active_role_context: string };
  ownedRoles: string[];
  allRoleSlugs: string[];
}) {
  const router = useRouter();
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const res = await apiPatch<{ profile: typeof initial; message: string }>('/api/profile', {
      display_name: form.display_name,
      city: form.city,
      phone: form.phone,
    });
    setBusy(false);
    if (res.ok) {
      toast.success(res.data.message);
      router.refresh();
    } else {
      toast.error(res.error.message);
    }
  }

  async function switchRole(role: string) {
    setBusy(true);
    const res = await apiPatch<{ message: string }>('/api/profile', { active_role_context: role });
    setBusy(false);
    if (res.ok) {
      toast.success('Активный контекст роли: ' + role);
      router.refresh();
    } else {
      toast.error(res.error.message);
    }
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-6">
      <h1 className="text-2xl font-bold text-graphite-800">Профиль и роли</h1>
      <form onSubmit={save} className="mt-6 space-y-4 rounded-2xl border border-cream-300 bg-cream-100 p-6">
        <div>
          <label htmlFor="dn" className="text-sm font-medium text-graphite-700">Имя</label>
          <input id="dn" value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} className="mt-1 w-full rounded-lg border border-cream-300 bg-white p-3 text-sm" />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="city" className="text-sm font-medium text-graphite-700">Город</label>
            <input id="city" value={form.city ?? ''} onChange={(e) => setForm({ ...form, city: e.target.value })} className="mt-1 w-full rounded-lg border border-cream-300 bg-white p-3 text-sm" />
          </div>
          <div>
            <label htmlFor="phone" className="text-sm font-medium text-graphite-700">Телефон</label>
            <input id="phone" value={form.phone ?? ''} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="mt-1 w-full rounded-lg border border-cream-300 bg-white p-3 text-sm" />
          </div>
        </div>
        <button type="submit" disabled={busy} className="rounded-xl bg-berry-600 px-6 py-3 font-medium text-white hover:bg-berry-700 disabled:opacity-50 touch-target">
          {busy ? 'Сохраняем…' : 'Сохранить'}
        </button>
      </form>

      <section className="mt-8 rounded-2xl border border-cream-300 bg-cream-100 p-6">
        <h2 className="text-lg font-semibold text-graphite-800">Рабочие контексты</h2>
        <p className="mt-1 text-sm text-graphite-600">
          Один человек может иметь несколько ролей и переключать рабочий контекст. Полномочия всегда проверяются сервером;
          назначение новых ролей — только администратором платформы.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          {ownedRoles.map((r) => (
            <button
              key={r}
              onClick={() => switchRole(r)}
              disabled={busy}
              className={`rounded-lg px-4 py-2 text-sm touch-target ${form.active_role_context === r ? 'bg-berry-600 text-white' : 'border border-cream-300 bg-white text-graphite-700 hover:bg-cream-200'}`}
            >
              {ROLE_TITLES[r] ?? r}
            </button>
          ))}
        </div>
        <p className="mt-3 text-xs text-graphite-400">
          Полный перечень ролей платформы: {allRoleSlugs.length}. Назначенные вам: {ownedRoles.join(', ')}.
        </p>
      </section>
    </div>
  );
}
