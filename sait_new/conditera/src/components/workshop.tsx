'use client';

// Мастерская кондитера (ТЗ §3.6): входящие заявки конструктора → собственное предложение,
// список отправленных предложений со статусами решений покупателя.
// Производственная привязка (сквозной процесс ТЗ): к предложению можно привязать рецептуры
// из библиотеки (46+ производственных карт) с параметрами пересчёта (выход партии → масса
// в изделии); сервер считает ингредиенты, этапы и аллергены — до отправки доступен
// предварительный расчёт, предупреждения о нехватке данных показываются кондитеру.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import Link from 'next/link';
import { apiGet, apiPost } from '@/lib/api-client';
import { money } from '@/lib/money';
import { toast } from 'sonner';
import { AlertTriangle, ChefHat, Inbox, Loader2, Plus, Send, Trash2 } from 'lucide-react';

type InboxItem = {
  id: string; product_type: string; occasion: string | null; event_date: string | null; guests: number | null;
  weight_hint: string | null; tiers: number; estimate_minor: number | null; budget_min_minor: number | null;
  budget_max_minor: number | null; city: string | null; delivery_method: string; delivery_window: string | null;
  palette: string | null; inscription: string | null; decorations: { name?: string; position?: string; scale?: string; rotation?: number; description?: string }[];
  dietary: string | null; created_at: string; client_name: string; offers_total: number; my_offers: number;
};

const fmtDate = (d: string | null) => (d ? new Date(d).toLocaleDateString('ru-RU') : null);
type TechSummary = {
  final_weight_g?: number | null;
  recipes?: { recipe_id: string; title: string; output_g: number; target_g: number; factor: number }[] | null;
  warnings?: string[] | null;
  ingredients_count?: number | null;
  stages_count?: number | null;
  allergens?: string[] | null;
};
type MyOffer = {
  id: string; project_id: string; price_minor: number; composition: string | null; lead_days: number | null;
  status: string; created_at: string; product_type: string; occasion: string | null; project_status: string;
  client_name: string; final_weight_g?: number | null; spec_recipes?: unknown; tech?: TechSummary | null;
};
type RecipeItem = {
  id: string; title: string; description: string | null; allergens: string[]; price_minor: number;
  author: string; own: boolean; is_public: boolean; ingredients_count: number; minutes_total: number;
};

const DELIVERY_RU: Record<string, string> = { courier: 'доставка курьером', pickup: 'самовывоз', pickup_point: 'пункт выдачи' };
const OFFER_STATUS_RU: Record<string, string> = { sent: 'ждёт решения', accepted: 'принято', declined: 'отклонено', withdrawn: 'отозвано' };

type Binding = { recipe_id: string; output_g: string; target_g: string };
type TechPreview = {
  recipes: { recipe_id: string; title: string; output_g: number; target_g: number; factor: number }[];
  ingredients: { name: string; amount: string }[];
  stages: { n: number; text: string; minutes: number | null; recipe_title: string }[];
  allergens: string[];
  warnings: string[];
  total_target_g: number;
};

function TechPreviewView({ tech }: { tech: TechPreview }) {
  return (
    <div className="mt-2 rounded-xl border border-line bg-milk p-3 text-sm" aria-label="Предварительный расчёт технологии">
      <p className="text-xs font-semibold uppercase tracking-wide text-warmgray">Расчёт ингредиентов (сервер, по производственным картам)</p>
      <ul className="mt-1.5 grid gap-x-4 gap-y-0.5 sm:grid-cols-2 grid-cols-1">
        {tech.ingredients.map((ing, i) => (
          <li key={i} className="flex items-baseline justify-between gap-2">
            <span className="min-w-0 text-graphite">{ing.name}</span>
            <span className="shrink-0 font-medium text-graphite">{ing.amount}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-warmgray">
        Этапов: {tech.stages.length} · масса заготовок: {tech.total_target_g.toLocaleString('ru-RU')} г
        {tech.allergens.length > 0 && ` · аллергены: ${tech.allergens.join(', ')}`}
      </p>
      {tech.warnings.length > 0 && (
        <div className="mt-2 rounded-lg bg-amber-50 p-2 text-xs text-graphite-soft" role="note">
          {tech.warnings.map((w, i) => (
            <p key={i} className="flex items-start gap-1.5"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden /> {w}</p>
          ))}
        </div>
      )}
    </div>
  );
}

// Форма предложения: цена/срок/состав + привязка рецептур с параметрами пересчёта
function OfferForm({ projectId, onDone }: { projectId: string; onDone: () => void }) {
  const qc = useQueryClient();
  const [offer, setOffer] = useState({ price: '', lead_days: '', composition: '', delivery_terms: '', notes: '' });
  const [finalWeight, setFinalWeight] = useState('');
  const [bindings, setBindings] = useState<Binding[]>([]);
  const [pickId, setPickId] = useState('');
  const [preview, setPreview] = useState<TechPreview | null>(null);

  const recipesQ = useQuery({
    queryKey: ['recipes-for-offer'],
    queryFn: async () => {
      const r = await apiGet<{ recipes: RecipeItem[] }>('/api/recipes');
      if (!r.ok) throw new Error(r.error.message);
      return r.data.recipes;
    },
  });

  const send = useMutation({
    mutationFn: () => apiPost<{ message: string }>('/api/builder/offers', {
      project_id: projectId,
      price_rub: offer.price,
      composition: offer.composition,
      lead_days: offer.lead_days ? Number(offer.lead_days) : undefined,
      delivery_terms: offer.delivery_terms || undefined,
      notes: offer.notes || undefined,
      final_weight_g: finalWeight ? Number(finalWeight) : undefined,
      recipes: bindings.length > 0
        ? bindings.map((b) => ({ recipe_id: b.recipe_id, output_g: Number(b.output_g), target_g: Number(b.target_g) }))
        : undefined,
    }),
    onSuccess: (res) => {
      if (res.ok) {
        toast.success(res.data.message);
        qc.invalidateQueries({ queryKey: ['builder-inbox'] });
        qc.invalidateQueries({ queryKey: ['builder-my-offers'] });
        onDone();
      } else toast.error(res.error?.message ?? 'Ошибка');
    },
  });

  const calcPreview = useMutation({
    mutationFn: () => apiPost<{ tech: TechPreview }>('/api/builder/offers/preview', {
      project_id: projectId,
      final_weight_g: finalWeight ? Number(finalWeight) : undefined,
      recipes: bindings.map((b) => ({ recipe_id: b.recipe_id, output_g: Number(b.output_g), target_g: Number(b.target_g) })),
    }),
    onSuccess: (res) => { if (res.ok) setPreview(res.data.tech); else toast.error(res.error.message); },
  });

  const recipes = recipesQ.data ?? [];
  const addBinding = () => {
    if (!pickId || bindings.some((b) => b.recipe_id === pickId)) return;
    setBindings((v) => [...v, { recipe_id: pickId, output_g: '1000', target_g: '' }]);
    setPickId('');
  };

  return (
    <div className="mt-3 grid gap-2 sm:grid-cols-2 grid-cols-1" aria-label="Форма предложения">
      <input aria-label="Цена предложения, ₽" type="number" min="1" placeholder="Цена, ₽" className="input-base" value={offer.price} onChange={(e) => setOffer((f) => ({ ...f, price: e.target.value }))} />
      <input aria-label="Срок изготовления, дней" type="number" min="0" placeholder="Срок изготовления, дней" className="input-base" value={offer.lead_days} onChange={(e) => setOffer((f) => ({ ...f, lead_days: e.target.value }))} />
      <textarea aria-label="Состав и объём" placeholder="Состав, вес, что входит в цену" className="input-base sm:col-span-2" rows={2} value={offer.composition} onChange={(e) => setOffer((f) => ({ ...f, composition: e.target.value }))} />
      <input aria-label="Условия доставки" placeholder="Условия доставки" className="input-base" value={offer.delivery_terms} onChange={(e) => setOffer((f) => ({ ...f, delivery_terms: e.target.value }))} />
      <input aria-label="Уточнения" placeholder="Уточнения (необязательно)" className="input-base" value={offer.notes} onChange={(e) => setOffer((f) => ({ ...f, notes: e.target.value }))} />

      {/* Производственная привязка: рецептуры библиотеки → расчёт ингредиентов сервером */}
      <div className="sm:col-span-2 rounded-xl border border-line bg-milk p-3">
        <p className="text-sm font-semibold text-graphite">Рецептуры и расчёт ингредиентов</p>
        <p className="text-xs text-warmgray">Выход партии — сколько даёт ваша заготовка по карте; масса в изделии — сколько её нужно. Ингредиенты пересчитает сервер.</p>
        {bindings.length > 0 && (
          <ul className="mt-2 space-y-2">
            {bindings.map((b, idx) => {
              const r = recipes.find((x) => x.id === b.recipe_id);
              return (
                <li key={b.recipe_id} className="grid gap-2 rounded-lg bg-white p-2 sm:grid-cols-[1fr_auto_auto_auto] grid-cols-1 items-center" aria-label={`Рецептура ${r?.title ?? ''}`}>
                  <span className="min-w-0 truncate text-sm text-graphite">{r?.title ?? b.recipe_id.slice(0, 8)}</span>
                  <label className="text-xs text-stone-600">выход партии, г
                    <input type="number" min="50" max="20000" aria-label="Выход партии, граммы" className="mt-0.5 block w-28 rounded-lg border border-line p-1.5 text-sm" value={b.output_g} onChange={(e) => setBindings((v) => v.map((x, i) => (i === idx ? { ...x, output_g: e.target.value } : x)))} />
                  </label>
                  <label className="text-xs text-stone-600">в изделии, г
                    <input type="number" min="10" max="20000" aria-label="Масса в изделии, граммы" className="mt-0.5 block w-28 rounded-lg border border-line p-1.5 text-sm" value={b.target_g} onChange={(e) => setBindings((v) => v.map((x, i) => (i === idx ? { ...x, target_g: e.target.value } : x)))} />
                  </label>
                  <button onClick={() => setBindings((v) => v.filter((_, i) => i !== idx))} aria-label="Убрать рецептуру" className="justify-self-end rounded-lg border border-line p-2 text-stone-500 hover:text-red-600 touch-target">
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <label className="text-xs text-stone-600">Рецептура из библиотеки
            <select aria-label="Выбор рецептуры" value={pickId} onChange={(e) => setPickId(e.target.value)} className="mt-0.5 block w-72 max-w-full rounded-lg border border-line bg-white p-2 text-sm">
              <option value="">— выберите —</option>
              {recipes.filter((r) => !bindings.some((b) => b.recipe_id === r.id)).map((r) => (
                <option key={r.id} value={r.id}>{r.title}{r.own ? ' · ваша' : ` · ${r.author}`}</option>
              ))}
            </select>
          </label>
          <button onClick={addBinding} disabled={!pickId} className="rounded-lg border border-berry px-3 py-2 text-sm font-medium text-berry hover:bg-berry-tint disabled:opacity-40 touch-target" aria-label="Добавить рецептуру">
            <Plus className="mr-1 inline h-4 w-4" aria-hidden /> Добавить
          </button>
          <label className="text-xs text-stone-600">Вес изделия, г
            <input type="number" min="100" max="50000" aria-label="Вес готового изделия, граммы" className="mt-0.5 block w-32 rounded-lg border border-line p-2 text-sm" value={finalWeight} onChange={(e) => setFinalWeight(e.target.value)} />
          </label>
          <button onClick={() => calcPreview.mutate()} disabled={calcPreview.isPending || bindings.length === 0} className="rounded-lg border border-line bg-white px-3 py-2 text-sm text-graphite hover:bg-milk-deep disabled:opacity-40 touch-target">
            {calcPreview.isPending ? 'Считаем…' : 'Рассчитать ингредиенты'}
          </button>
        </div>
        {preview && <TechPreviewView tech={preview} />}
        {recipesQ.isError && <p className="mt-1 text-xs text-red-600">Список рецептур недоступен</p>}
      </div>

      <button onClick={() => send.mutate()} disabled={send.isPending || !offer.price || !offer.composition.trim()}
        className="btn-primary sm:col-span-2" title="После отправки предложение нельзя менять задним числом">
        {send.isPending ? 'Отправляем…' : 'Отправить предложение'}
      </button>
      <p className="text-xs text-warmgray sm:col-span-2">Предложение фиксируется как snapshot: цена, состав, срок и привязанные рецептуры не меняются задним числом (ТЗ §3.6). Правки — только новое предложение.</p>
    </div>
  );
}

// Ведение производственных параметров собственных карт (ТЗ §7): кондитер подтверждает
// выход партии готового изделия. Значение подставляет только автор — платформа ничего
// не придумывает; без подтверждённого выхода карта остаётся «базовой инструкцией»,
// и прямой заказ честно фиксирует объём партии (factor=1) с предупреждением.
function MyProductionCards() {
  const qc = useQueryClient();
  const recipesQ = useQuery({
    queryKey: ['recipes-for-offer'],
    queryFn: async () => {
      const r = await apiGet<{ recipes: (RecipeItem & { output_g: number | null })[] }>('/api/recipes');
      if (!r.ok) throw new Error(r.error.message);
      return r.data.recipes;
    },
  });
  const save = useMutation({
    mutationFn: (a: { id: string; output_g: string }) =>
      apiPost<{ message: string }>(`/api/recipes/${a.id}/ingredients`, { output_g: a.output_g.trim() === '' ? null : Number(a.output_g) }),
    onSuccess: (res) => {
      if (res.ok) { toast.success(res.data.message || 'Выход партии сохранён'); void qc.invalidateQueries({ queryKey: ['recipes-for-offer'] }); }
      else toast.error(res.error.message);
    },
  });
  const mine = (recipesQ.data ?? []).filter((r) => r.own);
  return (
    <div className="mt-4 space-y-2">
      <p className="text-sm text-graphite-soft">
        Выход партии — фактическая масса готового изделия по карте. Пока он не подтверждён, карта используется
        как базовая инструкция: ингредиенты прямого заказа фиксируются в объёме партии, масштаб кондитер уточняет вручную.
      </p>
      {recipesQ.isLoading && <p className="flex items-center gap-2 text-sm text-warmgray"><Loader2 className="h-4 w-4 animate-spin" /> Загрузка карт…</p>}
      {recipesQ.isError && <p className="text-sm text-red-600">Список карт недоступен</p>}
      {mine.length === 0 && !recipesQ.isLoading && <p className="card p-6 text-center text-sm text-warmgray">У вас пока нет производственных карт.</p>}
      {mine.map((r) => (
        <div key={r.id} className="card flex flex-wrap items-center justify-between gap-3 p-3" aria-label={`Карта ${r.title}`}>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-graphite">{r.title}</p>
            <p className="text-xs text-warmgray">
              {r.output_g != null ? `выход партии подтверждён: ${r.output_g} г` : 'выход партии не задан — базовая инструкция, требует ручного уточнения объёма'}
              {' · '}ингредиентов: {r.ingredients_count}
            </p>
          </div>
          <OutputEditor recipeId={r.id} initial={r.output_g} onSave={(v) => save.mutate({ id: r.id, output_g: v })} busy={save.isPending} />
        </div>
      ))}
    </div>
  );
}

function OutputEditor({ recipeId, initial, onSave, busy }: { recipeId: string; initial: number | null; onSave: (v: string) => void; busy: boolean }) {
  const [val, setVal] = useState(initial != null ? String(initial) : '');
  return (
    <label className="flex items-center gap-2 text-xs text-stone-600" aria-label={`Выход партии для карты ${recipeId}`}>
      выход партии, г
      <input type="number" min="50" max="20000" className="w-28 rounded-lg border border-line p-1.5 text-sm" value={val}
        onChange={(e) => setVal(e.target.value)} placeholder="напр., 1200" />
      <button onClick={() => onSave(val)} disabled={busy} className="rounded-lg border border-berry px-3 py-1.5 text-xs font-medium text-berry hover:bg-berry-tint disabled:opacity-40 touch-target">
        Сохранить
      </button>
    </label>
  );
}

export function Workshop() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<'inbox' | 'offers' | 'cards'>('inbox');
  const [openId, setOpenId] = useState<string | null>(null);

  const inbox = useQuery({ queryKey: ['builder-inbox'], queryFn: () => apiGet<{ inbox: InboxItem[] }>('/api/builder/inbox') });
  const offers = useQuery({ queryKey: ['builder-my-offers'], queryFn: () => apiGet<{ offers: MyOffer[] }>('/api/builder/offers'), enabled: tab === 'offers' });

  if (inbox.isLoading) return <p className="flex items-center gap-2 text-sm text-warmgray"><Loader2 className="h-4 w-4 animate-spin" /> Загрузка заявок…</p>;
  if (!inbox.data?.ok) return <p className="text-sm text-red-600">Не удалось загрузить заявки конструктора</p>;

  const items = inbox.data.data.inbox;

  return (
    <div>
      <div className="flex gap-2" role="tablist" aria-label="Разделы мастерской">
        {([['inbox', `Заявки (${items.length})`, Inbox], ['offers', 'Мои предложения', Send], ['cards', 'Мои производственные карты', ChefHat]] as const).map(([key, title, Icon]) => (
          <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
            className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-medium touch-target ${tab === key ? 'bg-berry text-white' : 'text-graphite-soft hover:bg-powder-soft'}`}>
            <Icon className="h-4 w-4" /> {title}
          </button>
        ))}
        <Link href="/cabinet/catalog" className="ml-auto inline-flex items-center gap-2 rounded-full border border-line px-4 py-2 text-sm text-graphite-soft hover:bg-powder-soft touch-target">
          <ChefHat className="h-4 w-4" /> Мой каталог
        </Link>
      </div>

      {tab === 'inbox' && (
        <div className="mt-4 space-y-3">
          {items.length === 0 && <p className="card p-6 text-center text-sm text-warmgray">Открытых заявок пока нет — они появятся, когда покупатели соберут проект в конструкторе.</p>}
          {items.map((p) => (
            <article key={p.id} className="card p-4" aria-label={`Заявка ${p.product_type}`}>
              <button className="w-full text-left" onClick={() => setOpenId((v) => (v === p.id ? null : p.id))} aria-expanded={openId === p.id}>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-display text-lg font-semibold text-graphite">{p.product_type}{p.occasion ? ` · ${p.occasion}` : ''}</h3>
                  {p.my_offers > 0 ? (
                    <span className="rounded-full bg-berry-tint px-3 py-1 text-xs font-medium text-berry">ваше предложение отправлено</span>
                  ) : (
                    <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-graphite-700">ждёт вашего предложения</span>
                  )}
                  <span className="text-xs text-warmgray">предложений по заявке: {p.offers_total} из 5</span>
                </div>
                <p className="mt-1 text-sm text-warmgray">
                  от {p.client_name} · {p.event_date ? `к ${fmtDate(p.event_date)} · ` : ''}{p.guests ? `${p.guests} гостей · ` : ''}
                  {p.weight_hint ? `${p.weight_hint}, ${p.tiers} ярус. · ` : ''}{p.city ? `${p.city}, ` : ''}{DELIVERY_RU[p.delivery_method]}
                </p>
                <p className="mt-1 text-sm text-graphite-soft">
                  {p.budget_min_minor ? `бюджет: ${money(p.budget_min_minor)} – ${money(p.budget_max_minor ?? p.budget_min_minor)} · ` : ''}
                  ориентир компонентов: {p.estimate_minor ? money(p.estimate_minor) : '—'}
                </p>
              </button>

              {openId === p.id && (
                <div className="mt-3 border-t border-line pt-3">
                  <p className="text-sm text-graphite-soft">
                    {[p.palette, p.inscription ? `надпись: «${p.inscription}»` : '', p.dietary ? `ограничения: ${p.dietary}` : '', p.delivery_window ? `окно: ${p.delivery_window}` : '']
                      .filter(Boolean).join(' · ') || 'Без особых пожеланий'}
                  </p>
                  {p.decorations.length > 0 && (
                    <p className="mt-1 text-sm text-graphite-soft">Декор: {p.decorations.map((d) => `${d.name ?? ''} (${d.position ?? ''}, ${d.scale ?? ''})`).join('; ')}</p>
                  )}
                  {p.my_offers === 0 && <OfferForm projectId={p.id} onDone={() => setOpenId(null)} />}
                </div>
              )}
            </article>
          ))}
        </div>
      )}

      {tab === 'offers' && (
        <div className="mt-4 space-y-3">
          {offers.isLoading && <p className="text-sm text-warmgray">Загрузка…</p>}
          {offers.data?.ok && offers.data.data.offers.length === 0 && <p className="card p-6 text-center text-sm text-warmgray">Вы ещё не отправляли предложений.</p>}
          {offers.data?.ok && offers.data.data.offers.map((o) => (
            <div key={o.id} className={`card p-4 ${o.status === 'accepted' ? 'border-berry' : ''}`} aria-label="Предложение">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-display text-lg font-semibold text-graphite">{o.product_type}{o.occasion ? ` · ${o.occasion}` : ''}</p>
                <p className="font-display text-xl font-semibold text-berry">{money(o.price_minor)}</p>
              </div>
              <p className="mt-1 text-sm text-graphite-soft">{o.composition}</p>
              {o.tech && o.tech.recipes && o.tech.recipes.length > 0 && (
                <div className="mt-2 rounded-xl bg-milk p-3 text-sm" aria-label="Технологическая карта предложения">
                  <p className="text-xs font-semibold uppercase tracking-wide text-warmgray">Технологическая карта</p>
                  <ul className="mt-1.5 space-y-0.5">
                    {o.tech.recipes.map((r) => (
                      <li key={r.recipe_id} className="text-graphite">{r.title} <span className="text-xs text-warmgray">· партия {r.output_g} г → {r.target_g} г</span></li>
                    ))}
                  </ul>
                  <p className="mt-1 text-xs text-warmgray">
                    ингредиентов: {o.tech.ingredients_count ?? 0} · этапов: {o.tech.stages_count ?? 0}
                    {o.tech.final_weight_g ? ` · вес изделия: ${o.tech.final_weight_g} г` : ''}
                    {o.tech.allergens && o.tech.allergens.length > 0 ? ` · аллергены: ${o.tech.allergens.join(', ')}` : ''}
                  </p>
                  {o.tech.warnings && o.tech.warnings.length > 0 && (
                    <div className="mt-1.5 rounded-lg bg-amber-50 p-2 text-xs text-graphite-soft" role="note">
                      {o.tech.warnings.map((w, i) => <p key={i}>{w}</p>)}
                    </div>
                  )}
                </div>
              )}
              <p className="mt-1 text-xs text-warmgray">
                покупатель: {o.client_name} · {OFFER_STATUS_RU[o.status] ?? o.status}
                {o.status === 'accepted' ? ' — заказ создан, спецификация и этапы в разделе заказов' : ''}
                {' · '}{new Date(o.created_at).toLocaleDateString('ru-RU')}
              </p>
            </div>
          ))}
        </div>
      )}

      {tab === 'cards' && <MyProductionCards />}
    </div>
  );
}
