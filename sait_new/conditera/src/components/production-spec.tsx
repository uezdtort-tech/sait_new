'use client';

// Производственная спецификация заказа (сквозной процесс ТЗ):
// неизменяемый снимок согласованной конфигурации + технологическая карта (рецептуры,
// ингредиенты с расчётом, аллергены) + производственная инструкция (этапы и отметки)
// + изменения после согласования (отдельное согласование, снимок не перезаписывается).
// Все данные — из /api/orders/[id]/production-spec (PostgreSQL); фиктивных значений нет.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { apiGet, apiPost } from '@/lib/api-client';
import { money } from '@/lib/money';
import { toast } from 'sonner';
import { AlertTriangle, ClipboardList, FileText, Loader2 } from 'lucide-react';

type TechRecipe = { recipe_id: string; title: string; output_g: number; target_g: number; factor: number; output_confirmed?: boolean };
type TechIngredient = { name: string; amount: string; qty: number | null; unit: string | null; raw: string; by_recipe: { recipe_id: string; title: string; amount: string }[] };
type TechStage = { n: number; text: string; minutes: number | null; recipe_title: string };
type SpecTech = { recipes: TechRecipe[]; ingredients: TechIngredient[]; stages: TechStage[]; allergens: string[]; warnings: string[]; total_target_g: number; final_weight_g?: number } | null;

export type SpecProject = {
  product_type?: string; occasion?: string | null; event_date?: string | null; guests?: number | null;
  shape?: string | null; tiers?: number; weight_hint?: string | null; base?: string | null; filling?: string | null;
  soaking?: string | null; coating?: string | null; style?: string | null; palette?: string | null;
  inscription?: string | null; decorations?: { name?: string | null; position?: string | null; scale?: string | null; description?: string | null }[];
  dietary?: string | null; city?: string | null; address?: string | null; delivery_method?: string;
  delivery_window?: string | null; ref_urls?: string[] | null; buyer_comment?: string | null;
};
type SpecCommercial = { offer_id: string; price_minor: number; composition: string | null; lead_days: number | null; delivery_terms: string | null; notes: string | null };
type SpecData = {
  order: { id: string; order_number: string; status: string; total_minor: number; delivery_at: string | null; delivery_method: string; my_role: 'client' | 'seller'; can_work: boolean };
  spec: { version: number; fixed_at: string; project: SpecProject; commercial: SpecCommercial; tech: SpecTech; contacts?: { contact_name: string; contact_phone: string } } | null;
  stages: { id: string; rev: number; n: number; title: string; minutes: number | null; recipe_title: string | null; source: string; done_at: string | null; done_by_name: string | null }[];
  revisions: {
    id: string; rev: number; kind: 'composition' | 'price'; reason: string;
    changes: { note?: string | null; price_minor?: number; final_weight_g?: number | null; recipes?: TechRecipe[] };
    full_tech: SpecTech; status: string; created_at: string; decided_at: string | null;
    proposed_by_name: string; proposed_by_role: string; decided_by_name: string | null;
  }[];
};

const DELIVERY_RU: Record<string, string> = { courier: 'доставка курьером', pickup: 'самовывоз', pickup_point: 'пункт выдачи' };
const REV_STATUS_RU: Record<string, string> = { proposed: 'ждёт решения', accepted: 'принято', declined: 'отклонено', cancelled: 'отменено автором' };
const fmtDate = (d: string | null) => (d ? new Date(d).toLocaleDateString('ru-RU') : null);
const fmtDateTime = (d: string | null) => (d ? new Date(d).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' }) : null);

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  if (value == null || value === '' || value === false) return null;
  return (
    <div className="flex flex-wrap gap-x-2 py-0.5 text-sm">
      <span className="min-w-36 text-warmgray">{label}</span>
      <span className="min-w-0 flex-1 text-graphite">{value}</span>
    </div>
  );
}

function Section({ title, icon, children }: { title: string; icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-line bg-milk p-3" aria-label={title}>
      <h4 className="flex items-center gap-1.5 text-sm font-semibold text-graphite">{icon}{title}</h4>
      <div className="mt-2">{children}</div>
    </section>
  );
}

// Действующая редакция производственной инструкции: последняя ПРИНЯТАЯ правка с технологией,
// иначе исходный снимок (rev=0). Выполненные этапы прежних редакций показываются как история.
function activeRev(stages: SpecData['stages'], revisions: SpecData['revisions']): number {
  const accepted = revisions.filter((r) => r.status === 'accepted' && r.full_tech?.stages?.length).sort((a, b) => b.rev - a.rev);
  return accepted[0]?.rev ?? 0;
}

export function ProductionSpecPanel({ orderId }: { orderId: string }) {
  const qc = useQueryClient();
  const [showRevForm, setShowRevForm] = useState(false);
  const [revForm, setRevForm] = useState({ kind: 'composition' as 'composition' | 'price', reason: '', note: '', price_rub: '' });

  const specQ = useQuery({
    queryKey: ['production-spec', orderId],
    queryFn: async () => {
      const r = await apiGet<SpecData>(`/api/orders/${orderId}/production-spec`);
      if (!r.ok) throw new Error(r.error.message);
      return r.data;
    },
  });

  const invalidate = () => qc.invalidateQueries({ queryKey: ['production-spec', orderId] });

  const toggleStage = useMutation({
    mutationFn: (p: { rev: number; n: number; done: boolean }) =>
      apiPost<{ message: string }>(`/api/orders/${orderId}/production-stages`, p),
    onSuccess: (res) => { if (res.ok) { toast.success(res.data.message); invalidate(); } else toast.error(res.error.message); },
  });
  const propose = useMutation({
    mutationFn: () => apiPost<{ message: string }>(`/api/orders/${orderId}/spec-revisions`, {
      kind: revForm.kind,
      reason: revForm.reason,
      note: revForm.note || undefined,
      price_rub: revForm.kind === 'price' ? revForm.price_rub : undefined,
    }),
    onSuccess: (res) => {
      if (res.ok) {
        toast.success(res.data.message);
        setShowRevForm(false);
        setRevForm({ kind: 'composition', reason: '', note: '', price_rub: '' });
        invalidate();
      } else toast.error(res.error.message);
    },
  });
  const decide = useMutation({
    mutationFn: (p: { rev: number; action: 'accept' | 'decline' | 'cancel' }) =>
      apiPost<{ message: string }>(`/api/orders/${orderId}/spec-revisions/decision`, p),
    onSuccess: (res) => { if (res.ok) { toast.success(res.data.message); invalidate(); } else toast.error(res.error.message); },
  });

  if (specQ.isLoading) return <p className="flex items-center gap-2 text-sm text-warmgray"><Loader2 className="h-4 w-4 animate-spin" /> Загружаем производственную спецификацию…</p>;
  if (!specQ.data) return <p className="text-sm text-red-600">Не удалось загрузить производственную спецификацию</p>;

  const data = specQ.data;
  const { order, spec, stages, revisions } = data;
  const myRole = order.my_role === 'client' ? 'client' : 'conditer';
  const curRev = activeRev(stages, revisions);
  const curStages = stages.filter((s) => s.rev === curRev);
  const doneHistory = stages.filter((s) => s.rev !== curRev && s.done_at);
  const tech = spec?.tech ?? null;
  const project = spec?.project ?? null;
  const commercial = spec?.commercial ?? null;
  const pendingForMe = revisions.filter((r) => r.status === 'proposed' && r.proposed_by_role !== myRole);
  const pendingMine = revisions.filter((r) => r.status === 'proposed' && r.proposed_by_role === myRole);

  return (
    <div className="mt-3 space-y-3" aria-label="Производственная спецификация заказа">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-berry-tint px-3 py-1 text-xs font-semibold text-berry">
          <ClipboardList className="h-3.5 w-3.5" aria-hidden /> Производственная спецификация · заказ {order.order_number}
        </span>
        <span className="text-xs text-warmgray">снимок зафиксирован {fmtDateTime(spec?.fixed_at ?? null)}</span>
      </div>

      {!spec && (
        <p className="rounded-xl bg-amber-50 p-3 text-sm text-graphite-soft">
          Для этого заказа нет снимка производственной спецификации (заказ создан не из конструктора).
        </p>
      )}

      {project && (
        <div className="grid gap-3 sm:grid-cols-2 grid-cols-1">
          <Section title="Параметры изделия" icon={<FileText className="h-4 w-4 text-berry" aria-hidden />}>
            <Row label="Изделие" value={project.product_type} />
            <Row label="Повод" value={project.occasion} />
            <Row label="Дата события" value={fmtDate(project.event_date ?? null)} />
            <Row label="Порций" value={project.guests} />
            <Row label="Форма" value={project.shape} />
            <Row label="Ярусов" value={project.tiers} />
            <Row label="Ориентир веса" value={project.weight_hint} />
            <Row label="Вес по рецептурам" value={tech && tech.total_target_g > 0 ? `${tech.total_target_g.toLocaleString('ru-RU')} г` : null} />
            <Row label="Ограничения" value={project.dietary} />
          </Section>
          <Section title="Состав и оформление">
            <Row label="Основание" value={project.base} />
            <Row label="Начинка" value={project.filling} />
            <Row label="Пропитка" value={project.soaking} />
            <Row label="Покрытие" value={project.coating} />
            <Row label="Стиль" value={project.style} />
            <Row label="Палитра" value={project.palette} />
            <Row label="Надпись" value={project.inscription ? `«${project.inscription}»` : null} />
            {project.decorations && project.decorations.length > 0 && (
              <Row label="Декор" value={project.decorations.map((d, i) => (
                <span key={i}>{d.name}{d.position ? ` — ${d.position}` : ''}{d.description ? `: ${d.description}` : ''}{i < project.decorations!.length - 1 ? '; ' : ''}</span>
              ))} />
            )}
            <Row label="Комментарий покупателя" value={project.buyer_comment} />
          </Section>
        </div>
      )}

      {commercial && (
        <Section title="Коммерческие условия (неизменяемый snapshot предложения)">
          <Row label="Цена заказа" value={<strong className="text-berry">{money(order.total_minor)}</strong>} />
          <Row label="Состав по предложению" value={commercial.composition} />
          <Row label="Срок изготовления" value={commercial.lead_days ? `${commercial.lead_days} дн.` : null} />
          <Row label="Доставка" value={`${DELIVERY_RU[order.delivery_method] ?? order.delivery_method}${project?.delivery_window ? ` · ${project.delivery_window}` : ''}`} />
          <Row label="Условия доставки" value={commercial.delivery_terms} />
          <Row label="Примечания исполнителя" value={commercial.notes} />
          <Row label="Передать к" value={fmtDate(order.delivery_at)} />
        </Section>
      )}

      {tech && tech.recipes.length > 0 && (
        <Section title="Привязанные рецептуры (производственные карты)">
          <ul className="space-y-1 text-sm">
            {tech.recipes.map((r) => (
              <li key={r.recipe_id} className="flex flex-wrap items-baseline justify-between gap-2 rounded-lg bg-white px-3 py-2">
                <span className="min-w-0 text-graphite">{r.title}</span>
                <span className="shrink-0 text-xs text-warmgray">{r.output_confirmed === false ? `базовая инструкция — объём партии требует уточнения (партия ${r.output_g} г, ×${r.factor})` : `партия ${r.output_g} г → в изделии ${r.target_g} г (×${r.factor})`}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {tech && tech.ingredients.length > 0 && (
        <Section title="Ингредиенты и расчётные количества">
          <ul className="divide-y divide-line overflow-hidden rounded-lg bg-white text-sm" aria-label="Расчёт ингредиентов">
            {tech.ingredients.map((ing, i) => (
              <li key={i} className="flex flex-wrap items-baseline justify-between gap-2 px-3 py-1.5">
                <span className="min-w-0 text-graphite">{ing.name}</span>
                <span className="shrink-0 font-medium text-graphite">{ing.amount}</span>
              </li>
            ))}
          </ul>
          {tech.warnings.length > 0 && (
            <div className="mt-2 rounded-lg bg-amber-50 p-2 text-xs text-graphite-soft" role="note">
              {tech.warnings.map((w, i) => (
                <p key={i} className="flex items-start gap-1.5"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden /> {w}</p>
              ))}
            </div>
          )}
        </Section>
      )}

      {curStages.length > 0 && (
        <Section title={`Технологическая последовательность (редакция ${curRev})`}>
          <ol className="space-y-1.5" aria-label="Этапы производства">
            {curStages.map((s) => (
              <li key={s.id} className="flex items-start gap-2 rounded-lg bg-white px-3 py-2 text-sm">
                {order.can_work ? (
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4 shrink-0"
                    aria-label={`Этап ${s.n}: отмечен выполненным`}
                    checked={Boolean(s.done_at)}
                    disabled={toggleStage.isPending}
                    onChange={(e) => toggleStage.mutate({ rev: s.rev, n: s.n, done: e.target.checked })}
                  />
                ) : (
                  <span className={`mt-0.5 inline-block h-4 w-4 shrink-0 rounded-full border ${s.done_at ? 'border-emerald-600 bg-emerald-600' : 'border-line bg-white'}`} aria-hidden />
                )}
                <div className="min-w-0">
                  <p className={`text-graphite ${s.done_at ? 'line-through opacity-60' : ''}`}>
                    <span className="mr-1 font-semibold">{s.n}.</span>{s.title}
                    {s.minutes ? <span className="ml-1 text-xs text-warmgray">~{s.minutes} мин</span> : null}
                  </p>
                  <p className="text-xs text-warmgray">
                    {s.recipe_title ?? 'исходная редакция'}{s.done_at ? ` · выполнено ${fmtDateTime(s.done_at)}${s.done_by_name ? ` (${s.done_by_name})` : ''}` : ''}
                  </p>
                </div>
              </li>
            ))}
          </ol>
          {doneHistory.length > 0 && (
            <p className="mt-2 text-xs text-warmgray">Выполнено по прежним редакциям: {doneHistory.length} этап(ов) — сохранено как история работы.</p>
          )}
        </Section>
      )}

      {tech && tech.allergens.length > 0 && (
        <Section title="Аллергены и ограничения">
          <ul className="flex flex-wrap gap-1.5" aria-label="Аллергены">
            {tech.allergens.map((a) => (
              <li key={a} className="rounded-full bg-red-50 px-3 py-1 text-xs font-medium text-red-800">{a}</li>
            ))}
          </ul>
        </Section>
      )}

      {project?.ref_urls && project.ref_urls.length > 0 && (
        <Section title="Референсы покупателя">
          <ul className="flex flex-wrap gap-2 text-sm">
            {project.ref_urls.map((u, i) => (
              <li key={i}><a href={u} target="_blank" rel="noreferrer" className="text-berry hover:underline">референс {i + 1}</a></li>
            ))}
          </ul>
        </Section>
      )}

      {/* Изменения после согласования: отдельные согласования, снимок не перезаписывается */}
      <Section title={`Изменения после согласования (${revisions.length})`}>
        {revisions.length === 0 && <p className="text-sm text-warmgray">Изменений не было — действует исходный снимок условий.</p>}
        <ul className="space-y-2">
          {revisions.map((r) => (
            <li key={r.id} className={`rounded-lg bg-white p-3 text-sm ${r.status === 'accepted' ? 'border border-emerald-200' : r.status === 'proposed' ? 'border border-amber-300' : 'border border-line'}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium text-graphite">
                  Изменение №{r.rev} · {r.kind === 'price' ? 'цена' : 'состав'} · предложил(а) {r.proposed_by_name} ({r.proposed_by_role === 'client' ? 'покупатель' : 'исполнитель'})
                </p>
                <span className="rounded-full bg-milk-deep px-2 py-0.5 text-xs text-graphite-soft">{REV_STATUS_RU[r.status] ?? r.status}</span>
              </div>
              <p className="mt-1 text-graphite-soft">Причина: {r.reason}</p>
              {r.kind === 'price' && r.changes.price_minor != null && (
                <p className="mt-1 text-graphite">Новая цена: {money(r.changes.price_minor)} (текущая {money(order.total_minor)})</p>
              )}
              {r.changes.note && <p className="mt-1 text-graphite-soft">{r.changes.note}</p>}
              {r.full_tech?.recipes && r.full_tech.recipes.length > 0 && (
                <p className="mt-1 text-xs text-warmgray">Рецептуры: {r.full_tech.recipes.map((x) => `${x.title} → ${x.target_g} г`).join('; ')}</p>
              )}
              <p className="mt-1 text-xs text-warmgray">
                подано {fmtDateTime(r.created_at)}{r.decided_at ? ` · решение ${fmtDateTime(r.decided_at)}${r.decided_by_name ? ` (${r.decided_by_name})` : ''}` : ''}
              </p>
              {r.status === 'proposed' && r.proposed_by_role !== myRole && (
                <div className="mt-2 flex gap-2">
                  <button onClick={() => decide.mutate({ rev: r.rev, action: 'accept' })} disabled={decide.isPending} className="btn-primary !min-h-9 text-sm">Принять</button>
                  <button onClick={() => decide.mutate({ rev: r.rev, action: 'decline' })} disabled={decide.isPending} className="btn-secondary !min-h-9 text-sm">Отклонить</button>
                </div>
              )}
              {r.status === 'proposed' && r.proposed_by_role === myRole && (
                <button onClick={() => decide.mutate({ rev: r.rev, action: 'cancel' })} disabled={decide.isPending} className="mt-2 text-xs text-warmgray underline hover:text-berry">Отменить своё изменение</button>
              )}
            </li>
          ))}
        </ul>

        <button onClick={() => setShowRevForm((v) => !v)} className="mt-3 text-sm font-medium text-berry-deep underline-offset-2 hover:underline" aria-expanded={showRevForm}>
          {showRevForm ? 'Скрыть форму изменения' : 'Предложить изменение условий'}
        </button>
        {showRevForm && (
          <div className="mt-2 grid gap-2 rounded-lg border border-line bg-white p-3 sm:grid-cols-2 grid-cols-1" aria-label="Форма изменения условий">
            <label className="text-xs text-stone-600">Что меняется
              <select value={revForm.kind} onChange={(e) => setRevForm((f) => ({ ...f, kind: e.target.value as 'composition' | 'price' }))} className="mt-0.5 block w-full rounded-lg border border-line bg-white p-2 text-sm">
                <option value="composition">Состав / вес изделия</option>
                <option value="price">Цена заказа</option>
              </select>
            </label>
            {revForm.kind === 'price' && (
              <label className="text-xs text-stone-600">Новая цена, ₽
                <input type="number" min="1" value={revForm.price_rub} onChange={(e) => setRevForm((f) => ({ ...f, price_rub: e.target.value }))} className="mt-0.5 block w-full rounded-lg border border-line bg-white p-2 text-sm" />
              </label>
            )}
            <label className="text-xs text-stone-600 sm:col-span-2">Причина изменения
              <textarea value={revForm.reason} onChange={(e) => setRevForm((f) => ({ ...f, reason: e.target.value }))} rows={2} className="mt-0.5 block w-full rounded-lg border border-line bg-white p-2 text-sm" placeholder="Например: покупатель просит заменить начинку" />
            </label>
            {revForm.kind === 'composition' && (
              <label className="text-xs text-stone-600 sm:col-span-2">Пожелания к составу
                <textarea value={revForm.note} onChange={(e) => setRevForm((f) => ({ ...f, note: e.target.value }))} rows={2} className="mt-0.5 block w-full rounded-lg border border-line bg-white p-2 text-sm" placeholder="Что именно меняется; исполнитель пришлёт пересчитанную технологию" />
              </label>
            )}
            <button onClick={() => propose.mutate()} disabled={propose.isPending || !revForm.reason.trim() || (revForm.kind === 'price' && !revForm.price_rub)} className="btn-primary sm:col-span-2">
              {propose.isPending ? 'Отправляем…' : 'Отправить на согласование'}
            </button>
            <p className="text-xs text-warmgray sm:col-span-2">Изменение отправляется противоположной стороне; исходный снимок условий остаётся неизменным, применяется только после принятия.</p>
          </div>
        )}
        {pendingForMe.length > 0 && (
          <p className="mt-2 rounded-lg bg-amber-50 p-2 text-xs text-graphite-soft">Вас ждёт решение по {pendingForMe.length} изменени(ю/ям) выше.</p>
        )}
        {pendingMine.length > 0 && (
          <p className="mt-2 rounded-lg bg-milk-deep p-2 text-xs text-graphite-soft">Ваши изменения №{pendingMine.map((r) => r.rev).join(', №')} ожидают решения другой стороны.</p>
        )}
      </Section>
    </div>
  );
}
