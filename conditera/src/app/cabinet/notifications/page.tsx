'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost } from '@/lib/api-client';
import { toast } from 'sonner';

type Notif = { id: string; title: string; body: string; link: string | null; read_at: string | null; created_at: string };
type Pref = { category: string; channel: string; enabled: boolean };
type Payload = { notifications: Notif[]; preferences: Pref[]; unread: number };

const CAT_LABEL: Record<string, string> = { security: 'Безопасность', transactional: 'Транзакционные', service: 'Сервисные', marketing: 'Маркетинговые' };
const CH_LABEL: Record<string, string> = { in_app: 'В приложении', email: 'Email', sms: 'SMS' };

export default function NotificationsPage() {
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => apiGet<Payload>('/api/notifications'),
  });

  async function setPref(category: string, channel: string, enabled: boolean) {
    const res = await apiPost<{ message: string }>('/api/notifications', { action: 'set_preference', category, channel, enabled });
    if (res.ok) {
      toast.success(res.data.message);
      qc.invalidateQueries({ queryKey: ['notifications'] });
    } else {
      toast.error(res.error.message);
      qc.invalidateQueries({ queryKey: ['notifications'] });
    }
  }

  async function readAll() {
    const res = await apiPost<{ message: string }>('/api/notifications', { action: 'read_all' });
    if (res.ok) {
      toast.success(res.data.message);
      qc.invalidateQueries({ queryKey: ['notifications'] });
    }
  }

  if (isLoading) return <p className="mx-auto max-w-3xl px-4 py-6 text-sm text-graphite-400">Загрузка…</p>;
  if (error || !data?.ok) return <p className="mx-auto max-w-3xl px-4 py-6 text-sm text-red-600">Ошибка загрузки уведомлений</p>;

  const payload = data.data;
  const cats = ['security', 'transactional', 'service', 'marketing'];
  const channels = ['in_app', 'email', 'sms'];

  return (
    <div className="mx-auto max-w-3xl px-4 py-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-graphite-800">Уведомления</h1>
        <button onClick={readAll} className="rounded-lg border border-berry-600 px-4 py-2 text-sm text-berry-700 hover:bg-berry-50 touch-target">
          Прочитать все
        </button>
      </div>

      <section className="mt-6" aria-label="Центр уведомлений">
        <div className="scroll-list space-y-2 pr-2">
          {payload.notifications.length === 0 ? (
            <p className="rounded-xl border border-cream-300 bg-cream-100 p-6 text-sm text-graphite-600">Уведомлений нет. Здесь появятся события по вашим заказам.</p>
          ) : (
            payload.notifications.map((n) => (
              <article key={n.id} className={`rounded-xl border p-4 ${n.read_at ? 'border-cream-300 bg-cream-100' : 'border-berry-300 bg-berry-50'}`}>
                <p className="font-semibold text-graphite-800">{n.title}</p>
                <p className="mt-1 text-sm text-graphite-600">{n.body}</p>
                <p className="mt-1 text-xs text-graphite-400">{new Date(n.created_at).toLocaleString('ru-RU')}</p>
              </article>
            ))
          )}
        </div>
      </section>

      <section className="mt-8" aria-label="Предпочтения">
        <h2 className="text-lg font-semibold text-graphite-800">Предпочтения по каналам</h2>
        <p className="mt-1 text-sm text-graphite-400">Критические security-уведомления не отключаются.</p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-96 border-collapse text-sm">
            <thead>
              <tr>
                <th className="p-2 text-left">Категория</th>
                {channels.map((ch) => <th key={ch} className="p-2 text-center">{CH_LABEL[ch]}</th>)}
              </tr>
            </thead>
            <tbody>
              {cats.map((cat) => (
                <tr key={cat} className="border-t border-cream-300">
                  <td className="p-2 font-medium text-graphite-700">{CAT_LABEL[cat]}</td>
                  {channels.map((ch) => {
                    const pref = payload.preferences.find((p) => p.category === cat && p.channel === ch);
                    const enabled = pref?.enabled ?? true;
                    return (
                      <td key={ch} className="p-2 text-center">
                        <input
                          type="checkbox"
                          checked={enabled}
                          onChange={(e) => setPref(cat, ch, e.target.checked)}
                          disabled={cat === 'security' && ch !== 'in_app' && !pref}
                          aria-label={`${CAT_LABEL[cat]} — ${CH_LABEL[ch]}`}
                          className="h-5 w-5"
                        />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
