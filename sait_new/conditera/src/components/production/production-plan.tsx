'use client';

// Производственный план мастерской (ТЗ §8): очередь заказов, календарь производства,
// назначение дат и исполнителей, признак ожидания закупки. Данные — /api/production/plan.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import Link from 'next/link';
import { apiGet, apiPost } from '@/lib/api-client';
import { money } from '@/lib/money';
import { toast } from 'sonner';
import { CalendarDays, Loader2, ShoppingCart, CheckCircle2, Clock } from 'lucide-react';

type PlanOrder = {
  id: string; order_number: string; status: string; total_minor: number;
  production_date: string | null; delivery_at: string | null; assigned_user_id: string | null;
  assigned_name: string | null; client_name: string; created_at: string;
  stages_total: number; stages_done: number; has_reservations: boolean;
  reservations: { ingredient_id: string; name: string; reserved: number }[] | null;
  to_buy: { ingredient_id: string; name: string; required: number; reserved: number; available: number; to_buy: number }[] | null;
};
type PlanData = {
  orders: PlanOrder[];
  summary: { total: number; waiting_purchase: number; ready_to_produce: number; in_progress: number };
};

const STATUS_RU: Record<string, string> = {
  new: 'новый', awaiting_payment: 'ждёт оплату', payment_reported: 'заявлен платёж',
  payment_confirmed: 'оплачен', in_progress: 'в производстве',
};
const fmtDate = (d: string | null) => (d ? new Date(d).toLocaleDateString('ru-RU') : '—');

function stageColor(o: PlanOrder): string {
  const waiting = (o.to_buy?.length ?? 0) > 0;
  if (o.status === 'in_progress') return 'bg-blue-50 text-blue-700 border-blue-200';
  if (waiting) return 'bg-amber-50 text-amber-800 border-amber-200';
  if (o.stages_total > 0 && o.stages_done >= o.stages_total) return 'bg-green-50 text-green-700 border-green-200';
  return 'bg-white text-graphite border-line';
}

function MonthCalendar({ orders, onPick }: { orders: PlanOrder[]; onPick: (date: string) => void }) {
  const [cursor, setCursor] = useState(() => { const d = new Date(); return { y: d.getFullYear(), m: d.getMonth() }; });
  const first = new Date(cursor.y, cursor.m, 1);
  const days = new Date(cursor.y, cursor.m + 1, 0).getDate();
  const lead = (first.getDay() + 6) % 7; // понедельник = 0
  const byDate = new Map<string, PlanOrder[]>();
  for (const o of orders) {
    const d = o.production_date ?? (o.delivery_at ? o.delivery_at.slice(0, 10) : null);
    if (!d) continue;
    const arr = byDate.get(d) ?? [];
    arr.push(o);
    byDate.set(d, arr);
  }
  const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  return (
    <div className="rounded-2xl border border-line bg-white p-4">
      <div className="mb-3 flex items-center justify-between">
        <button className="rounded-lg px-2 py-1 text-sm text-graphite-soft hover:bg-milk" onClick={() => setCursor((c) => c.m === 0 ? { y: c.y - 1, m: 11 } : { ...c, m: c.m - 1 })} aria-label="Предыдущий месяц">←</button>
        <p className="font-display text-sm font-semibold text-graphite">{first.toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' })}</p>
        <button className="rounded-lg px-2 py-1 text-sm text-graphite-soft hover:bg-milk" onClick={() => setCursor((c) => c.m === 11 ? { y: c.y + 1, m: 0 } : { ...c, m: c.m + 1 })} aria-label="Следующий месяц">→</button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-xs text-warmgray">
        {['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map((d) => <div key={d} className="py-1">{d}</div>)}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {cells.map((day, idx) => {
          if (day == null) return <div key={`e${idx}`} />;
          const dateStr = `${cursor.y}-${String(cursor.m + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
          const list = byDate.get(dateStr) ?? [];
          return (
            <button
              key={dateStr}
              onClick={() => onPick(dateStr)}
              className={`min-h-16 rounded-lg border p-1 text-left text-xs transition hover:border-caramel ${list.length ? 'border-line bg-milk' : 'border-transparent'}`}
            >
              <span className="font-semibold text-graphite">{day}</span>
              {list.slice(0, 2).map((o) => (
                <p key={o.id} className={`mt-0.5 truncate rounded px-1 py-0.5 border ${stageColor(o)}`}>{o.order_number}</p>
              ))}
              {list.length > 2 && <p className="mt-0.5 text-[10px] text-warmgray">+{list.length - 2}</p>}
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-warmgray">Клик по дню — установить производственную дату выбранному заказу.</p>
    </div>
  );
}

export function ProductionPlan() {
  const qc = useQueryClient();
  const [view, setView] = useState<'all' | 'waiting_purchase' | 'ready_to_produce'>('all');
  const [selected, setSelected] = useState<string | null>(null);
  const [assigneeId, setAssigneeId] = useState('');
  const { data, isLoading } = useQuery({
    queryKey: ['production-plan', view],
    queryFn: () => apiGet<PlanData>(`/api/production/plan?view=${view}`),
  });

  const setDate = useMutation({
    mutationFn: (args: { id: string; date: string | null }) =>
      apiPost<{ message: string }>(`/api/orders/${args.id}/production-plan`, { production_date: args.date }),
    onSuccess: (res) => {
      if (res.ok) { toast.success(res.data.message); void qc.invalidateQueries({ queryKey: ['production-plan'] }); }
      else toast.error(res.error.message);
    },
  });
  const assign = useMutation({
    mutationFn: (args: { id: string; user_id: string }) =>
      apiPost(`/api/orders/${args.id}/assign`, { user_id: args.user_id }),
    onSuccess: (res) => {
      if (res.ok) { toast.success('Ответственный назначен'); void qc.invalidateQueries({ queryKey: ['production-plan'] }); setSelected(null); }
      else toast.error(res.error.message);
    },
  });

  const orders = data?.ok ? data.data.orders : [];
  const summary = data?.ok ? data.data.summary : null;
  const selectedOrder = orders.find((o) => o.id === selected) ?? null;

  return (
    <div>
      {summary && (
        <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            { label: 'Всего в плане', value: summary.total, icon: CalendarDays },
            { label: 'Ожидают закупки', value: summary.waiting_purchase, icon: ShoppingCart },
            { label: 'Готовы к производству', value: summary.ready_to_produce, icon: CheckCircle2 },
            { label: 'В производстве', value: summary.in_progress, icon: Clock },
          ].map((c) => (
            <div key={c.label} className="rounded-2xl border border-line bg-white p-3">
              <c.icon className="h-4 w-4 text-caramel" aria-hidden />
              <p className="mt-1 font-display text-xl font-bold text-graphite">{c.value}</p>
              <p className="text-xs text-warmgray">{c.label}</p>
            </div>
          ))}
        </div>
      )}

      <div className="mb-4 grid gap-4 lg:grid-cols-[1fr_1.2fr]">
        <MonthCalendar
          orders={orders}
          onPick={(date) => {
            if (!selectedOrder) { toast.info('Выберите заказ в очереди справа, затем день в календаре'); return; }
            setDate.mutate({ id: selectedOrder.id, date });
          }}
        />

        <div className="rounded-2xl border border-line bg-white p-4">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            {([['all', 'Все'], ['waiting_purchase', 'Ожидают закупки'], ['ready_to_produce', 'Готовы к производству']] as const).map(([k, label]) => (
              <button key={k} onClick={() => setView(k)}
                className={`rounded-full border px-3 py-1 text-xs transition ${view === k ? 'border-caramel bg-caramel/10 text-caramel' : 'border-line text-graphite-soft hover:border-caramel'}`}>
                {label}
              </button>
            ))}
          </div>
          {isLoading ? (
            <p className="flex items-center gap-2 text-sm text-warmgray"><Loader2 className="h-4 w-4 animate-spin" /> Загрузка плана…</p>
          ) : orders.length === 0 ? (
            <p className="text-sm text-warmgray">Заказов с производственной спецификацией в плане нет. Принятые заказы из конструктора появятся здесь автоматически.</p>
          ) : (
            <ul className="space-y-2">
              {orders.map((o) => (
                <li key={o.id}
                  className={`rounded-xl border p-3 transition ${selected === o.id ? 'border-caramel bg-caramel/5' : 'border-line'}`}>
                  <button className="w-full text-left" onClick={() => setSelected(selected === o.id ? null : o.id)}>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-display text-sm font-semibold text-graphite">{o.order_number}</span>
                      <span className="rounded-full bg-milk px-2 py-0.5 text-[11px] text-graphite-soft">{STATUS_RU[o.status] ?? o.status}</span>
                      {(o.to_buy?.length ?? 0) > 0 && (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] text-amber-800">ожидает закупки: {o.to_buy!.length}</span>
                      )}
                      {o.stages_total > 0 && o.stages_done >= o.stages_total && (
                        <span className="rounded-full bg-green-100 px-2 py-0.5 text-[11px] text-green-700">этапы выполнены</span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-warmgray">
                      Покупатель: {o.client_name} · Производство: {fmtDate(o.production_date)} · Выдача: {fmtDate(o.delivery_at)} · {money(o.total_minor)}
                      {o.assigned_name ? ` · Исполнитель: ${o.assigned_name}` : ''}
                    </p>
                    <p className="mt-1 text-xs text-graphite-soft">Этапы: {o.stages_done}/{o.stages_total} · Резервы: {o.has_reservations ? 'есть' : 'нет'}</p>
                  </button>
                  {selected === o.id && (
                    <div className="mt-3 space-y-3 border-t border-line pt-3">
                      {(o.to_buy?.length ?? 0) > 0 && (
                        <div className="rounded-lg bg-amber-50 p-2 text-xs text-amber-800">
                          <p className="font-semibold">Докупить:</p>
                          {o.to_buy!.map((t) => (
                            <p key={t.ingredient_id}>{t.name}: требуется {Math.round(t.required)}, доступно {Math.round(t.available)}, докупить {Math.round(t.to_buy)} (баз. ед.)</p>
                          ))}
                        </div>
                      )}
                      <div className="flex flex-wrap items-end gap-2">
                        <label className="text-xs text-warmgray">
                          Назначить исполнителя (ID пользователя организации)
                          <input value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)} placeholder="uuid сотрудника"
                            className="mt-1 block w-72 rounded-lg border border-line bg-white px-2 py-1.5 text-xs text-graphite" />
                        </label>
                        <button
                          onClick={() => assigneeId && assign.mutate({ id: o.id, user_id: assigneeId })}
                          disabled={!assigneeId || assign.isPending}
                          className="rounded-lg border border-caramel bg-caramel/10 px-3 py-1.5 text-xs font-semibold text-caramel disabled:opacity-40">
                          Назначить
                        </button>
                        <span className="text-[11px] text-warmgray">Дата производства — кликом по календарю</span>
                      </div>
                      <Link href={`/workshop/orders/${o.id}`} className="inline-block rounded-lg bg-caramel px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90">
                        Открыть производственную карточку →
                      </Link>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
