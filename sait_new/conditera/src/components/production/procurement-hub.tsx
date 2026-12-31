'use client';

// Закупочный контур рабочего места кондитера (ТЗ §11): поставщики, каталог поставляемых
// ингредиентов, заказы поставщикам, ожидаемые поставки, приёмка, партии, контроль сроков
// годности, инвентаризация. Все действия — через существующие API и PostgreSQL;
// фиктивных данных нет: пустые разделы честно показывают отсутствие записей.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { apiGet, apiPost, apiFetch } from '@/lib/api-client';
import { money } from '@/lib/money';
import { toast } from 'sonner';
import { AlertTriangle, CalendarClock, ClipboardCheck, FileText, Loader2, PackageCheck, ShieldCheck, Truck } from 'lucide-react';

const R3 = (x: number) => Math.round(x * 1000) / 1000;
const fmtQty = (q: number, u: string) => `${R3(q).toLocaleString('ru-RU')} ${u}`;

type SupplierRow = {
  id: string; name: string; supplier_type: string; legal_name: string | null; phone: string | null; email: string | null;
  is_active: boolean; lead_days_min: number | null; lead_days_max: number | null; min_order_minor: number | null;
  payment_terms: string | null; delivery_terms: string | null; comment: string | null;
  contacts_count: number; items_count: number; priced_items: number;
};
type SupplierDetail = {
  supplier: SupplierRow & { documents: { name: string; url: string }[] };
  contacts: { id: string; name: string; role: string | null; phone: string | null; email: string | null }[];
  items: { id: string; ingredient_id: string; ingredient_name: string; article: string | null; purchase_unit: string;
           purchase_factor: number; min_lot_qty: number | null; price_minor: number | null; lead_days: number | null; is_active: boolean }[];
  price_log: { supplier_item_id: string; price_minor: number; effective_from: string; ingredient_name: string }[];
  can_manage: boolean;
};
type PoRow = {
  id: string; number: string; status: string; note: string | null; expected_delivery_date: string | null;
  created_at: string; supplier_id: string; supplier_name: string; items_count: number;
  ordered_minor: string | number; ordered_base: number; accepted_base: number; paid_minor: string | number;
  has_discrepancy: boolean;
};
type PoDetail = {
  order: PoRow & { payment_terms: string | null; lead_days_min: number | null; lead_days_max: number | null; created_by_name: string };
  items: { id: string; ingredient_id: string; ingredient_name: string; base_unit: string; qty_purchase: number;
           purchase_unit: string; purchase_factor: number; qty_base: number; unit_price_minor: number | null;
           line_total_minor: number | null; accepted_base: number; note: string | null }[];
  events: { id: string; action: string; from_status: string | null; to_status: string | null; reason: string | null; created_at: string; actor_name: string }[];
  receipts: { id: string; doc_no: string | null; doc_date: string | null; has_discrepancy: boolean; created_at: string; lines_count: number }[];
  payments: { id: string; amount_minor: number; paid_at: string; method: string; note: string | null; created_by_name: string }[];
  totals: { ordered_minor: number; received_base: number; ordered_base: number; paid_minor: number };
  can_act: boolean; can_approve: boolean; editable: boolean;
};
type NeedRow = {
  ingredient_id: string; name: string; base_unit: string; purchase_unit: string; purchase_factor: number;
  total_required: number; total_reserved: number; available: number; on_order: number; incoming: number;
  to_buy: number; price_minor: number | null; supplier_name: string | null; est_cost_minor: number;
  earliest_production_date: string | null; risk_late: boolean | null;
  orders: { order_id: string; order_number: string; production_date: string | null }[];
  supplier_options: { supplier_id: string; supplier_name: string; price_minor: number | null; lead_days: number | null;
                      min_lot_qty: number | null; purchase_unit: string; risk_late: boolean | null }[];
};
type BatchRow = {
  id: string; batch_no: string; status: string; qty_base: number; remaining_base: number;
  unit_price_minor: number | null; purchase_unit: string | null; purchase_factor: number | null;
  expires_at: string | null; storage: string | null; doc_no: string | null; is_expired: boolean; expiring_soon: boolean;
  fefo_usable: boolean; ingredient_name: string; base_unit: string; supplier_name: string | null; po_number: string | null;
};
type ReceiptRow = {
  id: string; po_id: string | null; doc_no: string | null; doc_date: string | null; has_discrepancy: boolean;
  created_at: string; supplier_name: string; lines_count: number; accepted_base: number; rejected_base: number; discrepancies: number;
};
type InvSession = {
  id: string; title: string; status: string; created_at: string; confirmed_at: string | null;
  created_by_name: string; confirmed_by_name: string | null; lines_count: number; counted: number; discrepancies: number;
};
type InvDetail = {
  session: InvSession & { expected_snapshot: { ingredient_id: string; expected_base: number }[] };
  lines: { id: string; ingredient_id: string; ingredient_name: string; base_unit: string; expected_base: number;
           counted_base: number | null; reason: string | null; current_physical_base: number; delta_vs_now: number | null }[];
  adjustments: { id: string; ingredient_name: string; qty_base: number; reason: string; created_at: string; actor_name: string }[];
  can_confirm: boolean;
};

const PO_STATUS_RU: Record<string, string> = {
  draft: 'черновик', prepared: 'подготовлен', approved: 'согласован', sent: 'отправлен',
  confirmed: 'подтверждён', partially_received: 'частично получен', received: 'получен', cancelled: 'отменён',
};
function expiryClass(expires_at: string | null, expiringSoon: boolean): string {
  if (expires_at == null) return '';
  return expiringSoon ? 'text-amber-600' : '';
}

const BATCH_STATUS_RU: Record<string, string> = {
  pending_check: 'ожидает проверки', available: 'доступна', reserved: 'зарезервирована', quarantine: 'карантин',
  blocked: 'заблокирована', depleted: 'израсходована', written_off: 'списана', expired: 'просрочена',
};

export function ProcurementHub() {
  const [tab, setTab] = useState<'needs' | 'pos' | 'incoming' | 'receipts' | 'batches' | 'inventory' | 'suppliers'>('pos');
  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-2">
        {([
          ['pos', 'Заказы поставщикам'], ['incoming', 'Ожидаемые поставки'], ['receipts', 'Приёмка'],
          ['batches', 'Партии'], ['inventory', 'Инвентаризация'], ['suppliers', 'Поставщики'],
        ] as const).map(([k, label]) => (
          <button key={k} onClick={() => setTab(k)}
            className={`rounded-full border px-4 py-1.5 text-sm transition ${tab === k ? 'border-caramel bg-caramel/10 text-caramel' : 'border-line text-graphite-soft hover:border-caramel'}`}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'pos' && <PurchaseOrdersTab />}
      {tab === 'incoming' && <IncomingTab />}
      {tab === 'receipts' && <ReceiptsTab />}
      {tab === 'batches' && <BatchesTab />}
      {tab === 'inventory' && <InventoryTab />}
      {tab === 'suppliers' && <SuppliersTab />}
    </div>
  );
}

// ================= Заказы поставщикам =================
function PurchaseOrdersTab() {
  const qc = useQueryClient();
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const pos = useQuery({ queryKey: ['proc-pos'], queryFn: () => apiGet<{ orders: PoRow[]; summary: { open: number; incoming: number; total_ordered_minor: number; total_paid_minor: number } }>('/api/procurement/purchase-orders') });
  const detail = useQuery({
    queryKey: ['proc-po', openId],
    queryFn: () => apiGet<PoDetail>(`/api/procurement/purchase-orders/${openId}`),
    enabled: !!openId,
  });

  const rows = pos.data?.ok ? pos.data.data.orders : [];
  const summary = pos.data?.ok ? pos.data.data.summary : null;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        {summary && (
          <p className="text-sm text-graphite-soft">
            Открытых документов: <b className="text-graphite">{summary.open}</b> · в пути: <b className="text-graphite">{summary.incoming}</b>
            {summary.total_ordered_minor > 0 && <> · заказано на <b className="text-graphite">{money(summary.total_ordered_minor)}</b></>}
            {summary.total_paid_minor > 0 && <> · оплачено вручную на <b className="text-graphite">{money(summary.total_paid_minor)}</b></>}
          </p>
        )}
        <button onClick={() => setCreating(true)} className="ml-auto inline-flex items-center gap-1 rounded-lg bg-caramel px-4 py-2 text-sm font-semibold text-white">
          <FileText className="h-4 w-4" aria-hidden /> Создать заказ поставщику
        </button>
      </div>
      <div className="overflow-x-auto rounded-2xl border border-line bg-white">
        <table className="w-full min-w-200 text-sm">
          <thead>
            <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-warmgray">
              <th className="px-3 py-2">Номер</th><th className="px-3 py-2">Поставщик</th><th className="px-3 py-2">Статус</th>
              <th className="px-3 py-2">Позиций</th><th className="px-3 py-2">Сумма</th><th className="px-3 py-2">Поставка к</th><th className="px-3 py-2">Создан</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((o) => (
              <tr key={o.id} onClick={() => setOpenId(o.id)} className="cursor-pointer border-b border-line/60 hover:bg-caramel/5">
                <td className="px-3 py-2 font-medium text-graphite">{o.number}{o.has_discrepancy && <AlertTriangle className="ml-1 inline h-3.5 w-3.5 text-amber-600" aria-label="есть расхождения" />}</td>
                <td className="px-3 py-2">{o.supplier_name}</td>
                <td className="px-3 py-2">{PO_STATUS_RU[o.status] ?? o.status}</td>
                <td className="px-3 py-2">{o.items_count}</td>
                <td className="px-3 py-2">{Number(o.ordered_minor) > 0 ? money(Number(o.ordered_minor)) : '—'}</td>
                <td className="px-3 py-2 text-xs">{o.expected_delivery_date ?? '—'}</td>
                <td className="px-3 py-2 text-xs text-warmgray">{new Date(o.created_at).toLocaleDateString('ru-RU')}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={7} className="px-3 py-6 text-center text-warmgray">Заказов поставщикам ещё нет — оформите из потребности в закупке</td></tr>}
          </tbody>
        </table>
      </div>

      {creating && <PoCreateDialog onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); setOpenId(id); void qc.invalidateQueries(); }} />}
      {openId && (
        <PoDetailDrawer
          id={openId}
          onClose={() => setOpenId(null)}
          detail={detail}
          onChanged={() => { void qc.invalidateQueries(); void detail.refetch(); }}
        />
      )}
    </div>
  );
}

const NEXT_STATUS_ACTION: Record<string, { to: string; label: string; approve?: boolean }[]> = {
  draft: [{ to: 'prepared', label: 'Подготовлен' }],
  prepared: [{ to: 'approved', label: 'Согласовать', approve: true }],
  approved: [{ to: 'sent', label: 'Отправлен поставщику', approve: true }],
  sent: [{ to: 'confirmed', label: 'Поставщик подтвердил', approve: true }],
  confirmed: [{ to: 'partially_received', label: 'Частично получен' }, { to: 'received', label: 'Получен полностью' }],
  partially_received: [{ to: 'received', label: 'Получен полностью' }],
};

function PoDetailDrawer({ id, onClose, detail, onChanged }: { id: string; onClose: () => void; detail: ReturnType<typeof useQuery<ApiGetResult<PoDetail>>>; onChanged: () => void }) {
  const [cancelReason, setCancelReason] = useState('');
  const [payAmount, setPayAmount] = useState('');
  const statusMut = useMutation({
    mutationFn: (args: { to: string; reason?: string }) =>
      apiPost<{ message: string }>(`/api/procurement/purchase-orders/${id}/status`, { to: args.to, reason: args.reason }),
    onSuccess: (res) => { if (res.ok) { toast.success(res.data.message); setCancelReason(''); onChanged(); } else toast.error(res.error.message); },
  });
  const payMut = useMutation({
    mutationFn: () => apiPost<{ message: string }>(`/api/procurement/purchase-orders/${id}/payments`, { amount_rub: payAmount, method: 'transfer' }),
    onSuccess: (res) => { if (res.ok) { toast.success(res.data.message); setPayAmount(''); onChanged(); } else toast.error(res.error.message); },
  });

  if (!detail.data) {
    return (
      <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4" onClick={onClose}>
        <div className="rounded-2xl bg-white p-8"><Loader2 className="h-6 w-6 animate-spin text-caramel" aria-hidden /></div>
      </div>
    );
  }
  if (!detail.data.ok) {
    return (
      <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4" onClick={onClose}>
        <div className="max-w-md rounded-2xl bg-white p-6 text-sm text-graphite">{detail.data.error.message}</div>
      </div>
    );
  }
  const d = detail.data.data;
  const st = d.order.status;
  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-black/30 p-4" onClick={onClose}>
      <div className="my-6 w-full max-w-3xl rounded-2xl bg-white p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="font-display text-lg font-bold text-graphite">Заказ {d.order.number}</h3>
            <p className="mt-0.5 text-sm text-graphite-soft">
              {d.order.supplier_name} · {PO_STATUS_RU[st] ?? st} · создал {d.order.created_by_name}
              {d.order.expected_delivery_date ? ` · поставка к ${d.order.expected_delivery_date}` : ''}
            </p>
          </div>
          <button onClick={onClose} className="rounded-lg border border-line px-3 py-1 text-sm text-graphite-soft">Закрыть</button>
        </div>

        <div className="mt-4 overflow-x-auto rounded-xl border border-line">
          <table className="w-full text-sm">
            <thead><tr className="border-b border-line bg-line/10 text-left text-xs uppercase text-warmgray">
              <th className="px-3 py-2">Позиция</th><th className="px-3 py-2">Кол-во</th><th className="px-3 py-2">Цена</th><th className="px-3 py-2">Сумма</th><th className="px-3 py-2">Принято</th>
            </tr></thead>
            <tbody>
              {d.items.map((it) => (
                <tr key={it.id} className="border-b border-line/60">
                  <td className="px-3 py-2">{it.ingredient_name}</td>
                  <td className="px-3 py-2">{fmtQty(it.qty_purchase, it.purchase_unit)} ({fmtQty(it.qty_base, it.base_unit)})</td>
                  <td className="px-3 py-2">{it.unit_price_minor != null ? `${money(it.unit_price_minor)}/${it.purchase_unit}` : '—'}</td>
                  <td className="px-3 py-2">{it.line_total_minor != null ? money(it.line_total_minor) : '—'}</td>
                  <td className="px-3 py-2 text-green-700">{fmtQty(it.accepted_base, it.base_unit)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <p className="mt-2 text-sm text-graphite-soft">
          Заказано на <b className="text-graphite">{money(d.totals.ordered_minor)}</b> · получено {fmtQty(d.totals.received_base, 'ед.')} из {fmtQty(d.totals.ordered_base, 'ед.')} ·
          оплачено вручную {money(d.totals.paid_minor)}{d.totals.ordered_minor - d.totals.paid_minor > 0 ? ` (остаток ${money(d.totals.ordered_minor - d.totals.paid_minor)})` : ''}
          {d.order.payment_terms ? ` · оплата: ${d.order.payment_terms}` : ''}
        </p>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          {(NEXT_STATUS_ACTION[st] ?? []).map((a) => (
            <button key={a.to} disabled={statusMut.isPending}
              onClick={() => statusMut.mutate({ to: a.to })}
              className="rounded-lg border border-caramel px-3 py-1.5 text-sm font-medium text-caramel hover:bg-caramel/5 disabled:opacity-40">
              {a.label}
            </button>
          ))}
          {['draft', 'prepared', 'approved', 'sent', 'confirmed', 'partially_received'].includes(st) && (
            <span className="flex items-center gap-1">
              <input value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="Причина отмены"
                className="w-40 rounded-lg border border-line px-2 py-1.5 text-sm" aria-label="Причина отмены" />
              <button disabled={!cancelReason || statusMut.isPending}
                onClick={() => statusMut.mutate({ to: 'cancelled', reason: cancelReason })}
                className="rounded-lg border border-red-300 px-3 py-1.5 text-sm text-red-600 hover:bg-red-50 disabled:opacity-40">
                Отменить документ
              </button>
            </span>
          )}
        </div>
        {st !== 'cancelled' && st !== 'received' && (
          <div className="mt-2 flex items-center gap-2 text-sm">
            <input value={payAmount} onChange={(e) => setPayAmount(e.target.value)} placeholder="Оплата, ₽ (вручную)" className="w-40 rounded-lg border border-line px-2 py-1.5" aria-label="Сумма оплаты" />
            <button disabled={!payAmount || payMut.isPending} onClick={() => payMut.mutate()}
              className="rounded-lg border border-line px-3 py-1.5 text-graphite-soft hover:border-caramel disabled:opacity-40">
              Зарегистрировать оплату
            </button>
            <span className="text-xs text-warmgray">платёжный контур не подтверждает оплату автоматически</span>
          </div>
        )}

        {d.receipts.length > 0 && (
          <div className="mt-4">
            <p className="text-sm font-semibold text-graphite">Приёмки</p>
            <ul className="mt-1 space-y-1 text-sm text-graphite-soft">
              {d.receipts.map((r) => (
                <li key={r.id}>накладная {r.doc_no ?? '—'} от {r.doc_date ?? new Date(r.created_at).toLocaleDateString('ru-RU')} · строк: {r.lines_count}{r.has_discrepancy && <span className="text-amber-700"> · с расхождениями</span>}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="mt-4">
          <p className="text-sm font-semibold text-graphite">История документа</p>
          <ul className="mt-1 space-y-1 text-xs text-graphite-soft">
            {d.events.map((e) => (
              <li key={e.id}>
                {new Date(e.created_at).toLocaleString('ru-RU')} · {e.actor_name} ·
                {e.from_status ? ` ${PO_STATUS_RU[e.from_status] ?? e.from_status} → ${PO_STATUS_RU[e.to_status ?? ''] ?? e.to_status}` : ` ${e.action}`}
                {e.reason ? ` · ${e.reason}` : ''}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

type ApiGetResult<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };

function PoCreateDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const [supplierId, setSupplierId] = useState('');
  const [items, setItems] = useState<{ ingredient_id: string; name: string; qty: string; unit: string; factor: number }[]>([]);
  const [search, setSearch] = useState('');
  const [note, setNote] = useState('');
  const [expected, setExpected] = useState('');
  const suppliers = useQuery({ queryKey: ['proc-suppliers'], queryFn: () => apiGet<{ suppliers: SupplierRow[] }>('/api/procurement/suppliers') });
  const needs = useQuery({ queryKey: ['wh-needs'], queryFn: () => apiGet<{ items: NeedRow[] }>('/api/production/purchase-needs') });
  const stock = useQuery({ queryKey: ['wh-stock-all'], queryFn: () => apiGet<{ stock: { ingredient_id: string; name: string; base_unit: string; purchase_unit: string; purchase_factor: number }[] }>('/api/warehouse/stock') });

  const create = useMutation({
    mutationFn: () => apiPost<{ id: string; number: string; message: string }>('/api/procurement/purchase-orders', {
      supplier_id: supplierId,
      expected_delivery_date: expected || undefined,
      note: note || undefined,
      items: items.map((it) => ({ ingredient_id: it.ingredient_id, qty_purchase: parseFloat(it.qty.replace(',', '.')), purchase_unit: it.unit, purchase_factor: it.factor })),
      idempotency_key: `po-dialog:${Date.now()}`,
    }),
    onSuccess: (res) => { if (res.ok) { toast.success(res.data.message); onCreated(res.data.id); } else toast.error(res.error.message); },
  });

  const supplierRows = suppliers.data?.ok ? suppliers.data.data.suppliers.filter((s) => s.is_active) : [];
  const needItems = needs.data?.ok ? needs.data.data.items : [];
  const allStock = stock.data?.ok ? stock.data.data.stock : [];
  const pool = search ? allStock.filter((s) => s.name.toLowerCase().includes(search.toLowerCase())) : needItems.map((n) => ({
    ingredient_id: n.ingredient_id, name: n.name, base_unit: n.base_unit, purchase_unit: n.purchase_unit, purchase_factor: n.purchase_factor, to_buy: n.to_buy,
  }));

  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-black/30 p-4" onClick={onClose}>
      <div className="my-6 w-full max-w-2xl rounded-2xl bg-white p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h3 className="font-display text-lg font-bold text-graphite">Новый заказ поставщику</h3>
          <button onClick={onClose} className="rounded-lg border border-line px-3 py-1 text-sm text-graphite-soft">Закрыть</button>
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)} className="rounded-lg border border-line px-2 py-2 text-sm" aria-label="Поставщик">
            <option value="">— выберите поставщика —</option>
            {supplierRows.map((s) => <option key={s.id} value={s.id}>{s.name}{s.lead_days_max != null ? ` (поставка до ${s.lead_days_max} дн.)` : ''}</option>)}
          </select>
          <input value={expected} onChange={(e) => setExpected(e.target.value)} placeholder="Ожидаемая дата ГГГГ-ММ-ДД" className="rounded-lg border border-line px-2 py-2 text-sm" aria-label="Ожидаемая дата поставки" />
        </div>
        <p className="mt-2 text-xs text-warmgray">Позиции по умолчанию — из потребности в закупке (дефицит). Можно добавить любую позицию из номенклатуры.</p>
        <div className="mt-2 flex gap-2">
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Поиск позиции…" className="flex-1 rounded-lg border border-line px-2 py-2 text-sm" />
        </div>
        <div className="mt-2 max-h-40 overflow-y-auto rounded-lg border border-line">
          {pool.slice(0, 30).map((p) => {
            const toBuy = 'to_buy' in p ? Number((p as { to_buy?: number }).to_buy ?? 0) : 0;
            const defQty = Math.max(1, Math.ceil(toBuy / (p.purchase_factor || 1000)));
            return (
            <button key={p.ingredient_id} onClick={() => setItems((v) => v.some((x) => x.ingredient_id === p.ingredient_id) ? v : [...v, { ingredient_id: p.ingredient_id, name: p.name, qty: String(defQty), unit: p.purchase_unit, factor: p.purchase_factor }])}
              className="block w-full px-3 py-1.5 text-left text-sm hover:bg-caramel/5">
              {p.name}
            </button>
            );
          })}
          {pool.length === 0 && <p className="px-3 py-3 text-sm text-warmgray">Дефицита нет; найдите позицию поиском</p>}
        </div>
        {items.length > 0 && (
          <div className="mt-3 space-y-2">
            {items.map((it, i) => (
              <div key={it.ingredient_id} className="flex items-center gap-2 text-sm">
                <span className="flex-1 truncate text-graphite">{it.name}</span>
                <input value={it.qty} onChange={(e) => setItems((v) => v.map((x, j) => j === i ? { ...x, qty: e.target.value } : x))}
                  placeholder="кол-во" className="w-24 rounded-lg border border-line px-2 py-1.5" aria-label={`Количество ${it.name}`} />
                <span className="w-8 text-xs text-warmgray">{it.unit}</span>
                <button onClick={() => setItems((v) => v.filter((_, j) => j !== i))} className="text-xs text-red-500">убрать</button>
              </div>
            ))}
          </div>
        )}
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Примечание к документу" className="mt-3 w-full rounded-lg border border-line px-2 py-2 text-sm" />
        <button disabled={!supplierId || items.length === 0 || create.isPending} onClick={() => create.mutate()}
          className="mt-3 inline-flex items-center gap-1 rounded-lg bg-caramel px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">
          {create.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} Создать черновик
        </button>
      </div>
    </div>
  );
}

// ================= Ожидаемые поставки =================
function IncomingTab() {
  const pos = useQuery({ queryKey: ['proc-pos'], queryFn: () => apiGet<{ orders: PoRow[] }>('/api/procurement/purchase-orders') });
  const rows = (pos.data?.ok ? pos.data.data.orders : []).filter((o) => ['sent', 'confirmed', 'partially_received'].includes(o.status));
  return (
    <div>
      <p className="mb-3 flex items-center gap-1 text-sm text-graphite-soft"><Truck className="h-4 w-4 text-caramel" aria-hidden /> Документы, отправленные поставщикам и ожидающие приёмки.</p>
      <div className="overflow-x-auto rounded-2xl border border-line bg-white">
        <table className="w-full min-w-160 text-sm">
          <thead><tr className="border-b border-line text-left text-xs uppercase tracking-wide text-warmgray">
            <th className="px-3 py-2">Номер</th><th className="px-3 py-2">Поставщик</th><th className="px-3 py-2">Статус</th>
            <th className="px-3 py-2">Получено</th><th className="px-3 py-2">Ожидаемая дата</th>
          </tr></thead>
          <tbody>
            {rows.map((o) => {
              const pct = o.ordered_base > 0 ? Math.round((o.accepted_base / o.ordered_base) * 100) : 0;
              return (
                <tr key={o.id} className="border-b border-line/60">
                  <td className="px-3 py-2 font-medium">{o.number}</td>
                  <td className="px-3 py-2">{o.supplier_name}</td>
                  <td className="px-3 py-2">{PO_STATUS_RU[o.status] ?? o.status}</td>
                  <td className="px-3 py-2">{pct}%</td>
                  <td className="px-3 py-2">{o.expected_delivery_date ?? '—'}</td>
                </tr>
              );
            })}
            {rows.length === 0 && <tr><td colSpan={5} className="px-3 py-6 text-center text-warmgray">Ожидаемых поставок нет</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ================= Приёмка =================
function ReceiptsTab() {
  const qc = useQueryClient();
  const [form, setForm] = useState({ supplier_id: '', po_id: '', doc_no: '', doc_date: '', ingredient_id: '', qty_expected: '', qty_accepted: '', qty_rejected: '0', reject_kind: 'none', reject_reason: '', unit_price_rub: '', batch_no: '', expires_at: '', storage: '', quality_status: 'available' });
  const suppliers = useQuery({ queryKey: ['proc-suppliers'], queryFn: () => apiGet<{ suppliers: SupplierRow[] }>('/api/procurement/suppliers') });
  const pos = useQuery({ queryKey: ['proc-pos'], queryFn: () => apiGet<{ orders: PoRow[] }>('/api/procurement/purchase-orders') });
  const receipts = useQuery({ queryKey: ['proc-receipts'], queryFn: () => apiGet<{ receipts: ReceiptRow[] }>('/api/procurement/receipts') });
  const stock = useQuery({ queryKey: ['wh-stock-all'], queryFn: () => apiGet<{ stock: { ingredient_id: string; name: string; base_unit: string; purchase_unit: string; purchase_factor: number }[] }>('/api/warehouse/stock') });

  const post = useMutation({
    mutationFn: () => apiPost<{ message: string; receipt_id: string; batch_ids: string[] }>('/api/procurement/receipts', {
      supplier_id: form.supplier_id,
      po_id: form.po_id || undefined,
      doc_no: form.doc_no || undefined,
      doc_date: form.doc_date || undefined,
      lines: [{
        ingredient_id: form.ingredient_id,
        qty_expected_base: form.qty_expected ? parseBase(form.qty_expected, purchaseInfo(form.ingredient_id)) : 0,
        qty_accepted_base: parseBase(form.qty_accepted, purchaseInfo(form.ingredient_id)),
        qty_rejected_base: form.qty_rejected ? parseBase(form.qty_rejected, purchaseInfo(form.ingredient_id)) : 0,
        reject_kind: form.qty_rejected && parseFloat(form.qty_rejected.replace(',', '.')) > 0 ? (form.reject_kind === 'none' ? 'refused' : form.reject_kind) : 'none',
        reject_reason: form.reject_reason || undefined,
        unit_price_rub: form.unit_price_rub || undefined,
        batch_no: form.batch_no || undefined,
        expires_at: form.expires_at || undefined,
        storage: form.storage || undefined,
        quality_status: form.quality_status,
      }],
      idempotency_key: `receipt-form:${form.po_id}:${form.doc_no}:${form.ingredient_id}:${form.qty_accepted}`,
    }),
    onSuccess: (res) => {
      if (res.ok) { toast.success(`${res.data.message} · партий: ${res.data.batch_ids.length}`); void qc.invalidateQueries(); }
      else toast.error(res.error.message);
    },
  });

  function purchaseInfo(ingredientId: string) {
    const s = (stock.data?.ok ? stock.data.data.stock : []).find((x) => x.ingredient_id === ingredientId);
    return s ? { unit: s.purchase_unit, factor: s.purchase_factor } : null;
  }

  const supplierRows = suppliers.data?.ok ? suppliers.data.data.suppliers.filter((s) => s.is_active) : [];
  const poRows = (pos.data?.ok ? pos.data.data.orders : []).filter((o) => ['sent', 'confirmed', 'partially_received'].includes(o.status));
  const receiptRows = receipts.data?.ok ? receipts.data.data.receipts : [];

  return (
    <div>
      <div className="mb-3 rounded-2xl border border-line bg-white p-4">
        <p className="mb-2 flex items-center gap-1 text-sm font-semibold text-graphite"><PackageCheck className="h-4 w-4 text-caramel" aria-hidden /> Регистрация приёмки</p>
        <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-4">
          <select value={form.supplier_id} onChange={(e) => setForm({ ...form, supplier_id: e.target.value })} className="rounded-lg border border-line px-2 py-2 text-sm" aria-label="Поставщик">
            <option value="">— поставщик —</option>
            {supplierRows.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <select value={form.po_id} onChange={(e) => setForm({ ...form, po_id: e.target.value })} className="rounded-lg border border-line px-2 py-2 text-sm" aria-label="Закупочный документ">
            <option value="">без документа / выберите</option>
            {poRows.filter((o) => o.supplier_id === form.supplier_id).map((o) => <option key={o.id} value={o.id}>{o.number} ({PO_STATUS_RU[o.status]})</option>)}
          </select>
          <input value={form.doc_no} onChange={(e) => setForm({ ...form, doc_no: e.target.value })} placeholder="Номер накладной" className="rounded-lg border border-line px-2 py-2 text-sm" aria-label="Номер накладной" />
          <input value={form.doc_date} onChange={(e) => setForm({ ...form, doc_date: e.target.value })} placeholder="Дата накладной ГГГГ-ММ-ДД" className="rounded-lg border border-line px-2 py-2 text-sm" aria-label="Дата накладной" />
          <select value={form.ingredient_id} onChange={(e) => setForm({ ...form, ingredient_id: e.target.value })} className="rounded-lg border border-line px-2 py-2 text-sm" aria-label="Ингредиент">
            <option value="">— позиция —</option>
            {(stock.data?.ok ? stock.data.data.stock : []).map((s) => <option key={s.ingredient_id} value={s.ingredient_id}>{s.name}</option>)}
          </select>
          <input value={form.qty_expected} onChange={(e) => setForm({ ...form, qty_expected: e.target.value })} placeholder="По документу (2.5 кг)" className="rounded-lg border border-line px-2 py-2 text-sm" aria-label="Ожидалось" />
          <input value={form.qty_accepted} onChange={(e) => setForm({ ...form, qty_accepted: e.target.value })} placeholder="Принято фактически (2.5 кг)" className="rounded-lg border border-line px-2 py-2 text-sm" aria-label="Принято" />
          <input value={form.qty_rejected} onChange={(e) => setForm({ ...form, qty_rejected: e.target.value })} placeholder="Отклонено (0.3 кг)" className="rounded-lg border border-line px-2 py-2 text-sm" aria-label="Отклонено" />
          <select value={form.reject_kind} onChange={(e) => setForm({ ...form, reject_kind: e.target.value })} className="rounded-lg border border-line px-2 py-2 text-sm" aria-label="Вид расхождения">
            <option value="none">нет расхождения</option><option value="shortage">недопоставка</option><option value="wrong_item">пересортица</option>
            <option value="damaged">повреждено</option><option value="expired">истёк срок</option><option value="price_variance">расхождение цены</option><option value="refused">отказ</option>
          </select>
          <input value={form.reject_reason} onChange={(e) => setForm({ ...form, reject_reason: e.target.value })} placeholder="Причина расхождения" className="rounded-lg border border-line px-2 py-2 text-sm" aria-label="Причина расхождения" />
          <input value={form.unit_price_rub} onChange={(e) => setForm({ ...form, unit_price_rub: e.target.value })} placeholder="Факт. цена, ₽/ед." className="rounded-lg border border-line px-2 py-2 text-sm" aria-label="Фактическая цена" />
          <input value={form.batch_no} onChange={(e) => setForm({ ...form, batch_no: e.target.value })} placeholder="Партия (если есть)" className="rounded-lg border border-line px-2 py-2 text-sm" aria-label="Партия" />
          <input value={form.expires_at} onChange={(e) => setForm({ ...form, expires_at: e.target.value })} placeholder="Срок годности ГГГГ-ММ-ДД" className="rounded-lg border border-line px-2 py-2 text-sm" aria-label="Срок годности партии" />
          <input value={form.storage} onChange={(e) => setForm({ ...form, storage: e.target.value })} placeholder="Условия хранения" className="rounded-lg border border-line px-2 py-2 text-sm" aria-label="Условия хранения" />
          <select value={form.quality_status} onChange={(e) => setForm({ ...form, quality_status: e.target.value })} className="rounded-lg border border-line px-2 py-2 text-sm" aria-label="Статус качества партии">
            <option value="available">партия доступна</option><option value="pending_check">ожидает проверки</option><option value="quarantine">карантин</option>
          </select>
          <button onClick={() => post.mutate()} disabled={!form.supplier_id || !form.ingredient_id || !form.qty_accepted || post.isPending}
            className="inline-flex items-center justify-center gap-1 rounded-lg bg-caramel px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">
            {post.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} Принять
          </button>
        </div>
        <p className="mt-2 text-xs text-warmgray">Приёмка создаёт складские операции и партии атомарно; повторная отправка того же документа не создаёт двойного поступления.</p>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-line bg-white">
        <table className="w-full min-w-160 text-sm">
          <thead><tr className="border-b border-line text-left text-xs uppercase tracking-wide text-warmgray">
            <th className="px-3 py-2">Когда</th><th className="px-3 py-2">Поставщик</th><th className="px-3 py-2">Накладная</th>
            <th className="px-3 py-2">Принято</th><th className="px-3 py-2">Отклонено</th><th className="px-3 py-2">Расхождения</th>
          </tr></thead>
          <tbody>
            {receiptRows.map((r) => (
              <tr key={r.id} className="border-b border-line/60">
                <td className="px-3 py-2 text-xs text-warmgray">{new Date(r.created_at).toLocaleString('ru-RU')}</td>
                <td className="px-3 py-2">{r.supplier_name}</td>
                <td className="px-3 py-2">{r.doc_no ?? '—'}</td>
                <td className="px-3 py-2 text-green-700">{R3(r.accepted_base).toLocaleString('ru-RU')}</td>
                <td className="px-3 py-2 text-red-600">{r.rejected_base > 0 ? R3(r.rejected_base).toLocaleString('ru-RU') : '—'}</td>
                <td className="px-3 py-2">{r.has_discrepancy ? <span className="text-amber-700">{r.discrepancies} строк</span> : 'нет'}</td>
              </tr>
            ))}
            {receiptRows.length === 0 && <tr><td colSpan={6} className="px-3 py-6 text-center text-warmgray">Приёмок ещё не было</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function parseBase(raw: string, info: { unit: string; factor: number } | null): number {
  const m = raw.trim().replace(',', '.').match(/^(\d+(?:\.\d+)?)\s*(кг|г|гр|л|мл|шт|упак)?\.?$/i);
  if (!m?.[1]) return 0;
  const qty = parseFloat(m[1]);
  const u = (m[2] ?? '').toLowerCase().replace('гр', 'г');
  const effUnit = u || info?.unit || 'кг';
  const factor = info?.factor ?? 1000;
  const perBase = effUnit === 'кг' || effUnit === 'л' ? 1000 : effUnit === 'г' || effUnit === 'мл' || effUnit === 'шт' ? 1 : factor;
  return Math.round(qty * perBase * 1000) / 1000;
}

// ================= Партии =================
function BatchesTab() {
  const qc = useQueryClient();
  const [view, setView] = useState('all');
  const [actId, setActId] = useState<string | null>(null);
  const batches = useQuery({ queryKey: ['proc-batches', view], queryFn: () => apiGet<{ batches: BatchRow[]; counts: Record<string, number> }>(`/api/procurement/batches?view=${view}`) });
  const rows = batches.data?.ok ? batches.data.data.batches : [];
  const counts = batches.data?.ok ? batches.data.data.counts : null;

  const act = useMutation({
    mutationFn: (args: { id: string; action: string; reason: string; qty?: number }) =>
      apiFetch<{ message: string }>(`/api/procurement/batches/${args.id}`, { method: 'PATCH', body: JSON.stringify({ action: args.action, reason: args.reason, qty_base: args.qty }) }),
    onSuccess: (res) => { if (res.ok) { toast.success(res.data.message); setActId(null); void qc.invalidateQueries(); } else toast.error(res.error.message); },
  });

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        {counts && (
          <span className="text-graphite-soft">
            доступно <b className="text-green-700">{counts.available}</b> · истекает 7 дн. <b className="text-amber-600">{counts.expiring}</b> ·
            просрочено <b className="text-red-600">{counts.expired}</b> · проверка <b>{counts.pending_check}</b> · карантин <b>{counts.quarantine}</b> · блок <b>{counts.blocked}</b>
          </span>
        )}
        <select value={view} onChange={(e) => setView(e.target.value)} className="ml-auto rounded-lg border border-line px-2 py-1.5 text-sm" aria-label="Фильтр партий">
          <option value="all">все активные</option><option value="expiring">истекает срок</option><option value="expired">просроченные</option>
          <option value="pending_check">ожидают проверки</option><option value="quarantine">карантин</option><option value="blocked">заблокированные</option><option value="active">включая закрытые</option>
        </select>
      </div>
      <div className="overflow-x-auto rounded-2xl border border-line bg-white">
        <table className="w-full min-w-220 text-sm">
          <thead><tr className="border-b border-line text-left text-xs uppercase tracking-wide text-warmgray">
            <th className="px-3 py-2">Партия</th><th className="px-3 py-2">Позиция</th><th className="px-3 py-2">Остаток</th>
            <th className="px-3 py-2">Срок до</th><th className="px-3 py-2">Статус</th><th className="px-3 py-2">Поставщик</th><th className="px-3 py-2">Цена</th><th className="px-3 py-2">Действия</th>
          </tr></thead>
          <tbody>
            {rows.map((b) => (
              <tr key={b.id} className={`border-b border-line/60 ${b.is_expired ? 'bg-red-50/50' : ''}`}>
                <td className="px-3 py-2 font-medium">{b.batch_no}{b.fefo_usable && <ShieldCheck className="ml-1 inline h-3.5 w-3.5 text-green-600" aria-label="FEFO доступна" />}</td>
                <td className="px-3 py-2">{b.ingredient_name}</td>
                <td className="px-3 py-2">{fmtQty(b.remaining_base, b.base_unit)}<span className="text-xs text-warmgray"> / {fmtQty(b.qty_base, b.base_unit)}</span></td>
                <td className={`px-3 py-2 ${b.is_expired ? 'font-semibold text-red-600' : expiryClass(b.expires_at, b.expiring_soon)}`}>{b.expires_at ?? '—'}</td>
                <td className="px-3 py-2">{BATCH_STATUS_RU[b.status] ?? b.status}</td>
                <td className="px-3 py-2 text-xs">{b.supplier_name ?? '—'}{b.po_number ? ` · ${b.po_number}` : ''}</td>
                <td className="px-3 py-2 text-xs">{b.unit_price_minor != null ? `${money(b.unit_price_minor)}/${b.purchase_unit ?? 'ед.'}` : '—'}</td>
                <td className="px-3 py-2">
                  <button onClick={() => setActId(b.id)} className="rounded-lg border border-line px-2 py-1 text-xs text-graphite-soft hover:border-caramel">действия</button>
                </td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={8} className="px-3 py-6 text-center text-warmgray">Партий нет — создаются при приёмке поставок</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="mt-2 flex items-center gap-1 text-xs text-warmgray"><CalendarClock className="h-3 w-3" aria-hidden /> FEFO: в расход сначала идёт партия с ближайшим сроком годности; просроченные, заблокированные и карантин в доступный расход не попадают.</p>

      {actId && (
        <BatchActionDialog
          onClose={() => setActId(null)}
          batch={rows.find((b) => b.id === actId) ?? null}
          onAct={(action, reason, qty) => act.mutate({ id: actId, action, reason, qty })}
          pending={act.isPending}
        />
      )}
    </div>
  );
}

function BatchActionDialog({ onClose, batch, onAct, pending }: { onClose: () => void; batch: BatchRow | null; onAct: (action: string, reason: string, qty?: number) => void; pending: boolean }) {
  const [reason, setReason] = useState('');
  const [qty, setQty] = useState('');
  if (!batch) return null;
  const usable = batch.status === 'available' || batch.status === 'quarantine' || batch.status === 'blocked';
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4" onClick={onClose}>
      <div className="w-full max-w-md rounded-2xl bg-white p-6" onClick={(e) => e.stopPropagation()}>
        <h3 className="font-display text-lg font-bold text-graphite">Партия {batch.batch_no}</h3>
        <p className="mt-1 text-sm text-graphite-soft">{batch.ingredient_name} · остаток {fmtQty(batch.remaining_base, batch.base_unit)} · {BATCH_STATUS_RU[batch.status] ?? batch.status}{batch.expires_at ? ` · срок до ${batch.expires_at}` : ''}</p>
        <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Причина действия (обязательно)" className="mt-3 w-full rounded-lg border border-line px-2 py-2 text-sm" aria-label="Причина" />
        {usable && (
          <input value={qty} onChange={(e) => setQty(e.target.value)} placeholder="Кол-во списания (0.5 кг) — для списания" className="mt-2 w-full rounded-lg border border-line px-2 py-2 text-sm" aria-label="Количество списания" />
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {batch.status === 'pending_check' && <button disabled={!reason || pending} onClick={() => onAct('approve', reason)} className="rounded-lg border border-green-500 px-3 py-1.5 text-sm text-green-700 disabled:opacity-40">Проверка пройдена</button>}
          {batch.status === 'available' && <button disabled={!reason || pending} onClick={() => onAct('quarantine', reason)} className="rounded-lg border border-amber-400 px-3 py-1.5 text-sm text-amber-700 disabled:opacity-40">В карантин</button>}
          {batch.status !== 'blocked' && batch.status !== 'quarantine' && <button disabled={!reason || pending} onClick={() => onAct('block', reason)} className="rounded-lg border border-red-300 px-3 py-1.5 text-sm text-red-600 disabled:opacity-40">Заблокировать</button>}
          {(batch.status === 'blocked' || batch.status === 'quarantine') && <button disabled={!reason || pending} onClick={() => onAct('unblock', reason)} className="rounded-lg border border-green-500 px-3 py-1.5 text-sm text-green-700 disabled:opacity-40">Разблокировать</button>}
          {usable && <button disabled={!reason || !qty || pending} onClick={() => onAct('writeoff', reason, parseBase(qty, null))} className="rounded-lg border border-red-400 px-3 py-1.5 text-sm text-red-600 disabled:opacity-40">Списать (брак/просрочка)</button>}
          {(batch.status === 'available' || batch.status === 'pending_check') && batch.is_expired && <button disabled={!reason || pending} onClick={() => onAct('expire_mark', reason)} className="rounded-lg border border-line px-3 py-1.5 text-sm disabled:opacity-40">Пометить просроченной</button>}
        </div>
        <button onClick={onClose} className="mt-3 text-sm text-graphite-soft">Закрыть</button>
      </div>
    </div>
  );
}

// ================= Инвентаризация =================
function InventoryTab() {
  const qc = useQueryClient();
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const sessions = useQuery({ queryKey: ['proc-inv'], queryFn: () => apiGet<{ sessions: InvSession[] }>('/api/procurement/inventory') });
  const detail = useQuery({
    queryKey: ['proc-inv', openId],
    queryFn: () => apiGet<InvDetail>(`/api/procurement/inventory/${openId}`),
    enabled: !!openId,
  });
  const rows = sessions.data?.ok ? sessions.data.data.sessions : [];
  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <p className="flex items-center gap-1 text-sm text-graphite-soft"><ClipboardCheck className="h-4 w-4 text-caramel" aria-hidden /> Учётный остаток фиксируется снапшотом при создании; корректировки — только через журнал.</p>
        <button onClick={() => setCreating(true)} className="rounded-lg bg-caramel px-4 py-2 text-sm font-semibold text-white">Начать инвентаризацию</button>
      </div>
      <div className="overflow-x-auto rounded-2xl border border-line bg-white">
        <table className="w-full min-w-160 text-sm">
          <thead><tr className="border-b border-line text-left text-xs uppercase tracking-wide text-warmgray">
            <th className="px-3 py-2">Название</th><th className="px-3 py-2">Статус</th><th className="px-3 py-2">Позиций</th>
            <th className="px-3 py-2">Посчитано</th><th className="px-3 py-2">Расхождений</th><th className="px-3 py-2">Создана</th>
          </tr></thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.id} onClick={() => setOpenId(s.id)} className="cursor-pointer border-b border-line/60 hover:bg-caramel/5">
                <td className="px-3 py-2 font-medium">{s.title}</td>
                <td className="px-3 py-2">{s.status === 'counting' ? 'счёт' : s.status === 'confirmed' ? 'подтверждена' : s.status === 'cancelled' ? 'отменена' : 'проверка'}</td>
                <td className="px-3 py-2">{s.lines_count}</td>
                <td className="px-3 py-2">{s.counted}</td>
                <td className="px-3 py-2">{s.discrepancies}</td>
                <td className="px-3 py-2 text-xs text-warmgray">{new Date(s.created_at).toLocaleString('ru-RU')} · {s.created_by_name}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={6} className="px-3 py-6 text-center text-warmgray">Инвентаризаций ещё не было</td></tr>}
          </tbody>
        </table>
      </div>
      {creating && <InvCreateDialog onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); setOpenId(id); void qc.invalidateQueries(); }} />}
      {openId && (
        <InvDetailDrawer id={openId} detail={detail} onClose={() => setOpenId(null)} onChanged={() => { void qc.invalidateQueries(); void detail.refetch(); }} />
      )}
    </div>
  );
}

function InvCreateDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const [title, setTitle] = useState('');
  const create = useMutation({
    mutationFn: () => apiPost<{ id: string; lines: number; message: string }>('/api/procurement/inventory', { title: title || undefined, idempotency_key: `inv-dialog:${Date.now()}` }),
    onSuccess: (res) => { if (res.ok) { toast.success(res.data.message); onCreated(res.data.id); } else toast.error(res.error.message); },
  });
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4" onClick={onClose}>
      <div className="w-full max-w-md rounded-2xl bg-white p-6" onClick={(e) => e.stopPropagation()}>
        <h3 className="font-display text-lg font-bold text-graphite">Новая инвентаризация</h3>
        <p className="mt-1 text-sm text-graphite-soft">В снапшот попадут все позиции с остатками. Учётный остаток фиксируется на момент создания.</p>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Название (например «Склад декабрь»)" className="mt-3 w-full rounded-lg border border-line px-2 py-2 text-sm" />
        <button disabled={create.isPending} onClick={() => create.mutate()} className="mt-3 rounded-lg bg-caramel px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">
          {create.isPending && <Loader2 className="mr-1 inline h-4 w-4 animate-spin" aria-hidden />} Создать
        </button>
        <button onClick={onClose} className="ml-3 text-sm text-graphite-soft">Отмена</button>
      </div>
    </div>
  );
}

function InvDetailDrawer({ id, detail, onClose, onChanged }: { id: string; detail: ReturnType<typeof useQuery<ApiGetResult<InvDetail>>>; onClose: () => void; onChanged: () => void }) {
  const [counts, setCounts] = useState<Record<string, { counted: string; reason: string }>>({});
  const submit = useMutation({
    mutationFn: () => {
      const payload = Object.entries(counts)
        .filter(([, v]) => v.counted !== '')
        .map(([ingId, v]) => ({ ingredient_id: ingId, counted_base: parseBase(v.counted, null), reason: v.reason || undefined }));
      return apiFetch<{ message: string; updated: number }>(`/api/procurement/inventory/${id}`, { method: 'PATCH', body: JSON.stringify({ counts: payload }) });
    },
    onSuccess: (res) => { if (res.ok) { toast.success(res.data.message); onChanged(); } else toast.error(res.error.message); },
  });
  const confirm = useMutation({
    mutationFn: () => apiPost<{ message: string; adjustments: number }>(`/api/procurement/inventory/${id}`, { action: 'confirm', idempotency_key: `inv-confirm:${id}` }),
    onSuccess: (res) => { if (res.ok) { toast.success(`${res.data.message}`); onChanged(); } else toast.error(res.error.message); },
  });

  if (!detail.data) return <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4" onClick={onClose}><div className="rounded-2xl bg-white p-8"><Loader2 className="h-6 w-6 animate-spin text-caramel" aria-hidden /></div></div>;
  if (!detail.data.ok) return <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4" onClick={onClose}><div className="max-w-md rounded-2xl bg-white p-6 text-sm text-graphite">{detail.data.error.message}</div></div>;
  const d = detail.data.data;
  const status = String(d.session.status);
  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-black/30 p-4" onClick={onClose}>
      <div className="my-6 w-full max-w-4xl rounded-2xl bg-white p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between">
          <div>
            <h3 className="font-display text-lg font-bold text-graphite">{String(d.session.title)}</h3>
            <p className="text-sm text-graphite-soft">
              {status === 'counting' ? 'Идёт счёт' : status === 'confirmed' ? 'Подтверждена' : status === 'cancelled' ? 'Отменена' : 'Проверка'} ·
              позиций: {d.lines.length} · создал {String(d.session.created_by_name)}
              {d.session.confirmed_by_name ? ` · подтвердил ${String(d.session.confirmed_by_name)}` : ''}
            </p>
          </div>
          <button onClick={onClose} className="rounded-lg border border-line px-3 py-1 text-sm text-graphite-soft">Закрыть</button>
        </div>
        <div className="mt-3 max-h-80 overflow-y-auto rounded-xl border border-line">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-line/20"><tr className="text-left text-xs uppercase text-warmgray">
              <th className="px-3 py-2">Позиция</th><th className="px-3 py-2">Учётный (снапшот)</th><th className="px-3 py-2">Текущий учётный</th>
              <th className="px-3 py-2">Фактический ввод</th><th className="px-3 py-2">Причина расхождения</th>
            </tr></thead>
            <tbody>
              {d.lines.map((l) => (
                <tr key={l.id} className="border-b border-line/60">
                  <td className="px-3 py-2">{l.ingredient_name}</td>
                  <td className="px-3 py-2 text-warmgray">{fmtQty(l.expected_base, l.base_unit)}</td>
                  <td className="px-3 py-2">{fmtQty(l.current_physical_base, l.base_unit)}</td>
                  {status === 'counting' ? (
                    <>
                      <td className="px-3 py-2">
                        <input value={counts[l.ingredient_id]?.counted ?? ''} onChange={(e) => setCounts((v) => ({ ...v, [l.ingredient_id]: { counted: e.target.value, reason: v[l.ingredient_id]?.reason ?? '' } }))}
                          placeholder={`${Math.round(l.current_physical_base)} ${l.base_unit}`} className="w-28 rounded-lg border border-line px-2 py-1" aria-label={`Фактический ${l.ingredient_name}`} />
                      </td>
                      <td className="px-3 py-2">
                        <input value={counts[l.ingredient_id]?.reason ?? ''} onChange={(e) => setCounts((v) => ({ ...v, [l.ingredient_id]: { counted: v[l.ingredient_id]?.counted ?? '', reason: e.target.value } }))}
                          className="w-40 rounded-lg border border-line px-2 py-1" aria-label={`Причина ${l.ingredient_name}`} />
                      </td>
                    </>
                  ) : (
                    <>
                      <td className="px-3 py-2">{l.counted_base != null ? fmtQty(l.counted_base, l.base_unit) : 'не посчитано'}</td>
                      <td className="px-3 py-2 text-xs">{l.reason ?? '—'}{l.delta_vs_now != null && l.delta_vs_now !== 0 ? ` · скорректировано ${l.delta_vs_now > 0 ? '+' : ''}${Math.round(l.delta_vs_now)}` : ''}</td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {status === 'counting' && (
          <div className="mt-3 flex gap-2">
            <button disabled={submit.isPending || Object.keys(counts).length === 0} onClick={() => submit.mutate()} className="rounded-lg border border-caramel px-4 py-2 text-sm text-caramel disabled:opacity-40">Сохранить ввод</button>
            <button disabled={confirm.isPending} onClick={() => confirm.mutate()} className="rounded-lg bg-caramel px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">Подтвердить результаты</button>
          </div>
        )}
        {d.adjustments.length > 0 && (
          <div className="mt-4">
            <p className="text-sm font-semibold text-graphite">Созданные корректировки (журнал)</p>
            <ul className="mt-1 space-y-1 text-xs text-graphite-soft">
              {d.adjustments.map((a) => (
                <li key={a.id}>{new Date(a.created_at).toLocaleString('ru-RU')} · {a.ingredient_name} · {a.qty_base > 0 ? '+' : ''}{Math.round(a.qty_base)} · {a.reason} · {a.actor_name}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

// ================= Поставщики =================
function SuppliersTab() {
  const qc = useQueryClient();
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [q, setQ] = useState('');
  const suppliers = useQuery({ queryKey: ['proc-suppliers', q], queryFn: () => apiGet<{ suppliers: SupplierRow[]; can_manage: boolean }>(`/api/procurement/suppliers${q ? `?q=${encodeURIComponent(q)}` : ''}`) });
  const detail = useQuery({
    queryKey: ['proc-supplier', openId],
    queryFn: () => apiGet<SupplierDetail>(`/api/procurement/suppliers/${openId}`),
    enabled: !!openId,
  });
  const rows = suppliers.data?.ok ? suppliers.data.data.suppliers : [];

  return (
    <div>
      <div className="mb-3 flex items-center gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Поиск поставщика…" className="w-56 rounded-xl border border-line bg-white py-2 px-3 text-sm" />
        <button onClick={() => setCreating(true)} className="ml-auto rounded-lg bg-caramel px-4 py-2 text-sm font-semibold text-white">Добавить поставщика</button>
      </div>
      <div className="overflow-x-auto rounded-2xl border border-line bg-white">
        <table className="w-full min-w-160 text-sm">
          <thead><tr className="border-b border-line text-left text-xs uppercase tracking-wide text-warmgray">
            <th className="px-3 py-2">Поставщик</th><th className="px-3 py-2">Тип</th><th className="px-3 py-2">Поставка, дн.</th>
            <th className="px-3 py-2">Мин. заказ</th><th className="px-3 py-2">Ассортимент</th><th className="px-3 py-2">Телефон</th>
          </tr></thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.id} onClick={() => setOpenId(s.id)} className="cursor-pointer border-b border-line/60 hover:bg-caramel/5">
                <td className="px-3 py-2 font-medium text-graphite">{s.name}{!s.is_active && <span className="ml-1 text-xs text-warmgray">(неактивен)</span>}</td>
                <td className="px-3 py-2 text-xs">{{ legal: 'юр. лицо', individual: 'самозанятый', market: 'рынок', other: 'другое' }[s.supplier_type] ?? s.supplier_type}</td>
                <td className="px-3 py-2">{s.lead_days_min != null || s.lead_days_max != null ? `${s.lead_days_min ?? '—'}–${s.lead_days_max ?? '—'}` : '—'}</td>
                <td className="px-3 py-2">{s.min_order_minor ? money(s.min_order_minor) : '—'}</td>
                <td className="px-3 py-2">{s.items_count} поз. ({s.priced_items} с ценой)</td>
                <td className="px-3 py-2 text-xs">{s.phone ?? '—'}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={6} className="px-3 py-6 text-center text-warmgray">Поставщиков ещё нет</td></tr>}
          </tbody>
        </table>
      </div>

      {creating && <SupplierCreateDialog onClose={() => setCreating(false)} onCreated={() => { setCreating(false); void qc.invalidateQueries(); }} />}
      {openId && (
        <SupplierDetailDrawer id={openId} detail={detail} onClose={() => setOpenId(null)} onChanged={() => { void qc.invalidateQueries(); void detail.refetch(); }} />
      )}
    </div>
  );
}

function SupplierCreateDialog({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [f, setF] = useState({ name: '', supplier_type: 'legal', phone: '', email: '', legal_name: '', inn: '', delivery_terms: '', lead_days_min: '', lead_days_max: '', min_order_rub: '', payment_terms: '' });
  const create = useMutation({
    mutationFn: () => apiPost<{ id: string; message: string }>('/api/procurement/suppliers', {
      name: f.name, supplier_type: f.supplier_type, phone: f.phone || undefined, email: f.email || undefined,
      legal_name: f.legal_name || undefined, inn: f.inn || undefined, delivery_terms: f.delivery_terms || undefined,
      lead_days_min: f.lead_days_min || undefined, lead_days_max: f.lead_days_max || undefined,
      min_order_rub: f.min_order_rub || undefined, payment_terms: f.payment_terms || undefined,
    }),
    onSuccess: (res) => { if (res.ok) { toast.success(res.data.message); onCreated(); } else toast.error(res.error.message); },
  });
  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-black/30 p-4" onClick={onClose}>
      <div className="my-6 w-full max-w-xl rounded-2xl bg-white p-6" onClick={(e) => e.stopPropagation()}>
        <h3 className="font-display text-lg font-bold text-graphite">Новый поставщик</h3>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Название *" className="rounded-lg border border-line px-2 py-2 text-sm" />
          <select value={f.supplier_type} onChange={(e) => setF({ ...f, supplier_type: e.target.value })} className="rounded-lg border border-line px-2 py-2 text-sm">
            <option value="legal">юр. лицо</option><option value="individual">самозанятый</option><option value="market">рынок</option><option value="other">другое</option>
          </select>
          <input value={f.legal_name} onChange={(e) => setF({ ...f, legal_name: e.target.value })} placeholder="Юр. наименование" className="rounded-lg border border-line px-2 py-2 text-sm" />
          <input value={f.inn} onChange={(e) => setF({ ...f, inn: e.target.value })} placeholder="ИНН" className="rounded-lg border border-line px-2 py-2 text-sm" />
          <input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="Телефон" className="rounded-lg border border-line px-2 py-2 text-sm" />
          <input value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="E-mail" className="rounded-lg border border-line px-2 py-2 text-sm" />
          <input value={f.lead_days_min} onChange={(e) => setF({ ...f, lead_days_min: e.target.value })} placeholder="Срок поставки от, дн." className="rounded-lg border border-line px-2 py-2 text-sm" />
          <input value={f.lead_days_max} onChange={(e) => setF({ ...f, lead_days_max: e.target.value })} placeholder="до, дн." className="rounded-lg border border-line px-2 py-2 text-sm" />
          <input value={f.min_order_rub} onChange={(e) => setF({ ...f, min_order_rub: e.target.value })} placeholder="Мин. сумма заказа, ₽" className="rounded-lg border border-line px-2 py-2 text-sm" />
          <input value={f.payment_terms} onChange={(e) => setF({ ...f, payment_terms: e.target.value })} placeholder="Условия оплаты" className="rounded-lg border border-line px-2 py-2 text-sm" />
          <input value={f.delivery_terms} onChange={(e) => setF({ ...f, delivery_terms: e.target.value })} placeholder="Условия доставки" className="rounded-lg border border-line px-2 py-2 text-sm sm:col-span-2" />
        </div>
        <button disabled={!f.name || create.isPending} onClick={() => create.mutate()} className="mt-3 rounded-lg bg-caramel px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">
          {create.isPending && <Loader2 className="mr-1 inline h-4 w-4 animate-spin" aria-hidden />} Создать
        </button>
        <button onClick={onClose} className="ml-3 text-sm text-graphite-soft">Отмена</button>
      </div>
    </div>
  );
}

function SupplierDetailDrawer({ id, detail, onClose, onChanged }: { id: string; detail: ReturnType<typeof useQuery<ApiGetResult<SupplierDetail>>>; onClose: () => void; onChanged: () => void }) {
  const [itemForm, setItemForm] = useState({ ingredient_id: '', article: '', price_rub: '', min_lot_qty: '', lead_days: '' });
  const stock = useQuery({ queryKey: ['wh-stock-all'], queryFn: () => apiGet<{ stock: { ingredient_id: string; name: string; base_unit: string; purchase_unit: string; purchase_factor: number }[] }>('/api/warehouse/stock') });
  const save = useMutation({
    mutationFn: (payload: Record<string, unknown>) => apiFetch<{ message: string }>(`/api/procurement/suppliers/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
    onSuccess: (res) => { if (res.ok) { toast.success(res.data.message ?? 'Сохранено'); onChanged(); setItemForm({ ingredient_id: '', article: '', price_rub: '', min_lot_qty: '', lead_days: '' }); } else toast.error(res.error.message); },
  });

  if (!detail.data) return <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4" onClick={onClose}><div className="rounded-2xl bg-white p-8"><Loader2 className="h-6 w-6 animate-spin text-caramel" aria-hidden /></div></div>;
  if (!detail.data.ok) return <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4" onClick={onClose}><div className="max-w-md rounded-2xl bg-white p-6 text-sm text-graphite">{detail.data.error.message}</div></div>;
  const d = detail.data.data;
  const s = d.supplier;
  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-black/30 p-4" onClick={onClose}>
      <div className="my-6 w-full max-w-3xl rounded-2xl bg-white p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between">
          <div>
            <h3 className="font-display text-lg font-bold text-graphite">{s.name}</h3>
            <p className="text-sm text-graphite-soft">
              {s.phone ?? '—'}{s.email ? ` · ${s.email}` : ''}{s.lead_days_max != null ? ` · поставка ${s.lead_days_min ?? '?'}–${s.lead_days_max} дн.` : ''}
              {s.min_order_minor ? ` · мин. заказ ${money(s.min_order_minor)}` : ''}{s.payment_terms ? ` · оплата: ${s.payment_terms}` : ''}
            </p>
          </div>
          <button onClick={onClose} className="rounded-lg border border-line px-3 py-1 text-sm text-graphite-soft">Закрыть</button>
        </div>

        <div className="mt-3">
          <p className="text-sm font-semibold text-graphite">Контакты</p>
          <ul className="mt-1 space-y-1 text-sm text-graphite-soft">
            {d.contacts.map((c) => <li key={c.id}>{c.name}{c.role ? ` — ${c.role}` : ''}{c.phone ? ` · ${c.phone}` : ''}{c.email ? ` · ${c.email}` : ''}</li>)}
            {d.contacts.length === 0 && <li className="text-warmgray">Контактные лица не указаны</li>}
          </ul>
        </div>

        <div className="mt-4">
          <p className="text-sm font-semibold text-graphite">Каталог поставляемых ингредиентов</p>
          <div className="mt-1 overflow-x-auto rounded-xl border border-line">
            <table className="w-full text-sm">
              <thead><tr className="border-b border-line bg-line/10 text-left text-xs uppercase text-warmgray">
                <th className="px-3 py-2">Позиция</th><th className="px-3 py-2">Артикул</th><th className="px-3 py-2">Цена</th>
                <th className="px-3 py-2">Мин. партия</th><th className="px-3 py-2">Срок, дн.</th><th className="px-3 py-2"></th>
              </tr></thead>
              <tbody>
                {d.items.map((it) => (
                  <tr key={it.id} className="border-b border-line/60">
                    <td className="px-3 py-2">{it.ingredient_name}</td>
                    <td className="px-3 py-2 text-xs">{it.article ?? '—'}</td>
                    <td className="px-3 py-2">{it.price_minor != null ? `${money(it.price_minor)}/${it.purchase_unit}` : '—'}</td>
                    <td className="px-3 py-2">{it.min_lot_qty != null ? `${it.min_lot_qty} ${it.purchase_unit}` : '—'}</td>
                    <td className="px-3 py-2">{it.lead_days ?? '—'}</td>
                    <td className="px-3 py-2">
                      {d.can_manage && (
                        <button onClick={() => save.mutate({ items: [{ action: 'remove', id: it.id }] })} className="text-xs text-red-500">убрать</button>
                      )}
                    </td>
                  </tr>
                ))}
                {d.items.length === 0 && <tr><td colSpan={6} className="px-3 py-4 text-center text-warmgray">Ассортимент не заполнен</td></tr>}
              </tbody>
            </table>
          </div>
          {d.can_manage && (
            <div className="mt-2 grid gap-2 sm:grid-cols-5">
              <select value={itemForm.ingredient_id} onChange={(e) => setItemForm({ ...itemForm, ingredient_id: e.target.value })} className="rounded-lg border border-line px-2 py-1.5 text-sm" aria-label="Ингредиент для ассортимента">
                <option value="">— позиция —</option>
                {(stock.data?.ok ? stock.data.data.stock : []).map((x) => <option key={x.ingredient_id} value={x.ingredient_id}>{x.name}</option>)}
              </select>
              <input value={itemForm.article} onChange={(e) => setItemForm({ ...itemForm, article: e.target.value })} placeholder="Артикул" className="rounded-lg border border-line px-2 py-1.5 text-sm" />
              <input value={itemForm.price_rub} onChange={(e) => setItemForm({ ...itemForm, price_rub: e.target.value })} placeholder="Цена, ₽/ед." className="rounded-lg border border-line px-2 py-1.5 text-sm" />
              <input value={itemForm.min_lot_qty} onChange={(e) => setItemForm({ ...itemForm, min_lot_qty: e.target.value })} placeholder="Мин. партия" className="rounded-lg border border-line px-2 py-1.5 text-sm" />
              <button disabled={!itemForm.ingredient_id || save.isPending} onClick={() => save.mutate({ items: [{ action: 'upsert', ingredient_id: itemForm.ingredient_id, article: itemForm.article || undefined, price_rub: itemForm.price_rub || undefined, min_lot_qty: itemForm.min_lot_qty || undefined, lead_days: itemForm.lead_days || undefined }] })}
                className="rounded-lg bg-caramel px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-40">Добавить</button>
            </div>
          )}
        </div>

        {d.price_log.length > 0 && (
          <div className="mt-4">
            <p className="text-sm font-semibold text-graphite">История предложенных цен</p>
            <ul className="mt-1 max-h-32 space-y-1 overflow-y-auto text-xs text-graphite-soft">
              {d.price_log.map((p, i) => <li key={i}>{new Date(p.effective_from).toLocaleDateString('ru-RU')} · {p.ingredient_name} · {money(p.price_minor)}</li>)}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

