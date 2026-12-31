'use client';

// Номенклатура ингредиентов (ТЗ §3): справочник с ценами, единицами, аллергенами,
// поставщиком и складским остатком. Создание позиции — серверная валидация единиц.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { apiGet, apiPost } from '@/lib/api-client';
import { money } from '@/lib/money';
import { toast } from 'sonner';
import { Loader2, Plus, Search } from 'lucide-react';

type Ingredient = {
  id: string; name: string; category: string; base_unit: string; purchase_unit: string;
  purchase_factor: number; storage: string | null; shelf_life_days: number | null;
  allergens: string[]; substitution_group: string | null; supplier_name: string | null;
  price_minor: number | null; price_at: string | null; scope: string;
  physical_base: number; reserved_base: number; available_base: number;
};

const ALLERGENS = ['глютен', 'яйцо', 'молоко', 'орехи', 'арахис', 'соя', 'рыба', 'морепродукты', 'кунжут', 'сульфиты'];

export function IngredientsManager() {
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ name: '', base_unit: 'г', category: 'общее', price_rub: '', storage: '', allergens: [] as string[] });
  const [priceFor, setPriceFor] = useState<Ingredient | null>(null);
  const [newPrice, setNewPrice] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['ingredients', q],
    queryFn: () => apiGet<{ ingredients: Ingredient[] }>(`/api/ingredients${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  });

  const create = useMutation({
    mutationFn: () => apiPost<{ id: string }>('/api/ingredients', {
      name: form.name, base_unit: form.base_unit, category: form.category,
      price_rub: form.price_rub || undefined, storage: form.storage || undefined, allergens: form.allergens,
    }),
    onSuccess: (res) => {
      if (res.ok) { toast.success('Позиция создана'); setShowForm(false); setForm({ name: '', base_unit: 'г', category: 'общее', price_rub: '', storage: '', allergens: [] }); void qc.invalidateQueries({ queryKey: ['ingredients'] }); }
      else toast.error(res.error.message);
    },
  });

  const setPrice = useMutation({
    mutationFn: (args: { id: string; price: string }) => apiPost(`/api/ingredients/${args.id}/price`, { price_rub: args.price, source: 'ручной ввод' }),
    onSuccess: (res) => {
      if (res.ok) { toast.success('Цена зафиксирована, история сохранена'); setPriceFor(null); void qc.invalidateQueries({ queryKey: ['ingredients'] }); }
      else toast.error(res.error.message);
    },
  });

  const items = data?.ok ? data.data.ingredients : [];

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="relative">
          <Search className="absolute left-2 top-2.5 h-4 w-4 text-warmgray" aria-hidden />
          <input
            value={q} onChange={(e) => setQ(e.target.value)} placeholder="Поиск по названию…"
            className="w-64 rounded-xl border border-line bg-white py-2 pl-8 pr-3 text-sm text-graphite"
          />
        </label>
        <button onClick={() => setShowForm(!showForm)} className="inline-flex items-center gap-1 rounded-xl bg-caramel px-3 py-2 text-sm font-semibold text-white hover:opacity-90">
          <Plus className="h-4 w-4" aria-hidden /> Добавить позицию
        </button>
      </div>

      {showForm && (
        <form
          onSubmit={(e) => { e.preventDefault(); create.mutate(); }}
          className="mb-4 grid gap-3 rounded-2xl border border-line bg-white p-4 sm:grid-cols-2"
        >
          <label className="text-xs text-warmgray">Наименование
            <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="mt-1 block w-full rounded-lg border border-line px-3 py-2 text-sm text-graphite" placeholder="Например: Сливочное масло 82,5%" />
          </label>
          <label className="text-xs text-warmgray">Категория
            <input value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}
              className="mt-1 block w-full rounded-lg border border-line px-3 py-2 text-sm text-graphite" />
          </label>
          <label className="text-xs text-warmgray">Базовая единица
            <select value={form.base_unit} onChange={(e) => setForm({ ...form, base_unit: e.target.value })}
              className="mt-1 block w-full rounded-lg border border-line px-3 py-2 text-sm text-graphite">
              <option value="г">граммы (г)</option>
              <option value="мл">миллилитры (мл)</option>
              <option value="шт">штуки (шт)</option>
            </select>
          </label>
          <label className="text-xs text-warmgray">Закупочная цена за {form.base_unit === 'г' ? 'кг' : form.base_unit === 'мл' ? 'л' : 'шт'}, ₽
            <input value={form.price_rub} onChange={(e) => setForm({ ...form, price_rub: e.target.value })}
              className="mt-1 block w-full rounded-lg border border-line px-3 py-2 text-sm text-graphite" placeholder="450" inputMode="decimal" />
          </label>
          <label className="text-xs text-warmgray sm:col-span-2">Условия хранения
            <input value={form.storage} onChange={(e) => setForm({ ...form, storage: e.target.value })}
              className="mt-1 block w-full rounded-lg border border-line px-3 py-2 text-sm text-graphite" placeholder="+2…+6 °C, не более 10 суток" />
          </label>
          <div className="sm:col-span-2">
            <p className="text-xs text-warmgray">Аллергены</p>
            <div className="mt-1 flex flex-wrap gap-2">
              {ALLERGENS.map((a) => (
                <button type="button" key={a}
                  onClick={() => setForm((f) => ({ ...f, allergens: f.allergens.includes(a) ? f.allergens.filter((x) => x !== a) : [...f.allergens, a] }))}
                  className={`rounded-full border px-3 py-1 text-xs transition ${form.allergens.includes(a) ? 'border-caramel bg-caramel/10 text-caramel' : 'border-line text-graphite-soft'}`}>
                  {a}
                </button>
              ))}
            </div>
          </div>
          <div className="sm:col-span-2">
            <button type="submit" disabled={create.isPending} className="inline-flex items-center gap-1 rounded-xl bg-caramel px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
              {create.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} Создать позицию
            </button>
          </div>
        </form>
      )}

      {isLoading ? (
        <p className="flex items-center gap-2 text-sm text-warmgray"><Loader2 className="h-4 w-4 animate-spin" /> Загрузка номенклатуры…</p>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-line bg-white">
          <table className="w-full min-w-190 text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-warmgray">
                <th className="px-3 py-2">Наименование</th>
                <th className="px-3 py-2">Категория</th>
                <th className="px-3 py-2">Ед. учёт / закупка</th>
                <th className="px-3 py-2">Цена</th>
                <th className="px-3 py-2">Физич. / резерв / доступно</th>
                <th className="px-3 py-2">Аллергены</th>
                <th className="px-3 py-2">Скоуп</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {items.map((i) => (
                <tr key={i.id} className="border-b border-line/60 hover:bg-milk/50">
                  <td className="px-3 py-2 font-medium text-graphite">{i.name}</td>
                  <td className="px-3 py-2 text-graphite-soft">{i.category}</td>
                  <td className="px-3 py-2 text-graphite-soft">{i.base_unit} / {i.purchase_unit} (×{i.purchase_factor})</td>
                  <td className="px-3 py-2">{i.price_minor != null ? money(i.price_minor) : <span className="text-amber-700">нет цены</span>}</td>
                  <td className="px-3 py-2 text-graphite-soft">{Math.round(i.physical_base)} / {Math.round(i.reserved_base)} / {Math.round(i.available_base)} {i.base_unit}</td>
                  <td className="px-3 py-2 text-graphite-soft">{i.allergens?.length ? i.allergens.join(', ') : '—'}</td>
                  <td className="px-3 py-2 text-xs text-warmgray">{i.scope === 'global' ? 'глобальная' : i.scope === 'org' ? 'организация' : 'личная'}</td>
                  <td className="px-3 py-2">
                    <button onClick={() => { setPriceFor(i); setNewPrice(''); }} className="rounded-lg border border-line px-2 py-1 text-xs text-graphite-soft hover:border-caramel">
                      Цена
                    </button>
                  </td>
                </tr>
              ))}
              {items.length === 0 && <tr><td colSpan={8} className="px-3 py-6 text-center text-warmgray">Ничего не найдено</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {priceFor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setPriceFor(null)}>
          <div className="w-full max-w-sm rounded-2xl bg-white p-5" onClick={(e) => e.stopPropagation()}>
            <h2 className="font-display text-base font-bold text-graphite">Новая цена: {priceFor.name}</h2>
            <p className="mt-1 text-xs text-warmgray">Текущая: {priceFor.price_minor != null ? money(priceFor.price_minor) : 'не задана'} за {priceFor.purchase_unit}. История цен сохраняется.</p>
            <input value={newPrice} onChange={(e) => setNewPrice(e.target.value)} placeholder={`₽ за ${priceFor.purchase_unit}`} inputMode="decimal"
              className="mt-3 block w-full rounded-lg border border-line px-3 py-2 text-sm text-graphite" />
            <div className="mt-4 flex gap-2">
              <button onClick={() => setPrice.mutate({ id: priceFor.id, price: newPrice })} disabled={!newPrice || setPrice.isPending}
                className="flex-1 rounded-xl bg-caramel px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Сохранить</button>
              <button onClick={() => setPriceFor(null)} className="rounded-xl border border-line px-4 py-2 text-sm text-graphite-soft">Отмена</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
