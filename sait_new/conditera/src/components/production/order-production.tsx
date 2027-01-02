'use client';

// Производственная карточка заказа (ТЗ §9, §11, §12): рабочий документ исполнителя —
// спецификация, потребность и резервы, экономика, этапы с фактическим расходом,
// замены, готовность и передача. Покупатель внутреннюю экономику не видит.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { apiGet, apiPost, apiDelete, apiUpload } from '@/lib/api-client';
import { money } from '@/lib/money';
import { toast } from 'sonner';
import { Camera, Loader2, Package, Send } from 'lucide-react';

type ReqsLine = {
  ingredient_id: string; name: string; unit: string; required: number;
  physical: number; reserved_total: number; available: number; reserved_for_order: number;
  to_buy: number; enough: boolean; price_minor: number | null; purchase_unit: string;
};
type Reqs = {
  has_spec: boolean; planned_minutes: number | null;
  lines: ReqsLine[];
  unmapped: { recipe_title: string; name: string; raw_amount: string }[];
  spec_warnings: string[];
  insufficient: number;
  recipe_titles: [string, string][];
};
type Reservation = { id: string; ingredient_id: string; name: string; qty_base: number; consumed_base: number; status: string };
type CostData = {
  live: {
    lines: { ingredient_id: string | null; name: string; planned_base: number; unit: string; cost_minor: number | null; explain: string }[];
    materials_minor: number; labor_minor: number | null; equipment_minor: number; extras_minor: number;
    production_minor: number; cost_minor: number | null; markup_minor: number; suggested_price_minor: number | null;
    agreed_price_minor: number; margin_minor: number | null; margin_pct: number | null; warnings: string[];
    missing_price: string[];
  };
  options: { labor_minutes: number | null; labor_rate_minor_per_hour: number | null; equipment_minor: number | null; markup_pct: number | null; discount_minor: number; delivery_minor: number; extras: { label: string; minor: number } };
};
type StageRow = {
  id: string; rev: number; n: number; title: string; minutes: number | null; recipe_title: string | null;
  done_at: string | null; done_by_name: string | null; started_at: string | null; comment: string | null;
  actual: { ingredient_id: string; qty_base: number; unit: string }[] | null;
  photos: { url: string; alt: string }[] | null;
};
type StagesData = { stages: StageRow[] };
type SpecData = {
  order: { id: string; order_number: string; status: string; total_minor: number; delivery_at: string | null; delivery_method: string; my_role: string };
  spec: {
    project?: Record<string, unknown>;
    commercial?: { price_minor: number; composition: string | null; lead_days: number | null; delivery_terms: string | null };
    tech?: { recipes: { title: string; output_g: number; target_g: number; output_confirmed?: boolean }[]; ingredients: { name: string; amount: string; qty: number | null; unit: string | null }[]; stages: { n: number; text: string }[]; allergens: string[]; warnings: string[]; total_target_g: number };
  } | null;
  stages: StageRow[];
};
type Substitution = {
  id: string; from_name: string; to_name: string; reason: string; allergen_delta: string[];
  requires_client: boolean; status: string; proposed_by_name: string;
};

const STATUS_RU: Record<string, string> = {
  new: 'новый', awaiting_payment: 'ждёт оплату', payment_reported: 'заявлен платёж',
  payment_confirmed: 'оплачен', in_progress: 'в производстве', ready: 'готов',
  delivering: 'в доставке', completed: 'завершён', cancelled: 'отменён', rejected: 'отклонён',
};

const fmt = (x: number) => x.toLocaleString('ru-RU');

export function OrderProduction({ orderId }: { orderId: string }) {
  const qc = useQueryClient();
  const [tab, setTab] = useState<'spec' | 'materials' | 'cost' | 'stages' | 'substitutions'>('spec');
  const [reserveKey] = useState(() => `reserve-ui:${orderId}:${Date.now()}`);
  const [stageForm, setStageForm] = useState<{ n: number; actual: string; comment: string } | null>(null);
  const [costForm, setCostForm] = useState({ labor_rate: '', equipment: '', extras: '', markup: '' });
  const [substForm, setSubstForm] = useState({ from: '', to: '', reason: '' });
  const [handoverForm, setHandoverForm] = useState({ method: 'pickup', received_name: '' });

  const spec = useQuery({ queryKey: ['order-spec', orderId], queryFn: () => apiGet<SpecData>(`/api/orders/${orderId}/production-spec`) });
  const reqs = useQuery({ queryKey: ['order-reqs', orderId], queryFn: () => apiGet<Reqs>(`/api/orders/${orderId}/requirements`) });
  const reservations = useQuery({ queryKey: ['order-resv', orderId], queryFn: () => apiGet<{ reservations: Reservation[] }>(`/api/orders/${orderId}/reservations`) });
  const cost = useQuery({ queryKey: ['order-cost', orderId], queryFn: () => apiGet<CostData>(`/api/orders/${orderId}/cost`) });
  const stages = useQuery({ queryKey: ['order-stages', orderId], queryFn: () => apiGet<StagesData>(`/api/orders/${orderId}/production-spec`) });
  const substitutions = useQuery({ queryKey: ['order-subst', orderId], queryFn: () => apiGet<{ substitutions: Substitution[] }>(`/api/orders/${orderId}/substitutions`) });
  const ingredients = useQuery({ queryKey: ['ingredients-all'], queryFn: () => apiGet<{ ingredients: { id: string; name: string }[] }>('/api/ingredients') });

  const invalidate = () => { void qc.invalidateQueries({ queryKey: ['order-reqs', orderId] }); void qc.invalidateQueries({ queryKey: ['order-resv', orderId] }); void qc.invalidateQueries({ queryKey: ['order-cost', orderId] }); void qc.invalidateQueries({ queryKey: ['order-stages', orderId] }); void qc.invalidateQueries({ queryKey: ['production-plan'] }); void qc.invalidateQueries({ queryKey: ['wh-stock'] }); void qc.invalidateQueries({ queryKey: ['order-spec', orderId] }); };

  const reserve = useMutation({
    mutationFn: () => apiPost<{ reserved: unknown[]; shortfall: unknown[] }>(`/api/orders/${orderId}/reservations`, { idempotency_key: reserveKey }),
    onSuccess: (res) => {
      if (res.ok) {
        toast.success(`${res.data.reserved.length} позиций зарезервировано${res.data.shortfall.length ? `, ${res.data.shortfall.length} в потребность закупки` : ''}`);
        invalidate();
      } else toast.error(res.error.message);
    },
  });
  const release = useMutation({
    mutationFn: () => apiDelete<{ released: number; message: string }>(`/api/orders/${orderId}/reservations`),
    onSuccess: (res) => { if (res.ok) { toast.success(res.data.message); invalidate(); } else toast.error(res.error.message); },
  });
  const saveCost = useMutation({
    mutationFn: () => apiPost<{ rev: number; message: string }>(`/api/orders/${orderId}/cost`, {
      labor_rate_rub: costForm.labor_rate || undefined, equipment_rub: costForm.equipment || undefined,
      extras_rub: costForm.extras || undefined, markup_pct: costForm.markup || undefined,
    }),
    onSuccess: (res) => { if (res.ok) { toast.success(res.data.message); invalidate(); } else toast.error(res.error.message); },
  });
  const stageAction = useMutation({
    mutationFn: (args: { n: number; action: 'start' | 'complete'; actual?: string; comment?: string; photoUrl?: string; idempotency_key?: string }) => {
      const lines = (args.actual ?? '').split(';').map((s) => s.trim()).filter(Boolean).map((s) => {
        const m = s.match(/^(.+?)\s+(\d+(?:[.,]\d+)?\s*(?:кг|г|гр|л|мл|шт))$/i);
        const namePart = m?.[1];
        const qtyPart = m?.[2];
        if (!namePart || !qtyPart) return null;
        const ing = allIngredients().find((i) => i.name.toLowerCase() === namePart.trim().toLowerCase());
        return ing ? { ingredient_id: ing.id, qty: qtyPart } : null;
      }).filter((x): x is { ingredient_id: string; qty: string } => x != null);
      if (lines.length !== (args.actual ?? '').split(';').filter((x) => x.trim()).length) {
        toast.error('Не удалось сопоставить имя позиции со справочником — введите точное название');
        return Promise.resolve({ ok: true as const, data: { message: 'проверьте имена позиций' } as { message: string } });
      }
      return apiPost<{ message: string }>(`/api/orders/${orderId}/production-stages`, {
        rev: 0, n: args.n, action: args.action,
        actual: lines.length ? lines : undefined,
        comment: args.comment || undefined,
        photos: args.photoUrl ? [{ url: args.photoUrl, alt: 'фото этапа' }] : undefined,
        idempotency_key: args.idempotency_key,
      });
    },
    onSuccess: (res) => {
      if (res.ok) { toast.success(res.data.message); setStageForm(null); invalidate(); }
      else toast.error(res.error.message);
    },
  });
  const allIngredients = () => ingredients.data?.ok ? ingredients.data.data.ingredients : [];

  const uploadPhoto = async (): Promise<string | null> => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = 'image/*';
    const picked = await new Promise<File | null>((resolve) => {
      input.onchange = () => resolve(input.files?.[0] ?? null);
      input.click();
    });
    if (!picked) return null;
    const fd = new FormData(); fd.append('file', picked);
    const res = await apiUpload<{ url: string }>('/api/upload', fd);
    return res.ok ? res.data.url : null;
  };
  const completeWithPhoto = async (n: number) => {
    const url = await uploadPhoto();
    stageAction.mutate({ n, action: 'complete', actual: stageForm?.actual, comment: stageForm?.comment, photoUrl: url ?? undefined, idempotency_key: `stage-ui:${orderId}:${n}:${Date.now()}` });
  };
  const markReady = useMutation({
    mutationFn: async () => {
      const url = await uploadPhoto();
      if (!url) throw new Error('Фото обязательно для перевода в «Готов»');
      return apiPost<{ message: string }>(`/api/orders/${orderId}/status`, { status: 'ready', fulfilment_photos: [{ url, alt: 'Готовое изделие' }] });
    },
    onSuccess: (res) => {
      if (res.ok) { toast.success('Заказ переведён в «Готов»'); invalidate(); }
      else toast.error(res.error.message);
    },
  });
  const handover = useMutation({
    mutationFn: () => apiPost<{ message: string }>(`/api/orders/${orderId}/handover`, { method: handoverForm.method, received_name: handoverForm.received_name || undefined }),
    onSuccess: (res) => { if (res.ok) { toast.success(res.data.message); invalidate(); } else toast.error(res.error.message); },
  });
  const proposeSubst = useMutation({
    mutationFn: () => apiPost<{ message: string }>(`/api/orders/${orderId}/substitutions`, {
      from_ingredient_id: substForm.from, to_ingredient_id: substForm.to, reason: substForm.reason,
      idempotency_key: `subst-ui:${orderId}:${Date.now()}`,
    }),
    onSuccess: (res) => { if (res.ok) { toast.success(res.data.message); setSubstForm({ from: '', to: '', reason: '' }); void qc.invalidateQueries({ queryKey: ['order-subst', orderId] }); } else toast.error(res.error.message); },
  });

  const order = spec.data?.ok ? spec.data.data.order : null;
  const specData = spec.data?.ok ? spec.data.data.spec : null;
  const reqsData = reqs.data?.ok ? reqs.data.data : null;
  const stageRows = stages.data?.ok ? stages.data.data.stages.filter((s) => s.rev === 0) : [];
  const costData = cost.data?.ok ? cost.data.data.live : null;
  const myRole = order?.my_role;
  const canWork = myRole === 'seller';
  const status = order?.status ?? '';

  if (spec.isLoading) return <p className="flex items-center gap-2 text-sm text-warmgray"><Loader2 className="h-4 w-4 animate-spin" /> Загрузка спецификации…</p>;
  if (spec.isError || !order) return <p className="text-sm text-red-700">Заказ не найден или нет доступа.</p>;

  return (
    <div>
      <div className="mb-4 rounded-2xl border border-line bg-white p-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-display text-lg font-bold text-graphite">{order.order_number}</span>
          <span className="rounded-full bg-milk px-2 py-0.5 text-xs text-graphite-soft">{STATUS_RU[status] ?? status}</span>
          <span className="text-sm text-graphite-soft">{money(order.total_minor)}</span>
          <span className="text-xs text-warmgray">Выдача: {order.delivery_at ? new Date(order.delivery_at).toLocaleDateString('ru-RU') : '—'}</span>
        </div>
        {specData?.commercial?.composition && <p className="mt-2 text-sm text-graphite-soft">{specData.commercial.composition}</p>}
        {specData?.tech && (
          <div className="mt-2 flex flex-wrap gap-1">
            {specData.tech.allergens.map((a) => <span key={a} className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] text-red-700">{a}</span>)}
          </div>
        )}
      </div>

      <div className="mb-4 flex flex-wrap gap-2">
        {([['spec', 'Спецификация'], ['materials', 'Материалы и резервы'], ['cost', 'Себестоимость'], ['stages', 'Этапы производства'], ['substitutions', 'Замены']] as const).map(([k, label]) => (
          <button key={k} onClick={() => setTab(k)}
            className={`rounded-full border px-4 py-1.5 text-sm transition ${tab === k ? 'border-caramel bg-caramel/10 text-caramel' : 'border-line text-graphite-soft hover:border-caramel'}`}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'spec' && (
        <div className="space-y-3">
          {!specData?.tech && <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">Заказ без привязанных рецептур — кондитер может оформить изменение состава через согласование.</p>}
          {specData?.tech?.recipes.map((r) => (
            <div key={r.title} className="rounded-xl border border-line bg-white p-3 text-sm">
              <p className="font-semibold text-graphite">{r.title}</p>
              {r.output_confirmed === false ? (
                <p className="text-xs text-amber-800">Базовая инструкция: выход партии не подтверждён автором карты — объём партии требует ручного уточнения (в снимке зафиксирован объём партии карты: {r.output_g} г)</p>
              ) : (
                <p className="text-xs text-warmgray">выход партии {r.output_g} г → в изделии {r.target_g} г</p>
              )}
            </div>
          ))}
          {specData?.tech?.ingredients.map((i) => (
            <div key={i.name} className="flex items-center justify-between rounded-xl border border-line bg-white px-3 py-2 text-sm">
              <span className="text-graphite">{i.name}</span>
              <span className="text-graphite-soft">{i.amount}</span>
            </div>
          ))}
          {specData?.tech?.warnings.map((w) => <p key={w} className="rounded-xl border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">{w}</p>)}
        </div>
      )}

      {tab === 'materials' && (
        <div className="space-y-3">
          {canWork && (
            <div className="flex flex-wrap gap-2">
              <button onClick={() => reserve.mutate()} disabled={reserve.isPending} className="inline-flex items-center gap-1 rounded-xl bg-caramel px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                <Package className="h-4 w-4" aria-hidden /> {reserve.isPending ? 'Резервирование…' : 'Зарезервировать доступное'}
              </button>
              <button onClick={() => release.mutate()} className="rounded-xl border border-line px-4 py-2 text-sm text-graphite-soft hover:border-caramel">Освободить резервы</button>
            </div>
          )}
          {reqsData && !reqsData.has_spec && <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">Производственная спецификация не содержит привязок рецептур — потребность рассчитать нельзя. Оформите изменение состава.</p>}
          {reqsData && reqsData.has_spec && (
            <div className="overflow-x-auto rounded-2xl border border-line bg-white">
              <table className="w-full min-w-200 text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-warmgray">
                    <th className="px-3 py-2">Ингредиент</th>
                    <th className="px-3 py-2">Требуется</th>
                    <th className="px-3 py-2">Доступно на складе</th>
                    <th className="px-3 py-2">Резерв под заказ</th>
                    <th className="px-3 py-2">Докупить</th>
                  </tr>
                </thead>
                <tbody>
                  {reqsData.lines.map((l) => (
                    <tr key={l.ingredient_id} className="border-b border-line/60">
                      <td className="px-3 py-2 font-medium text-graphite">{l.name}</td>
                      <td className="px-3 py-2">{fmt(l.required)} {l.unit}</td>
                      <td className="px-3 py-2">{fmt(l.available)} {l.unit}</td>
                      <td className="px-3 py-2 text-amber-700">{fmt(l.reserved_for_order)} {l.unit}</td>
                      <td className={`px-3 py-2 ${l.enough ? 'text-green-700' : 'font-semibold text-red-700'}`}>{l.enough ? '—' : `${fmt(l.to_buy)} ${l.unit}`}</td>
                    </tr>
                  ))}
                  {reqsData.lines.length === 0 && <tr><td colSpan={5} className="px-3 py-6 text-center text-warmgray">Сводимых к складу позиций нет (строки «по вкусу»/ложки ведутся вручную)</td></tr>}
                </tbody>
              </table>
            </div>
          )}
          {reqsData?.unmapped.length ? (
            <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
              Не сведено к номенклатуре: {reqsData.unmapped.map((u) => `${u.name} (${u.raw_amount})`).join('; ')} — учтите вручную или свяжите позиции в библиотеке рецептур.
            </p>
          ) : null}
          {(reservations.data?.ok && reservations.data.data.reservations.length > 0) && (
            <div className="rounded-2xl border border-line bg-white p-3 text-sm">
              <p className="mb-1 font-semibold text-graphite">Активные резервы</p>
              {reservations.data.data.reservations.filter((r) => r.status === 'active').map((r) => (
                <p key={r.id} className="text-graphite-soft">{r.name}: {fmt(r.qty_base)} → списано {fmt(r.consumed_base)}</p>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'cost' && (
        <div className="space-y-3">
          {canWork && (
            <div className="grid gap-2 rounded-2xl border border-line bg-white p-4 sm:grid-cols-4">
              <input value={costForm.labor_rate} onChange={(e) => setCostForm({ ...costForm, labor_rate: e.target.value })} placeholder="Ставка часа, ₽" className="rounded-lg border border-line px-3 py-2 text-sm" aria-label="Ставка часа" />
              <input value={costForm.equipment} onChange={(e) => setCostForm({ ...costForm, equipment: e.target.value })} placeholder="Оборудование/энергия, ₽" className="rounded-lg border border-line px-3 py-2 text-sm" aria-label="Оборудование" />
              <input value={costForm.extras} onChange={(e) => setCostForm({ ...costForm, extras: e.target.value })} placeholder="Упаковка/декор, ₽" className="rounded-lg border border-line px-3 py-2 text-sm" aria-label="Упаковка" />
              <input value={costForm.markup} onChange={(e) => setCostForm({ ...costForm, markup: e.target.value })} placeholder="Наценка, %" className="rounded-lg border border-line px-3 py-2 text-sm" aria-label="Наценка" />
              <button onClick={() => saveCost.mutate()} disabled={saveCost.isPending} className="rounded-xl bg-caramel px-4 py-2 text-sm font-semibold text-white sm:col-span-4">
                Сохранить снапшот расчёта (согласованную цену не меняет)
              </button>
            </div>
          )}
          {costData && (
            <div className="rounded-2xl border border-line bg-white p-4 text-sm">
              <table className="w-full text-sm">
                <thead><tr className="text-left text-xs uppercase text-warmgray"><th className="py-1">Позиция</th><th className="py-1">Расчёт</th><th className="py-1 text-right">Стоимость</th></tr></thead>
                <tbody>
                  {costData.lines.map((l) => (
                    <tr key={l.name} className="border-t border-line/60">
                      <td className="py-1.5 text-graphite">{l.name}</td>
                      <td className="py-1.5 text-xs text-warmgray">{l.explain}</td>
                      <td className="py-1.5 text-right text-graphite">{l.cost_minor != null ? money(l.cost_minor) : 'нет цены'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="mt-3 space-y-1 border-t border-line pt-3">
                <p className="flex justify-between"><span className="text-warmgray">Материалы:</span><b>{money(costData.materials_minor)}</b></p>
                <p className="flex justify-between"><span className="text-warmgray">Производственные затраты (труд{costData.labor_minor != null ? '' : ' — ставка не задана'} + оборудование):</span><b>{money(costData.production_minor)}</b></p>
                <p className="flex justify-between"><span className="text-warmgray">Прочее (упаковка/декор):</span><b>{money(costData.extras_minor)}</b></p>
                <p className="flex justify-between text-base"><span className="text-graphite">Себестоимость:</span><b className={costData.cost_minor == null ? 'text-amber-700' : 'text-graphite'}>{costData.cost_minor != null ? money(costData.cost_minor) : 'неполные данные'}</b></p>
                <p className="flex justify-between"><span className="text-warmgray">Согласованная цена покупателя:</span><b className="text-caramel">{money(costData.agreed_price_minor)}</b></p>
                <p className="flex justify-between"><span className="text-warmgray">Плановая маржа:</span><b className={(costData.margin_minor ?? 0) >= 0 ? 'text-green-700' : 'text-red-700'}>{costData.margin_minor != null ? `${money(costData.margin_minor)} (${costData.margin_pct ?? 0}%)` : '—'}</b></p>
              </div>
              {costData.warnings.map((w) => <p key={w} className="mt-2 rounded-lg bg-amber-50 p-2 text-xs text-amber-800">{w}</p>)}
              <p className="mt-2 text-xs text-warmgray">Изменение закупочных цен не пересчитывает уже сохранённые снапшоты и не трогает согласованную цену.</p>
            </div>
          )}
        </div>
      )}

      {tab === 'stages' && (
        <div className="space-y-2">
          {stageRows.map((s) => (
            <div key={s.id} className={`rounded-2xl border p-3 ${s.done_at ? 'border-green-200 bg-green-50/50' : 'border-line bg-white'}`}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-display text-sm font-bold text-graphite">{s.n}.</span>
                <span className="text-sm text-graphite">{s.title}</span>
                {s.recipe_title && <span className="rounded-full bg-milk px-2 py-0.5 text-[11px] text-graphite-soft">{s.recipe_title}</span>}
                {s.minutes != null && <span className="text-xs text-warmgray">~{s.minutes} мин</span>}
                {s.done_at
                  ? <span className="rounded-full bg-green-100 px-2 py-0.5 text-[11px] text-green-700">выполнен{s.done_by_name ? ` · ${s.done_by_name}` : ''}</span>
                  : s.started_at && <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[11px] text-blue-700">в работе</span>}
              </div>
              {s.actual && s.actual.length > 0 && (
                <p className="mt-1 text-xs text-warmgray">Фактический расход: {s.actual.map((a) => `${fmt(a.qty_base)} ${a.unit}`).join(', ')}</p>
              )}
              {s.comment && <p className="mt-1 text-xs text-graphite-soft">Комментарий: {s.comment}</p>}
              {s.photos && s.photos.length > 0 && (
                <div className="mt-1 flex gap-1">{s.photos.map((p) => <img key={p.url} src={p.url} alt={p.alt} className="h-12 w-12 rounded object-cover" />)}</div>
              )}
              {canWork && !s.done_at && (
                <div className="mt-2">
                  {stageForm?.n === s.n ? (
                    <div className="space-y-2">
                      <input value={stageForm.actual} onChange={(e) => setStageForm({ ...stageForm, actual: e.target.value })}
                        placeholder="Факт. расход: Сахар 500 г; Мука 1.2 кг (по имени позиции, через ;)" className="block w-full rounded-lg border border-line px-2 py-1.5 text-xs" />
                      <input value={stageForm.comment} onChange={(e) => setStageForm({ ...stageForm, comment: e.target.value })}
                        placeholder="Комментарий / причина отклонения" className="block w-full rounded-lg border border-line px-2 py-1.5 text-xs" />
                      <div className="flex gap-2">
                        <button onClick={() => stageAction.mutate({ n: s.n, action: 'start' })} className="rounded-lg border border-line px-3 py-1.5 text-xs text-graphite-soft">Начать</button>
                        <button onClick={() => completeWithPhoto(s.n)} disabled={stageAction.isPending} className="inline-flex items-center gap-1 rounded-lg bg-caramel px-3 py-1.5 text-xs font-semibold text-white">
                          <Camera className="h-3 w-3" aria-hidden /> Завершить (+фото)
                        </button>
                        <button onClick={() => setStageForm(null)} className="rounded-lg border border-line px-3 py-1.5 text-xs text-graphite-soft">Отмена</button>
                      </div>
                    </div>
                  ) : (
                    <button onClick={() => setStageForm({ n: s.n, actual: '', comment: '' })} className="rounded-lg border border-line px-3 py-1.5 text-xs text-graphite-soft hover:border-caramel">
                      Начать / завершить этап…
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}
          {stageRows.length === 0 && <p className="text-sm text-warmgray">Этапы не заведены (спецификация без рецептур).</p>}
        </div>
      )}

      {tab === 'substitutions' && (
        <div className="space-y-3">
          {canWork && (
            <div className="grid gap-2 rounded-2xl border border-line bg-white p-4 sm:grid-cols-3">
              <select value={substForm.from} onChange={(e) => setSubstForm({ ...substForm, from: e.target.value })} className="rounded-lg border border-line px-2 py-2 text-sm">
                <option value="">— заменяемый ингредиент —</option>
                {(reqsData?.lines ?? []).map((l) => <option key={l.ingredient_id} value={l.ingredient_id}>{l.name}</option>)}
              </select>
              <select value={substForm.to} onChange={(e) => setSubstForm({ ...substForm, to: e.target.value })} className="rounded-lg border border-line px-2 py-2 text-sm">
                <option value="">— замена —</option>
                {allIngredients().map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
              </select>
              <input value={substForm.reason} onChange={(e) => setSubstForm({ ...substForm, reason: e.target.value })} placeholder="Причина замены (обязательно)" className="rounded-lg border border-line px-2 py-2 text-sm" />
              <button onClick={() => proposeSubst.mutate()} disabled={!substForm.from || !substForm.to || !substForm.reason || proposeSubst.isPending}
                className="rounded-xl bg-caramel px-4 py-2 text-sm font-semibold text-white sm:col-span-3 disabled:opacity-50">
                Предложить замену (аллергенную — согласует покупатель)
              </button>
            </div>
          )}
          {(substitutions.data?.ok ? substitutions.data.data.substitutions : []).map((s) => (
            <div key={s.id} className="rounded-xl border border-line bg-white p-3 text-sm">
              <p className="text-graphite">{s.from_name} → <b>{s.to_name}</b></p>
              <p className="text-xs text-warmgray">Причина: {s.reason} · предложил: {s.proposed_by_name} · статус: {s.status}</p>
              {s.allergen_delta.length > 0 && <p className="mt-1 rounded bg-red-50 px-2 py-1 text-xs text-red-700">Новые аллергены: {s.allergen_delta.join(', ')} — требуется согласие покупателя</p>}
            </div>
          ))}
          {(substitutions.data?.ok ? substitutions.data.data.substitutions : []).length === 0 && <p className="text-sm text-warmgray">Замены не предлагались.</p>}
        </div>
      )}

      {canWork && ['in_progress', 'ready', 'delivering'].includes(status) && (
        <div className="mt-5 rounded-2xl border border-line bg-white p-4">
          <p className="mb-2 text-sm font-semibold text-graphite">Готовность и передача</p>
          {status !== 'ready' && status !== 'delivering' && (
            <button onClick={() => markReady.mutate()} disabled={markReady.isPending}
              className="inline-flex items-center gap-1 rounded-xl bg-green-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
              <Camera className="h-4 w-4" aria-hidden /> Перевести в «Готов» (фото обязательно)
            </button>
          )}
          {['ready', 'delivering'].includes(status) && (
            <div className="flex flex-wrap items-end gap-2">
              <select value={handoverForm.method} onChange={(e) => setHandoverForm({ ...handoverForm, method: e.target.value })} className="rounded-lg border border-line px-2 py-2 text-sm" aria-label="Способ передачи">
                <option value="pickup">Самовывоз</option>
                <option value="courier">Курьер</option>
                <option value="pickup_point">Пункт выдачи</option>
              </select>
              <input value={handoverForm.received_name} onChange={(e) => setHandoverForm({ ...handoverForm, received_name: e.target.value })} placeholder="Кому передано (ФИО)" className="rounded-lg border border-line px-2 py-2 text-sm" />
              <button onClick={() => handover.mutate()} disabled={handover.isPending}
                className="inline-flex items-center gap-1 rounded-xl bg-caramel px-4 py-2 text-sm font-semibold text-white">
                <Send className="h-4 w-4" aria-hidden /> Зафиксировать передачу
              </button>
            </div>
          )}
          <p className="mt-2 text-xs text-warmgray">Расчёт — прямой между покупателем и кондитером; платформа не подтверждает получение и не удерживает деньги.</p>
        </div>
      )}
    </div>
  );
}
