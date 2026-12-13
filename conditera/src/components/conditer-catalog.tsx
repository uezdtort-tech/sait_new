'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { apiPatch, apiPost } from '@/lib/api-client';

type Product = { id: string; title: string; slug: string; price_minor: number; is_active: boolean; moderation_state: string; min_lead_hours: number; weight_g: number | null; description: string };
type Category = { id: string; title: string };

const MOD_LABEL: Record<string, string> = { draft: 'Черновик', pending: 'На модерации', approved: 'Одобрено', hidden: 'Скрыто', rejected: 'Отклонено' };

export function ConditerCatalog({ products, categories }: { products: Product[]; categories: Category[] }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ title: '', category_id: categories[0]?.id ?? '', priceRub: '', weight_g: '', min_lead_hours: '48', description: '' });

  async function createProduct(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const res = await apiPost<{ message: string }>('/api/catalog/products', {
      title: form.title,
      category_id: form.category_id,
      price_minor: Math.round(Number(form.priceRub) * 100),
      weight_g: form.weight_g ? Number(form.weight_g) : null,
      min_lead_hours: Number(form.min_lead_hours),
      description: form.description,
    });
    setBusy(false);
    if (res.ok) {
      toast.success(res.data.message);
      setShowForm(false);
      setForm({ title: '', category_id: categories[0]?.id ?? '', priceRub: '', weight_g: '', min_lead_hours: '48', description: '' });
      qc.invalidateQueries();
    } else {
      toast.error(res.error.message);
    }
  }

  async function act(productId: string, action: 'pause' | 'activate' | 'archive') {
    setBusy(true);
    const res = await apiPatch<{ message: string }>('/api/catalog/products', { product_id: productId, action });
    setBusy(false);
    if (res.ok) {
      toast.success(res.data.message);
      qc.invalidateQueries();
    } else {
      toast.error(res.error.message);
    }
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-graphite-800">Мой каталог</h1>
        <button onClick={() => setShowForm((v) => !v)} className="rounded-lg bg-berry-600 px-4 py-2 font-medium text-white hover:bg-berry-700 touch-target">
          {showForm ? 'Отмена' : '+ Новая карточка'}
        </button>
      </div>

      {showForm && (
        <form onSubmit={createProduct} className="mt-4 grid gap-3 rounded-2xl border border-cream-300 bg-cream-100 p-5 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="text-sm text-graphite-700">Название</label>
            <input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="mt-1 w-full rounded-lg border border-cream-300 bg-white p-2 text-sm" />
          </div>
          <div>
            <label className="text-sm text-graphite-700">Категория</label>
            <select required value={form.category_id} onChange={(e) => setForm({ ...form, category_id: e.target.value })} className="mt-1 w-full rounded-lg border border-cream-300 bg-white p-2 text-sm">
              {categories.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
            </select>
          </div>
          <div>
            <label className="text-sm text-graphite-700">Цена, ₽</label>
            <input required type="number" min="0" step="50" value={form.priceRub} onChange={(e) => setForm({ ...form, priceRub: e.target.value })} className="mt-1 w-full rounded-lg border border-cream-300 bg-white p-2 text-sm" />
          </div>
          <div>
            <label className="text-sm text-graphite-700">Вес, г (необязательно)</label>
            <input type="number" min="0" value={form.weight_g} onChange={(e) => setForm({ ...form, weight_g: e.target.value })} className="mt-1 w-full rounded-lg border border-cream-300 bg-white p-2 text-sm" />
          </div>
          <div>
            <label className="text-sm text-graphite-700">Срок изготовления, ч</label>
            <input required type="number" min="1" value={form.min_lead_hours} onChange={(e) => setForm({ ...form, min_lead_hours: e.target.value })} className="mt-1 w-full rounded-lg border border-cream-300 bg-white p-2 text-sm" />
          </div>
          <div className="sm:col-span-2">
            <label className="text-sm text-graphite-700">Описание, состав и аллергены</label>
            <textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={3} className="mt-1 w-full rounded-lg border border-cream-300 bg-white p-2 text-sm" />
          </div>
          <button type="submit" disabled={busy} className="rounded-lg bg-emerald-600 px-4 py-2 font-medium text-white hover:bg-emerald-700 disabled:opacity-50 sm:col-span-2 touch-target">
            {busy ? 'Сохраняем…' : 'Создать карточку (на модерацию)'}
          </button>
        </form>
      )}

      <div className="mt-6 space-y-3">
        {products.length === 0 ? (
          <p className="rounded-xl border border-cream-300 bg-cream-100 p-6 text-sm text-graphite-600">Карточек пока нет. Создайте первую — она отправится на модерацию.</p>
        ) : (
          products.map((p) => (
            <article key={p.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-cream-300 bg-cream-100 p-4">
              <div>
                <p className="font-semibold text-graphite-800">{p.title}</p>
                <p className="text-sm text-graphite-600">
                  {new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 0 }).format(p.price_minor / 100)} · от {p.min_lead_hours} ч · {MOD_LABEL[p.moderation_state] ?? p.moderation_state} · {p.is_active ? 'в продаже' : 'на паузе'}
                </p>
              </div>
              <div className="flex gap-2 text-sm">
                {p.moderation_state === 'approved' && !p.is_active && (
                  <button onClick={() => act(p.id, 'activate')} disabled={busy} className="rounded-lg bg-emerald-600 px-3 py-2 text-white hover:bg-emerald-700 touch-target">Включить</button>
                )}
                {p.is_active && (
                  <button onClick={() => act(p.id, 'pause')} disabled={busy} className="rounded-lg border border-amber-500 px-3 py-2 text-amber-700 hover:bg-amber-50 touch-target">Пауза</button>
                )}
                <button onClick={() => act(p.id, 'archive')} disabled={busy} className="rounded-lg border border-stone-400 px-3 py-2 text-stone-600 hover:bg-stone-50 touch-target">В архив</button>
              </div>
            </article>
          ))
        )}
      </div>
    </div>
  );
}
