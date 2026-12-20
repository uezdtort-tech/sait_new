'use client';

// Personal Moments: планировщик подготовки к событиям. План → чек-лист позиций (задачи и
// ссылки на товары каталога). Переход к заказу — явный: кнопка ведёт в каталог к товару;
// цена и сроки проверяются при оформлении заказа, план не обещает доступность.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { apiGet, apiPost, apiPatch, apiDelete } from '@/lib/api-client';
import { toast } from 'sonner';
import { CalendarDays, Check, Plus, Trash2, Loader2 } from 'lucide-react';

type PlanItem = { id: string; kind: string; title: string; done: boolean; catalog_product_id: string | null; order_id: string | null; due_at: string | null; sort: number };
type PlanItemSlug = PlanItem & { product_slug?: string };
type Plan = { id: string; title: string; event_date: string | null; guests: number | null; notes: string | null; status: string; items: PlanItem[] };

export function MomentsPanel() {
  const qc = useQueryClient();
  const [newTitle, setNewTitle] = useState('');
  const [newDate, setNewDate] = useState('');
  const [newGuests, setNewGuests] = useState('');
  const [itemTitle, setItemTitle] = useState<Record<string, string>>({});
  const [itemProduct, setItemProduct] = useState<Record<string, string>>({});

  const plans = useQuery({ queryKey: ['moments'], queryFn: () => apiGet<{ plans: Plan[] }>('/api/moments/plans') });
  const products = useQuery({ queryKey: ['moments-products'], queryFn: () => apiGet<{ products: { product_id: string; slug: string; title: string }[] }>('/api/catalog/options') });

  const invalidate = () => qc.invalidateQueries({ queryKey: ['moments'] });

  const createPlan = useMutation({
    mutationFn: () => apiPost<{ message: string }>('/api/moments/plans', { title: newTitle, event_date: newDate || undefined, guests: newGuests ? Number(newGuests) : undefined }),
    onSuccess: (res) => {
      if (res.ok) { toast.success(res.data.message); setNewTitle(''); setNewDate(''); setNewGuests(''); invalidate(); }
      else toast.error(res.error.message);
    },
  });
  const deletePlan = useMutation({
    mutationFn: (id: string) => apiDelete<{ message: string }>(`/api/moments/plans/${id}`),
    onSuccess: (res) => {
      if (res.ok) { toast.success(res.data.message); invalidate(); } else toast.error(res.error.message);
    },
  });
  const planPatch = useMutation({
    mutationFn: (p: { id: string; status: string }) => apiPatch<{ message: string }>(`/api/moments/plans/${p.id}`, { status: p.status }),
    onSuccess: (res) => {
      if (res.ok) { toast.success(res.data.message); invalidate(); } else toast.error(res.error.message);
    },
  });
  const addItem = useMutation({
    mutationFn: (p: { planId: string; kind: 'task' | 'product'; title: string; productId?: string }) =>
      apiPost<{ message: string }>(`/api/moments/plans/${p.planId}/items`, {
        kind: p.kind, title: p.title,
        catalog_product_id: p.kind === 'product' ? p.productId : undefined,
      }),
    onSuccess: (res) => {
      if (res.ok) { toast.success(res.data.message); invalidate(); } else toast.error(res.error.message);
    },
  });
  const toggleItem = useMutation({
    mutationFn: (p: { planId: string; itemId: string; done: boolean }) =>
      apiPatch<{ message: string }>(`/api/moments/plans/${p.planId}/items`, { item_id: p.itemId, done: p.done }),
    onSuccess: (res) => {
      if (res.ok) invalidate(); else toast.error(res.error.message);
    },
  });
  const removeItem = useMutation({
    mutationFn: (p: { planId: string; itemId: string }) => apiDelete<{ message: string }>(`/api/moments/plans/${p.planId}/items?item_id=${p.itemId}`),
    onSuccess: (res) => {
      if (res.ok) invalidate(); else toast.error(res.error.message);
    },
  });

  return (
    <section aria-label="Планирование событий" className="card p-4">
      <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-graphite">
        <CalendarDays size={18} className="text-berry" aria-hidden /> Personal Moments — подготовка к событиям
      </h2>
      <p className="mt-1 text-sm text-warmgray">
        План мероприятий с задачами и товарами. Заказ создаётся отдельно — цена и сроки проверяются при оформлении.
      </p>

      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <input
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
          placeholder="Например: День рождения мамы"
          className="input-base flex-1"
          aria-label="Название события"
        />
        <input
          type="date"
          value={newDate}
          onChange={(e) => setNewDate(e.target.value)}
          className="input-base sm:w-40"
          aria-label="Дата события"
        />
        <input
          type="number"
          min={1}
          max={500}
          value={newGuests}
          onChange={(e) => setNewGuests(e.target.value)}
          placeholder="Гостей"
          className="input-base sm:w-24"
          aria-label="Количество гостей"
        />
        <button
          onClick={() => createPlan.mutate()}
          disabled={!newTitle.trim() || createPlan.isPending}
          className="rounded-lg bg-berry px-4 py-2 text-sm font-medium text-white hover:bg-berry-deep disabled:opacity-50 touch-target"
        >
          Создать план
        </button>
      </div>

      {plans.isLoading && <p className="mt-3 flex items-center gap-2 text-sm text-warmgray"><Loader2 className="h-4 w-4 animate-spin" /> Загрузка…</p>}

      <div className="mt-4 space-y-4">
        {plans.data?.ok && plans.data.data.plans.map((plan) => (
          <div key={plan.id} className="rounded-xl border border-line bg-milk p-3" aria-label={`План ${plan.title}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-medium text-graphite">{plan.title}</p>
                <p className="text-xs text-warmgray">
                  {plan.event_date ? `Событие: ${plan.event_date}` : 'Дата не указана'}
                  {plan.guests ? ` · ${plan.guests} гостей` : ''}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {plan.status === 'planning' && (
                  <button onClick={() => planPatch.mutate({ id: plan.id, status: 'completed' })} className="rounded-lg border border-emerald-600 px-3 py-1.5 text-xs text-emerald-700 hover:bg-emerald-50 touch-target">
                    Отметить завершённым
                  </button>
                )}
                <button onClick={() => deletePlan.mutate(plan.id)} className="rounded-lg border border-stone-300 p-1.5 text-stone-500 hover:bg-stone-50 touch-target" aria-label={`Удалить план ${plan.title}`}>
                  <Trash2 size={14} aria-hidden />
                </button>
              </div>
            </div>

            <ul className="mt-2 space-y-1">
              {plan.items.map((it) => (
                <li key={it.id} className="flex items-center gap-2 rounded-lg bg-white px-3 py-2">
                  <button
                    onClick={() => toggleItem.mutate({ planId: plan.id, itemId: it.id, done: !it.done })}
                    className={`rounded-full border p-1 touch-target ${it.done ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-stone-300 text-transparent hover:border-emerald-500'}`}
                    aria-label={it.done ? `Снять отметку: ${it.title}` : `Выполнено: ${it.title}`}
                    aria-pressed={it.done}
                  >
                    <Check size={12} aria-hidden />
                  </button>
                  <span className={`flex-1 text-sm ${it.done ? 'text-warmgray line-through' : 'text-graphite'}`}>{it.title}</span>
                  {it.catalog_product_id && (() => {
                    const slug = products.data?.ok
                      ? products.data.data.products.find((p) => p.product_id === it.catalog_product_id)?.slug
                      : undefined;
                    return slug ? (
                      <a href={`/product/${slug}`} className="text-xs font-medium text-berry hover:underline">к изделию →</a>
                    ) : null;
                  })()}
                  <button onClick={() => removeItem.mutate({ planId: plan.id, itemId: it.id })} className="text-stone-400 hover:text-red-600 touch-target" aria-label={`Удалить позицию ${it.title}`}>
                    <Trash2 size={13} aria-hidden />
                  </button>
                </li>
              ))}
            </ul>

            <div className="mt-2 flex flex-col gap-2 sm:flex-row">
              <input
                value={itemTitle[plan.id] ?? ''}
                onChange={(e) => setItemTitle((m) => ({ ...m, [plan.id]: e.target.value }))}
                placeholder="Задача: например, «выбрать торт»"
                className="input-base flex-1"
                aria-label={`Новая позиция плана ${plan.title}`}
              />
              <select
                value={itemProduct[plan.id] ?? ''}
                onChange={(e) => setItemProduct((m) => ({ ...m, [plan.id]: e.target.value }))}
                className="input-base sm:w-56"
                aria-label="Изделие из каталога"
              >
                <option value="">— без привязки к изделию —</option>
                {products.data?.ok && products.data.data.products.map((p) => (
                  <option key={p.product_id} value={p.product_id}>{p.title}</option>
                ))}
              </select>
              <button
                onClick={() => {
                  const title = (itemTitle[plan.id] ?? '').trim();
                  const productId = itemProduct[plan.id] || '';
                  addItem.mutate({ planId: plan.id, kind: productId ? 'product' : 'task', title, productId });
                  setItemTitle((m) => ({ ...m, [plan.id]: '' }));
                }}
                disabled={!(itemTitle[plan.id] ?? '').trim() || addItem.isPending}
                className="rounded-lg border border-berry px-3 py-2 text-sm font-medium text-berry-deep hover:bg-berry-tint disabled:opacity-50 touch-target"
                aria-label={`Добавить позицию в план ${plan.title}`}
              >
                <Plus size={14} className="inline" aria-hidden /> Добавить
              </button>
            </div>
          </div>
        ))}
        {plans.data?.ok && plans.data.data.plans.length === 0 && (
          <p className="text-sm text-warmgray">Планов пока нет — создайте первый выше.</p>
        )}
      </div>
    </section>
  );
}
