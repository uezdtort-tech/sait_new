'use client';

// Склад (ТЗ §6, §7): остатки (физический/резерв/доступный), журнал операций,
// поступление/закупка/списание/корректировка, потребность в закупке по активным заказам.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { apiGet, apiPost } from '@/lib/api-client';
import { money } from '@/lib/money';
import { toast } from 'sonner';
import { ArrowDownToLine, Loader2, ShoppingCart, Truck } from 'lucide-react';
import { ProcurementHub } from '@/components/production/procurement-hub';

type StockRow = {
  ingredient_id: string; name: string; category: string; base_unit: string; purchase_unit: string;
  purchase_factor: number; price_minor: number | null;
  physical_base: number; reserved_base: number; available_base: number;
};
type OpRow = {
  id: string; op: string; qty_base: number; batch_no: string | null; expires_at: string | null;
  reason: string | null; order_id: string | null; doc_no: string | null; unit_price_minor: number | null;
  created_at: string; ingredient_name: string; base_unit: string; actor_name: string; supplier_name: string | null;
};
type NeedRow = {
  ingredient_id: string; name: string; base_unit: string; purchase_unit: string;
  total_required: number; total_reserved: number; available: number; to_buy: number;
  on_order: number; incoming: number;
  price_minor: number | null; supplier_name: string | null; est_cost_minor: number;
  earliest_production_date: string | null; risk_late: boolean | null;
  orders: { order_id: string; order_number: string }[];
  supplier_options: { supplier_id: string; supplier_name: string; price_minor: number | null; lead_days: number | null; min_lot_qty: number | null; purchase_unit: string; risk_late: boolean | null }[];
};

const OP_RU: Record<string, string> = {
  receipt: 'поступление', purchase: 'закупка', writeoff: 'списание', writeoff_reserved: 'списание из резерва',
  reserve: 'резерв', unreserve: 'освобождение резерва', transfer_in: 'перемещение (приход)',
  transfer_out: 'перемещение (расход)', adjustment: 'корректировка',
};

export function WarehouseManager() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<'stock' | 'ops' | 'needs' | 'procurement'>('stock');
  const [q, setQ] = useState('');
  const [form, setForm] = useState({ ingredient_id: '', op: 'receipt', qty: '', reason: '', batch_no: '', expires_at: '', unit_price_rub: '' });

  const stock = useQuery({ queryKey: ['wh-stock', q], queryFn: () => apiGet<{ stock: StockRow[] }>(`/api/warehouse/stock${q ? `?q=${encodeURIComponent(q)}` : ''}`) });
  const ops = useQuery({ queryKey: ['wh-ops'], queryFn: () => apiGet<{ ops: OpRow[] }>('/api/warehouse/ops?limit=60') });
  const needs = useQuery({ queryKey: ['wh-needs'], queryFn: () => apiGet<{ items: NeedRow[]; summary: { positions: number; estimated_cost_minor: number } }>('/api/production/purchase-needs') });

  const doOp = useMutation({
    mutationFn: () => apiPost<{ message: string }>('/api/warehouse/ops', {
      op: form.op, ingredient_id: form.ingredient_id, qty: form.qty,
      reason: form.reason || undefined, batch_no: form.batch_no || undefined,
      expires_at: form.expires_at || undefined, unit_price_rub: form.unit_price_rub || undefined,
      idempotency_key: `${form.op}:${form.ingredient_id}:${form.qty}:${Date.now()}`,
    }),
    onSuccess: (res) => {
      if (res.ok) { toast.success(res.data.message); void qc.invalidateQueries(); setForm({ ...form, qty: '', reason: '', batch_no: '', expires_at: '', unit_price_rub: '' }); }
      else toast.error(res.error.message);
    },
  });

  const stockRows = stock.data?.ok ? stock.data.data.stock.filter((s) => s.physical_base > 0 || s.reserved_base > 0) : [];
  const allIngredients = stock.data?.ok ? stock.data.data.stock : [];
  const opRows = ops.data?.ok ? ops.data.data.ops : [];
  const needRows = needs.data?.ok ? needs.data.data.items : [];
  const needSummary = needs.data?.ok ? needs.data.data.summary : null;

  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-2">
        {([['stock', 'Остатки'], ['ops', 'Журнал операций'], ['needs', 'Потребность в закупке'], ['procurement', 'Снабжение']] as const).map(([k, label]) => (
          <button key={k} onClick={() => setTab(k)}
            className={`rounded-full border px-4 py-1.5 text-sm transition ${tab === k ? 'border-caramel bg-caramel/10 text-caramel' : 'border-line text-graphite-soft hover:border-caramel'}`}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'stock' && (
        <div>
          <div className="mb-3 rounded-2xl border border-line bg-white p-4">
            <p className="mb-2 flex items-center gap-1 text-sm font-semibold text-graphite"><ArrowDownToLine className="h-4 w-4 text-caramel" aria-hidden /> Поступление / закупка / списание</p>
            <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
              <select value={form.op} onChange={(e) => setForm({ ...form, op: e.target.value })} className="rounded-lg border border-line px-2 py-2 text-sm text-graphite" aria-label="Тип операции">
                <option value="receipt">Поступление</option>
                <option value="purchase">Закупка</option>
                <option value="writeoff">Списание</option>
                <option value="adjustment">Корректировка (со знаком)</option>
              </select>
              <select value={form.ingredient_id} onChange={(e) => setForm({ ...form, ingredient_id: e.target.value })} className="rounded-lg border border-line px-2 py-2 text-sm text-graphite" aria-label="Ингредиент">
                <option value="">— выберите позицию —</option>
                {allIngredients.map((i) => <option key={i.ingredient_id} value={i.ingredient_id}>{i.name}</option>)}
              </select>
              <input value={form.qty} onChange={(e) => setForm({ ...form, qty: e.target.value })} placeholder="Кол-во: 2.5 кг / 500 г / 3 шт"
                className="rounded-lg border border-line px-2 py-2 text-sm text-graphite" aria-label="Количество" />
              <input value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="Причина (для корректировки/списания)"
                className="rounded-lg border border-line px-2 py-2 text-sm text-graphite" aria-label="Причина" />
              <input value={form.batch_no} onChange={(e) => setForm({ ...form, batch_no: e.target.value })} placeholder="Партия"
                className="rounded-lg border border-line px-2 py-2 text-sm text-graphite" aria-label="Партия" />
              <input value={form.expires_at} onChange={(e) => setForm({ ...form, expires_at: e.target.value })} placeholder="Срок годности ГГГГ-ММ-ДД"
                className="rounded-lg border border-line px-2 py-2 text-sm text-graphite" aria-label="Срок годности" />
              <input value={form.unit_price_rub} onChange={(e) => setForm({ ...form, unit_price_rub: e.target.value })} placeholder="Цена закупки, ₽/ед."
                className="rounded-lg border border-line px-2 py-2 text-sm text-graphite" aria-label="Цена закупки" />
              <button onClick={() => doOp.mutate()} disabled={!form.ingredient_id || !form.qty || doOp.isPending}
                className="inline-flex items-center justify-center gap-1 rounded-lg bg-caramel px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">
                {doOp.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} Провести
              </button>
            </div>
            <p className="mt-2 text-xs text-warmgray">Остатки меняются только журналом операций — произвольное редактирование чисел невозможно. Корректировка требует причины; количество со знаком (например «-200 г»).</p>
          </div>

          <label className="relative mb-2 block">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Поиск остатка…"
              className="w-64 rounded-xl border border-line bg-white py-2 pl-3 pr-3 text-sm text-graphite" />
          </label>
          <div className="overflow-x-auto rounded-2xl border border-line bg-white">
            <table className="w-full min-w-160 text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-warmgray">
                  <th className="px-3 py-2">Позиция</th>
                  <th className="px-3 py-2">Физический</th>
                  <th className="px-3 py-2">Зарезервировано</th>
                  <th className="px-3 py-2">Доступно</th>
                  <th className="px-3 py-2">Цена закупки</th>
                </tr>
              </thead>
              <tbody>
                {stockRows.map((s) => (
                  <tr key={s.ingredient_id} className="border-b border-line/60">
                    <td className="px-3 py-2 font-medium text-graphite">{s.name}</td>
                    <td className="px-3 py-2">{Math.round(s.physical_base).toLocaleString('ru-RU')} {s.base_unit}</td>
                    <td className="px-3 py-2 text-amber-700">{Math.round(s.reserved_base).toLocaleString('ru-RU')} {s.base_unit}</td>
                    <td className="px-3 py-2 text-green-700">{Math.round(s.available_base).toLocaleString('ru-RU')} {s.base_unit}</td>
                    <td className="px-3 py-2 text-graphite-soft">{s.price_minor != null ? `${money(s.price_minor)}/${s.purchase_unit}` : '—'}</td>
                  </tr>
                ))}
                {stockRows.length === 0 && <tr><td colSpan={5} className="px-3 py-6 text-center text-warmgray">Остатков нет — оформите поступление или закупку</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'ops' && (
        <div className="overflow-x-auto rounded-2xl border border-line bg-white">
          <table className="w-full min-w-200 text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-warmgray">
                <th className="px-3 py-2">Когда</th>
                <th className="px-3 py-2">Операция</th>
                <th className="px-3 py-2">Позиция</th>
                <th className="px-3 py-2">Кол-во</th>
                <th className="px-3 py-2">Причина / документ</th>
                <th className="px-3 py-2">Кто</th>
              </tr>
            </thead>
            <tbody>
              {opRows.map((o) => (
                <tr key={o.id} className="border-b border-line/60">
                  <td className="px-3 py-2 text-xs text-warmgray">{new Date(o.created_at).toLocaleString('ru-RU')}</td>
                  <td className="px-3 py-2">{OP_RU[o.op] ?? o.op}</td>
                  <td className="px-3 py-2 text-graphite">{o.ingredient_name}</td>
                  <td className="px-3 py-2">{Number(o.qty_base).toLocaleString('ru-RU')} {o.base_unit}</td>
                  <td className="px-3 py-2 text-xs text-graphite-soft">
                    {o.reason ?? '—'}{o.doc_no ? ` · док. ${o.doc_no}` : ''}{o.supplier_name ? ` · ${o.supplier_name}` : ''}
                  </td>
                  <td className="px-3 py-2 text-xs text-warmgray">{o.actor_name}</td>
                </tr>
              ))}
              {opRows.length === 0 && <tr><td colSpan={6} className="px-3 py-6 text-center text-warmgray">Журнал пуст</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'needs' && (
        <div>
          {needSummary && (
            <p className="mb-3 flex items-center gap-2 text-sm text-graphite-soft">
              <ShoppingCart className="h-4 w-4 text-caramel" aria-hidden />
              Позиций к докупке: <b className="text-graphite">{needSummary.positions}</b>
              {needSummary.estimated_cost_minor > 0 && <> · примерная стоимость закупки: <b className="text-graphite">{money(needSummary.estimated_cost_minor)}</b></>}
              <span className="text-xs text-warmgray">(оценка по текущим ценам; заказ поставщику оформляется вручную)</span>
            </p>
          )}
          <div className="overflow-x-auto rounded-2xl border border-line bg-white">
            <table className="w-full min-w-200 text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-warmgray">
                  <th className="px-3 py-2">Позиция</th>
                  <th className="px-3 py-2">Требуется</th>
                  <th className="px-3 py-2">Зарезервировано</th>
                  <th className="px-3 py-2">Доступно</th>
                  <th className="px-3 py-2">Заказано у поставщиков</th>
                  <th className="px-3 py-2">Докупить</th>
                  <th className="px-3 py-2">Поставщики</th>
                  <th className="px-3 py-2">Заказы / риск</th>
                </tr>
              </thead>
              <tbody>
                {needRows.map((n) => (
                  <tr key={n.ingredient_id} className="border-b border-line/60">
                    <td className="px-3 py-2 font-medium text-graphite">{n.name}</td>
                    <td className="px-3 py-2">{Math.round(n.total_required).toLocaleString('ru-RU')} {n.base_unit}</td>
                    <td className="px-3 py-2 text-amber-700">{Math.round(n.total_reserved).toLocaleString('ru-RU')} {n.base_unit}</td>
                    <td className="px-3 py-2 text-green-700">{Math.round(n.available).toLocaleString('ru-RU')} {n.base_unit}</td>
                    <td className="px-3 py-2 text-blue-700">{Math.round(n.on_order ?? 0).toLocaleString('ru-RU')} {n.base_unit}</td>
                    <td className="px-3 py-2 font-semibold text-caramel">{Math.round(n.to_buy).toLocaleString('ru-RU')} {n.base_unit}</td>
                    <td className="px-3 py-2 text-xs text-graphite-soft">
                      {n.supplier_name ?? 'не назначен'}{n.price_minor != null ? ` · ${money(n.price_minor)}/${n.purchase_unit}` : ''}
                      {Array.isArray(n.supplier_options) && n.supplier_options.length > 0 && (
                        <span className="mt-0.5 block text-[11px] text-warmgray">
                          варианты: {n.supplier_options.slice(0, 3).map((o) => `${o.supplier_name}${o.lead_days != null ? ` (${o.lead_days} дн.)` : ''}${o.price_minor != null ? ` ${money(o.price_minor)}` : ''}${o.risk_late === true ? ' — риск опоздания' : ''}`).join('; ')}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-xs text-warmgray">
                      {n.orders.map((o) => o.order_number).join(', ')}
                      {n.risk_late === true && <span className="ml-1 font-semibold text-red-600">риск несвоевременного поступления</span>}
                      {n.earliest_production_date && <span className="block text-[11px]">производство к {String(n.earliest_production_date).slice(0, 10)}</span>}
                    </td>
                  </tr>
                ))}
                {needRows.length === 0 && <tr><td colSpan={8} className="px-3 py-6 text-center text-warmgray">Дефицита нет — всех материалов достаточно</td></tr>}
              </tbody>
            </table>
          </div>
          <p className="mt-2 flex items-center gap-1 text-xs text-warmgray"><Truck className="h-3 w-3" aria-hidden /> Платформа не размещает заказы поставщикам автоматически: список — основание для ручной закупки; поступление фиксируется в журнале.</p>
        </div>
      )}

      {tab === 'procurement' && <ProcurementHub />}
    </div>
  );
}
