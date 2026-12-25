'use client';

// Обслуживание и экология завершённого заказа:
// 1) обращение по заказу — service-тред в существующем чате (виден обеим сторонам заказа);
// 2) эко-события — журнал фактов: упаковка, возвратная тара, сортировка, переработка.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiGet, apiPost } from '@/lib/api-client';
import { toast } from 'sonner';
import Link from 'next/link';
import { Leaf, LifeBuoy, Loader2 } from 'lucide-react';

type EcoEvent = { id: string; kind_ru: string; item_title: string; note: string | null; created_at: string; actor_name?: string };

export function OrderServiceEco({ orderId, myRole }: { orderId: string; myRole: 'client' | 'conditer' }) {
  const qc = useQueryClient();
  const router = useRouter();
  const [serviceOpen, setServiceOpen] = useState(false);
  const [serviceText, setServiceText] = useState('');

  const eco = useQuery({
    queryKey: ['eco', orderId],
    queryFn: () => apiGet<{ events: EcoEvent[] }>(`/api/orders/${orderId}/eco`),
  });

  const createService = useMutation({
    mutationFn: () =>
      apiPost<{ thread_id: string; message: string }>('/api/chat/threads', {
        subject: myRole === 'client' ? 'Вопрос по заказу после получения' : 'Сопровождение выполненного заказа',
        first_message: serviceText,
        order_id: orderId,
      }),
    onSuccess: (res) => {
      if (res.ok) {
        toast.success(res.data.message);
        setServiceOpen(false);
        setServiceText('');
        router.push(`/support?thread=${res.data.thread_id}`);
      } else {
        toast.error(res.error.message);
      }
    },
  });

  const ecoAdd = useMutation({
    mutationFn: (kind: string) => apiPost<{ message: string; kind_ru: string }>(`/api/orders/${orderId}/eco`, { kind, item_title: 'Упаковка и тара заказа' }),
    onSuccess: (res) => {
      if (res.ok) {
        toast.success(res.data.message);
        qc.invalidateQueries({ queryKey: ['eco', orderId] });
      } else {
        toast.error(res.error.message);
      }
    },
  });

  const events = eco.data?.ok ? eco.data.data.events : [];

  return (
    <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3" aria-label="Обслуживание и экология заказа">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-sm font-medium text-emerald-900">
          <LifeBuoy size={14} aria-hidden /> Обслуживание и экология
        </p>
        <button
          onClick={() => setServiceOpen((v) => !v)}
          className="rounded-lg border border-emerald-600 px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100 touch-target"
        >
          {serviceOpen ? 'Отменить обращение' : 'Обращение по заказу'}
        </button>
      </div>
      {serviceOpen && (
        <div className="mt-2">
          <textarea
            value={serviceText}
            onChange={(e) => setServiceText(e.target.value)}
            placeholder="Что случилось с изделием или что нужно сопровождать? Обращение увидят вы и исполнитель."
            className="w-full rounded-lg border border-line bg-white p-2 text-sm"
            rows={3}
            aria-label="Текст обращения по заказу"
          />
          <button
            onClick={() => createService.mutate()}
            disabled={serviceText.trim().length < 10 || createService.isPending}
            className="mt-1 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-800 disabled:opacity-50 touch-target"
          >
            Отправить в чат заказа
          </button>
        </div>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1 text-xs text-emerald-900"><Leaf size={12} aria-hidden /> Эко-факты:</span>
        {[
          ['reusable_container_return', 'Тара возвращена'],
          ['packaging_return', 'Упаковка сдана'],
          ['waste_sorted', 'Отходы рассортированы'],
          ['recycling_requested', 'Запросить переработку'],
        ].map(([kind, label]) => (
          <button
            key={kind}
            onClick={() => ecoAdd.mutate(kind as string)}
            disabled={ecoAdd.isPending}
            className="rounded-full border border-emerald-300 bg-white px-3 py-1 text-xs text-emerald-800 hover:border-emerald-500 disabled:opacity-50 touch-target"
            aria-label={`Факт: ${label}`}
          >
            {label}
          </button>
        ))}
        {eco.isLoading && <Loader2 size={12} className="animate-spin text-emerald-700" aria-hidden />}
      </div>
      {events.length > 0 && (
        <ul className="mt-2 space-y-1">
          {events.map((e) => (
            <li key={e.id} className="text-xs text-emerald-900">
              {e.kind_ru} · {e.item_title}{e.note ? ` — ${e.note}` : ''} · {new Date(e.created_at).toLocaleString('ru-RU')}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-1 text-[11px] text-emerald-800/70">
        Обращения и эко-факты хранятся на сервере и видны обеим сторонам заказа. <Link href="/support" className="underline">Все обращения — в чате</Link>.
      </p>
    </div>
  );
}
