'use client';

// Cake Builder (ТЗ §3.5): конструктор формирует структурированное пожелание, а не заменяет мастера.
// Все поля ТЗ: тип/повод/дата/гости, форма/ярусы/вес, основа/начинка/пропитка/покрытие,
// палитра и стиль, надпись, ≤5 декоративных элементов (позиция/масштаб/поворот/описание),
// пищевые ограничения, бюджетный диапазон, город/адрес/способ/окно получения, референсы, комментарий.
// Ориентировочная стоимость помечена как ОРИЕНТИР — не финальная цена (ТЗ §3.3).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { apiGet, apiPost } from '@/lib/api-client';
import { money } from '@/lib/money';
import { toast } from 'sonner';
import { Cake, ClipboardList, Palette, Ruler, Truck, Sparkles, Loader2 } from 'lucide-react';

type Comp = { id: string; kind: string; slug: string; name: string; description: string | null; price_minor: number; price_unit: string; allergens: string[] };
type Decoration = { component_id: string; position: string; scale: string; rotation: number; description: string };
type Quote = {
  mode: 'direct' | 'offer';
  estimate_minor: number;
  price_minor: number | null;
  weight_kg: number | null;
  recipe_title: string | null;
  executors: { conditer_id: string; name: string | null; recipe_title: string }[];
  reasons: string[];
  warnings: string[];
  allergens: string[];
};

const POSITIONS = ['центр верха', 'сбоку', 'по краю', 'на ярусе', 'рядом с надписью'];
const SCALES = ['мелкий', 'средний', 'крупный'];
const PALETTES = [
  'Ягодный микс (бордо + розовый)', 'Пудровая нежность (беж + пыльная роза)', 'Карамельная (янтарь + крем)',
  'Мятная свежесть (зелёный + белый)', 'Лаванда (фиолетовый + сиреневый)', 'Шоколадный (какао + золото)',
  'Небесный (голубой + белый)', 'Тропический (манго + фуксия)', 'Монохром (белый + графит)', 'Свой вариант — опишу в комментарии',
];
const PRICE_LABEL: Record<string, string> = { shape: 'форма', base: 'основа', filling: 'начинка', soaking: 'пропитка', coating: 'покрытие', style: 'стиль', decor: 'декор' };

export function CakeBuilder({ authorized }: { authorized: boolean }) {
  const qc = useQueryClient();
  const router = useRouter();
  // Словарь — обязательная зависимость заявки: три состояния (загрузка / ошибка / успех).
  // При ошибке форма не отправляется: позиции, декор и ориентир цены берутся из словаря.
  const dictionary = useQuery({
    queryKey: ['builder-components'],
    queryFn: () => apiGet<{ components: Record<string, Comp[]> }>('/api/builder/components'),
  });
  const comps = useMemo(() => (dictionary.data?.ok ? dictionary.data.data.components : {}), [dictionary.data]);
  const byKind = (k: string) => comps[k] ?? [];
  const dictionaryOk = dictionary.data?.ok === true;
  const dictionaryLoading = dictionary.isPending || (dictionary.isFetching && !dictionary.data);
  const dictionaryError = !dictionaryOk && !dictionaryLoading
    ? (dictionary.data && !dictionary.data.ok ? dictionary.data.error.message : 'Сеть недоступна')
    : null;

  const [form, setForm] = useState({
    product_type: 'Торт', occasion: '', event_date: '', guests: '', tiers: 1, weight_hint: '',
    base_id: '', filling_id: '', soaking_id: '', coating_id: '', style_id: '', shape_id: '',
    diameter: '',
    palette: PALETTES[0], inscription: '', dietary: '', budget_min: '', budget_max: '',
    city: '', address: '', delivery_method: 'courier' as 'courier' | 'pickup' | 'pickup_point', delivery_window: '',
    ref_urls: '', comment: '',
  });
  const [decorations, setDecorations] = useState<Decoration[]>([]);
  const [contacts, setContacts] = useState({ name: '', phone: '' });
  const [executorId, setExecutorId] = useState('');
  const clientKeyRef = useRef('');
  useEffect(() => {
    // ключ идемпотентности отправки формы — один на время жизни формы (не при рендере)
    if (!clientKeyRef.current) {
      clientKeyRef.current = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
    }
  }, []);
  const set = (k: keyof typeof form, v: string | number) => setForm((p) => ({ ...p, [k]: v }));

  // Контекст желания из панели (ТЗ §6.8): подставляем описание, бюджет, дату, город и референсы
  // один раз при монтировании, если поля ещё пустые; покупатель не вводит то же дважды.
  const [wishApplied, setWishApplied] = useState(false);
  useEffect(() => {
    if (wishApplied) return;
    setWishApplied(true);
    try {
      const raw = sessionStorage.getItem('conditera.wish.pref');
      if (!raw) return;
      sessionStorage.removeItem('conditera.wish.pref');
      const pref = JSON.parse(raw) as { text?: string; answer?: string; budget?: string; eventDate?: string; city?: string; refs?: string[] };
      setForm((p) => ({
        ...p,
        comment: [pref.text, pref.answer].filter(Boolean).join('\n').slice(0, 1000) || p.comment,
        budget_min: pref.budget ? String(Math.max(0, Math.round(Number(pref.budget) * 0.8))) : p.budget_min,
        budget_max: pref.budget || p.budget_max,
        event_date: pref.eventDate || p.event_date,
        city: pref.city || p.city,
        ref_urls: pref.refs?.length ? pref.refs.join('\n') : p.ref_urls,
      }));
    } catch { /* повреждённый pref — просто не применяем */ }
  }, [wishApplied]);

  // Ориентир цены: та же логика, что на сервере (fixed + per_kg × вес)
  const estimate = useMemo(() => {
    const wm = form.weight_hint.match(/(\d+[.,]?\d*)/);
    const kg = wm ? Math.min(30, Math.max(0.5, parseFloat(wm[1]!.replace(',', '.')))) : form.guests ? Math.max(0.5, Math.round(Number(form.guests) * 0.15 * 2) / 2) : 2;
    const pick = (id: string) => Object.values(comps).flat().find((c) => c.id === id);
    let sum = 0;
    for (const id of [form.shape_id, form.base_id, form.filling_id, form.soaking_id, form.coating_id, form.style_id]) {
      const c = pick(id);
      if (c) sum += c.price_unit === 'per_kg' ? Math.round(c.price_minor * kg) : c.price_minor;
    }
    for (const d of decorations) {
      const c = pick(d.component_id);
      if (c) sum += c.price_unit === 'per_kg' ? Math.round(c.price_minor * kg) : c.price_minor;
    }
    return Math.max(0, sum);
  }, [form, decorations, comps]);

  // Котировка прямого заказа (серверная): подбор карты начинки, совместимость,
  // цена по тарифам. Обновляется с задержкой после правок формы (без записи в БД).
  const quoteBody = useMemo(() => JSON.stringify({
    guests: form.guests ? Number(form.guests) : null,
    weight_hint: form.weight_hint || null,
    shape_id: form.shape_id || null,
    base_id: form.base_id || null,
    filling_id: form.filling_id || null,
    soaking_id: form.soaking_id || null,
    coating_id: form.coating_id || null,
    style_id: form.style_id || null,
    tiers: Number(form.tiers) || 1,
    diameter_cm: form.diameter.trim() === '' ? null : Number(form.diameter),
    decorations: decorations.map((d) => ({ component_id: d.component_id || null })),
  }), [form.guests, form.weight_hint, form.shape_id, form.base_id, form.filling_id, form.soaking_id, form.coating_id, form.style_id, form.tiers, form.diameter, decorations]);
  const [debouncedQuoteBody, setDebouncedQuoteBody] = useState(quoteBody);
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuoteBody(quoteBody), 700);
    return () => clearTimeout(t);
  }, [quoteBody]);
  const quote = useQuery({
    queryKey: ['builder-quote', debouncedQuoteBody],
    queryFn: () => apiPost<Quote>('/api/builder/quote', JSON.parse(debouncedQuoteBody)),
    enabled: authorized && dictionaryOk && !!form.filling_id,
    staleTime: 30_000,
  });
  const quoteData = quote.data?.ok ? quote.data.data : null;
  const directAvailable = !!quoteData && quoteData.mode === 'direct';
  useEffect(() => {
    // сброс выбранного исполнителя, если он исчез из списка доступных
    if (executorId && quoteData && !quoteData.executors.some((e) => e.conditer_id === executorId)) {
      setExecutorId('');
    }
  }, [quoteData, executorId]);
  // eslint-disable-next-line react-hooks/exhaustive-deps

  // Клиентская валидация полей перед отправкой (зеркало серверных правил)
  function validateBeforeSubmit(): string | null {
    if (!dictionaryOk) return 'Словарь конструктора недоступен — отправка заявки невозможна';
    if (decorations.some((d) => !d.component_id)) return 'Для каждого декоративного элемента выберите позицию словаря';
    if (form.delivery_method === 'courier' && (!form.city.trim() || !form.address.trim())) {
      return 'Для доставки курьером укажите город и адрес';
    }
    const dcm = form.diameter.trim() === '' ? null : Number(form.diameter);
    if (dcm != null && (!Number.isFinite(dcm) || dcm < 4 || dcm > 200)) return 'Диаметр: ожидается значение от 4 до 200 см';
    const bmin = form.budget_min.trim() === '' ? null : Number(form.budget_min);
    const bmax = form.budget_max.trim() === '' ? null : Number(form.budget_max);
    if (bmin != null && (!Number.isFinite(bmin) || bmin < 0)) return 'Бюджет «от»: некорректная сумма';
    if (bmax != null && (!Number.isFinite(bmax) || bmax < 0)) return 'Бюджет «до»: некорректная сумма';
    if (bmin != null && bmax != null && bmin > bmax) return 'Бюджет: минимум не может быть больше максимума';
    if (executorId && (!contacts.name.trim() || !contacts.phone.trim())) {
      return 'Для прямого заказа заполните контактное имя и телефон';
    }
    return null;
  }

  const submit = useMutation({
    mutationFn: () => apiPost<{ project_id: string; estimate_minor: number; mode?: 'direct' | 'offer'; order_id?: string | null; idempotent?: boolean }>('/api/builder/projects', {
      product_type: form.product_type, occasion: form.occasion || null,
      event_date: form.event_date || null, guests: form.guests ? Number(form.guests) : null,
      shape_id: form.shape_id || null, tiers: Number(form.tiers) || 1, weight_hint: form.weight_hint || null,
      base_id: form.base_id || null, filling_id: form.filling_id || null, soaking_id: form.soaking_id || null,
      coating_id: form.coating_id || null, palette: form.palette || null, style_id: form.style_id || null,
      inscription: form.inscription || null, decorations,
      dietary: form.dietary || null,
      budget_min: form.budget_min || undefined,
      budget_max: form.budget_max || undefined,
      city: form.city || null, address: form.delivery_method !== 'pickup' ? form.address : null,
      delivery_method: form.delivery_method, delivery_window: form.delivery_window || null,
      ref_urls: form.ref_urls.split(/[\n,]+/).map((s) => s.trim()).filter((s) => s.startsWith('http')).slice(0, 5),
      comment: form.comment || null,
      diameter_cm: form.diameter.trim() === '' ? null : Number(form.diameter),
      executor_id: executorId || null,
      contact_name: contacts.name.trim() || null,
      contact_phone: contacts.phone.trim() || null,
      client_key: clientKeyRef.current,
    }),
    onSuccess: (res) => {
      if (res.ok) {
        if (res.data.mode === 'direct' && res.data.order_id) {
          toast.success('Заказ создан! Состав и цена зафиксированы — детали в кабинете.');
          qc.invalidateQueries({ queryKey: ['my-projects'] });
          qc.invalidateQueries({ queryKey: ['orders'] });
          router.push('/cabinet');
        } else {
          toast.success(res.data.idempotent ? 'Эта конфигурация уже отправлена.' : 'Проект отправлен кондитерам!');
          qc.invalidateQueries({ queryKey: ['my-projects'] });
          router.push('/my-projects');
        }
      } else {
        const reasons = (res.error.details as { reasons?: string[] } | undefined)?.reasons;
        toast.error(reasons?.length ? reasons.join(' · ') : res.error.message);
      }
    },
    onError: () => toast.error('Сеть недоступна'),
  });

  function addDecor() {
    if (decorations.length >= 5) {
      toast.error('Не более пяти самостоятельных декоративных элементов (ТЗ §3.5)');
      return;
    }
    const first = byKind('decor')[0];
    const decorId = first?.id ?? '';
    const firstPos = POSITIONS[0] ?? 'центр верха';
    setDecorations((p) => [...p, { component_id: decorId, position: firstPos, scale: 'средний', rotation: 0, description: '' }]);
  }

  if (dictionaryLoading) return <p className="flex items-center gap-2 text-sm text-warmgray"><Loader2 className="h-4 w-4 animate-spin" /> Загружаем словарь конструктора…</p>;

  // Ошибка словаря — отдельное состояние: понятное сообщение + повторная загрузка.
  // Отправка заблокирована до успешной загрузки (словарь обязателен для заявки).
  if (dictionaryError) {
    return (
      <div className="card mx-auto max-w-md p-6 text-center" role="alert">
        <p className="font-display text-lg font-semibold text-graphite">Словарь конструктора недоступен</p>
        <p className="mt-2 text-sm text-red-600">{dictionaryError}</p>
        <p className="mt-2 text-xs text-warmgray">
          Без словаря нельзя отправить заявку: позиции формы, вкусов, декора и расчёт ориентировочной стоимости загружаются из него. Попробуйте ещё раз.
        </p>
        <button type="button" onClick={() => dictionary.refetch()} disabled={dictionary.isFetching} className="btn-primary mt-4 inline-flex items-center gap-2">
          {dictionary.isFetching && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} Повторить загрузку
        </button>
      </div>
    );
  }

  const field = 'label block text-sm font-medium text-graphite mb-1';

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_300px] grid-cols-1">
      <div className="space-y-4">
        {/* 1. Изделие и повод */}
        <section className="card p-5" aria-labelledby="cb-1">
          <h2 id="cb-1" className="flex items-center gap-2 font-display text-lg font-semibold text-graphite"><ClipboardList className="h-5 w-5 text-berry" /> 1. Изделие и повод</h2>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 grid-cols-1">
            <div><label className={field} htmlFor="cb-type">Тип изделия</label>
              <select id="cb-type" className="input-base" value={form.product_type} onChange={(e) => set('product_type', e.target.value)}>
                {['Торт', 'Капкейки', 'Десерты', 'Пирог', 'Набор'].map((t) => <option key={t}>{t}</option>)}
              </select></div>
            <div><label className={field} htmlFor="cb-occ">Повод</label>
              <input id="cb-occ" className="input-base" placeholder="День рождения, свадьба…" value={form.occasion} onChange={(e) => set('occasion', e.target.value)} /></div>
            <div><label className={field} htmlFor="cb-date">Дата события</label>
              <input id="cb-date" type="date" className="input-base" value={form.event_date} onChange={(e) => set('event_date', e.target.value)} /></div>
            <div><label className={field} htmlFor="cb-guests">Количество гостей / порций</label>
              <input id="cb-guests" type="number" min="1" max="500" className="input-base" placeholder="напр., 15" value={form.guests} onChange={(e) => set('guests', e.target.value)} /></div>
          </div>
        </section>

        {/* 2. Форма и размер */}
        <section className="card p-5" aria-labelledby="cb-2">
          <h2 id="cb-2" className="flex items-center gap-2 font-display text-lg font-semibold text-graphite"><Ruler className="h-5 w-5 text-berry" /> 2. Форма, ярусы и вес</h2>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 grid-cols-1">
            <div className="sm:col-span-2"><span className={field}>Форма</span>
              <div className="flex flex-wrap gap-2">
                {byKind('shape').map((c) => (
                  <button key={c.id} type="button" onClick={() => set('shape_id', c.id)}
                    className={`rounded-full px-4 py-2 text-sm touch-target border ${form.shape_id === c.id ? 'bg-berry text-white border-berry' : 'border-line text-graphite-soft hover:bg-powder-soft'}`}>
                    {c.name}
                  </button>
                ))}
              </div></div>
            <div><label className={field} htmlFor="cb-tiers">Число ярусов</label>
              <select id="cb-tiers" className="input-base" value={form.tiers} onChange={(e) => set('tiers', Number(e.target.value))}>
                {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
              </select></div>
            <div><label className={field} htmlFor="cb-weight">Весовой ориентир</label>
              <input id="cb-weight" className="input-base" placeholder="напр., 3 кг" value={form.weight_hint} onChange={(e) => set('weight_hint', e.target.value)} /></div>
            <div><label className={field} htmlFor="cb-diameter">Диаметр, см <span className="text-warmgray font-normal">(по желанию)</span></label>
              <input id="cb-diameter" type="number" min="4" max="200" className="input-base" placeholder="напр., 18" value={form.diameter} onChange={(e) => set('diameter', e.target.value)} /></div>
          </div>
        </section>

        {/* 3. Вкусы и покрытие */}
        <section className="card p-5" aria-labelledby="cb-3">
          <h2 id="cb-3" className="flex items-center gap-2 font-display text-lg font-semibold text-graphite"><Cake className="h-5 w-5 text-berry" /> 3. Вкусовые сочетания</h2>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 grid-cols-1">
            {([
              ['base', 'Основа', 'cb-base'], ['filling', 'Начинка', 'cb-filling'],
              ['soaking', 'Пропитка', 'cb-soak'], ['coating', 'Покрытие', 'cb-coat'],
            ] as const).map(([kind, title, id]) => (
              <div key={kind}><label className={field} htmlFor={id}>{title}</label>
                <select id={id} className="input-base" value={form[`${kind}_id` as keyof typeof form] as string} onChange={(e) => set(`${kind}_id` as keyof typeof form, e.target.value)}>
                  <option value="">— не выбрано —</option>
                  {byKind(kind).map((c) => <option key={c.id} value={c.id}>{c.name}{c.allergens.length ? ` · содержит: ${c.allergens.join(', ')}` : ''}</option>)}
                </select></div>
            ))}
            <div className="sm:col-span-2"><span className={field}>Стиль</span>
              <div className="flex flex-wrap gap-2">
                {byKind('style').map((c) => (
                  <button key={c.id} type="button" onClick={() => set('style_id', c.id)}
                    className={`rounded-full px-4 py-2 text-sm touch-target border ${form.style_id === c.id ? 'bg-berry text-white border-berry' : 'border-line text-graphite-soft hover:bg-powder-soft'}`}
                    title={c.description ?? ''}>{c.name}</button>
                ))}
              </div></div>
          </div>
        </section>

        {/* 4. Палитра и декор */}
        <section className="card p-5" aria-labelledby="cb-4">
          <h2 id="cb-4" className="flex items-center gap-2 font-display text-lg font-semibold text-graphite"><Palette className="h-5 w-5 text-berry" /> 4. Палитра и декоративные элементы</h2>
          <div className="mt-3"><label className={field} htmlFor="cb-pal">Цветовая палитра</label>
            <select id="cb-pal" className="input-base" value={form.palette} onChange={(e) => set('palette', e.target.value)}>
              {PALETTES.map((p) => <option key={p}>{p}</option>)}
            </select></div>
          <div className="mt-4">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-graphite">Декоративные элементы <span className="text-warmgray">(не более 5, каждый с позицией, масштабом и поворотом)</span></p>
              <button type="button" onClick={addDecor} disabled={decorations.length >= 5} className="btn-secondary !min-h-9 !px-4 !py-1.5">+ добавить</button>
            </div>
            <div className="mt-2 space-y-3">
              {decorations.length === 0 && <p className="text-sm text-warmgray">Элементы не выбраны — мастер предложит декор в своём проекте.</p>}
              {decorations.map((d, i) => {
                const item = byKind('decor').find((c) => c.id === d.component_id);
                return (
                  <div key={i} className="rounded-xl border border-line bg-powder-soft/40 p-3 grid gap-2 sm:grid-cols-2 grid-cols-1">
                    <div className="sm:col-span-2 flex items-center gap-2 justify-between">
                      <select aria-label={`Элемент ${i + 1}: состав`} className="input-base !w-auto flex-1" value={d.component_id}
                        onChange={(e) => setDecorations((p) => p.map((x, j) => (j === i ? { ...x, component_id: e.target.value } : x)))}>
                        {byKind('decor').map((c) => <option key={c.id} value={c.id}>{c.name} · +{money(c.price_minor)}</option>)}
                      </select>
                      <button type="button" aria-label={`Удалить элемент ${i + 1}`} className="text-warmgray hover:text-berry p-2"
                        onClick={() => setDecorations((p) => p.filter((_, j) => j !== i))}>✕</button>
                    </div>
                    <select aria-label={`Элемент ${i + 1}: позиция`} className="input-base" value={d.position}
                      onChange={(e) => setDecorations((p) => p.map((x, j) => (j === i ? { ...x, position: e.target.value } : x)))}>
                      {POSITIONS.map((p) => <option key={p}>{p}</option>)}
                    </select>
                    <select aria-label={`Элемент ${i + 1}: масштаб`} className="input-base" value={d.scale}
                      onChange={(e) => setDecorations((p) => p.map((x, j) => (j === i ? { ...x, scale: e.target.value } : x)))}>
                      {SCALES.map((s) => <option key={s}>{s}</option>)}
                    </select>
                    <label className="text-xs text-graphite-soft sm:col-span-2">Поворот: {d.rotation}°
                      <input type="range" min="0" max="360" step="15" value={d.rotation} aria-label={`Элемент ${i + 1}: поворот`} className="w-full accent-berry"
                        onChange={(e) => setDecorations((p) => p.map((x, j) => (j === i ? { ...x, rotation: Number(e.target.value) } : x)))} />
                    </label>
                    <input aria-label={`Элемент ${i + 1}: описание`} className="input-base sm:col-span-2" placeholder="Описание: как именно использовать"
                      value={d.description} onChange={(e) => setDecorations((p) => p.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} />
                    {item?.description && <p className="text-xs text-warmgray sm:col-span-2">{item.description}</p>}
                  </div>
                );
              })}
            </div>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 grid-cols-1">
            <div><label className={field} htmlFor="cb-insc">Надпись (точный текст)</label>
              <input id="cb-insc" className="input-base" maxLength={200} placeholder="«С Днём Рождения, Анна!»" value={form.inscription} onChange={(e) => set('inscription', e.target.value)} /></div>
            <div><label className={field} htmlFor="cb-diet">Пищевые ограничения и аллергены</label>
              <input id="cb-diet" className="input-base" placeholder="без орехов, без глютена…" value={form.dietary} onChange={(e) => set('dietary', e.target.value)} /></div>
          </div>
        </section>

        {/* 5. Получение и бюджет */}
        <section className="card p-5" aria-labelledby="cb-5">
          <h2 id="cb-5" className="flex items-center gap-2 font-display text-lg font-semibold text-graphite"><Truck className="h-5 w-5 text-berry" /> 5. Получение и бюджет</h2>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 grid-cols-1">
            <div><span className={field}>Способ получения</span>
              <div className="flex gap-2">
                {([['courier', 'Доставка'], ['pickup', 'Самовывоз'], ['pickup_point', 'Пункт выдачи']] as const).map(([v, t]) => (
                  <button key={v} type="button" onClick={() => set('delivery_method', v)}
                    className={`flex-1 rounded-xl border px-3 py-2 text-sm touch-target ${form.delivery_method === v ? 'bg-berry text-white border-berry' : 'border-line text-graphite-soft hover:bg-powder-soft'}`}>{t}</button>
                ))}
              </div></div>
            <div><label className={field} htmlFor="cb-window">Временное окно получения</label>
              <input id="cb-window" className="input-base" placeholder="с 10:00 до 14:00" value={form.delivery_window} onChange={(e) => set('delivery_window', e.target.value)} /></div>
            {form.delivery_method !== 'pickup' && (
              <>
                <div><label className={field} htmlFor="cb-city">Город</label>
                  <input id="cb-city" className="input-base" value={form.city} onChange={(e) => set('city', e.target.value)} /></div>
                <div><label className={field} htmlFor="cb-addr">Адрес</label>
                  <input id="cb-addr" className="input-base" placeholder="улица, дом, квартира" value={form.address} onChange={(e) => set('address', e.target.value)} /></div>
              </>
            )}
            <div><label className={field} htmlFor="cb-bmin">Бюджет, от (₽)</label>
              <input id="cb-bmin" type="number" min="0" className="input-base" value={form.budget_min} onChange={(e) => set('budget_min', e.target.value)} /></div>
            <div><label className={field} htmlFor="cb-bmax">Бюджет, до (₽)</label>
              <input id="cb-bmax" type="number" min="0" className="input-base" value={form.budget_max} onChange={(e) => set('budget_max', e.target.value)} /></div>
          </div>
        </section>

        {/* 6. Референсы и пожелания */}
        <section className="card p-5" aria-labelledby="cb-6">
          <h2 id="cb-6" className="flex items-center gap-2 font-display text-lg font-semibold text-graphite"><Sparkles className="h-5 w-5 text-berry" /> 6. Референсы и пожелания</h2>
          <div className="mt-3 grid gap-3 grid-cols-1">
            <div><label className={field} htmlFor="cb-refs">Референс-фотографии (ссылки, до 5)</label>
              <textarea id="cb-refs" className="input-base" rows={2} placeholder="по одной ссылке в строке" value={form.ref_urls} onChange={(e) => set('ref_urls', e.target.value)} /></div>
            <div><label className={field} htmlFor="cb-comment">Комментарий мастеру</label>
              <textarea id="cb-comment" className="input-base" rows={3} placeholder="Расскажите, что для вас важно в этом торте" value={form.comment} onChange={(e) => set('comment', e.target.value)} /></div>
          </div>
        </section>
      </div>

      {/* Сводка и отправка */}
      <aside className="lg:sticky lg:top-24 h-fit card p-5" aria-label="Сводка проекта">
        <h3 className="font-display text-lg font-semibold text-graphite">Ваш проект</h3>
        <dl className="mt-3 space-y-1.5 text-sm text-graphite-soft">
          <div className="flex justify-between gap-2"><dt>Изделие</dt><dd className="text-graphite text-right">{form.product_type}{form.occasion ? `, ${form.occasion}` : ''}</dd></div>
          {form.event_date && <div className="flex justify-between gap-2"><dt>Дата</dt><dd className="text-graphite">{form.event_date}</dd></div>}
          {form.guests && <div className="flex justify-between gap-2"><dt>Гостей</dt><dd className="text-graphite">{form.guests}</dd></div>}
          <div className="flex justify-between gap-2"><dt>Ярусов</dt><dd className="text-graphite">{form.tiers}</dd></div>
          {form.diameter && <div className="flex justify-between gap-2"><dt>Диаметр</dt><dd className="text-graphite">{form.diameter} см</dd></div>}
          {form.weight_hint && <div className="flex justify-between gap-2"><dt>Вес</dt><dd className="text-graphite">{form.weight_hint}</dd></div>}
          {form.inscription && <div className="flex justify-between gap-2"><dt>Надпись</dt><dd className="text-graphite text-right">{form.inscription}</dd></div>}
          <div className="flex justify-between gap-2"><dt>Элементов декора</dt><dd className="text-graphite">{decorations.length} / 5</dd></div>
        </dl>
        <div className="mt-4 rounded-xl bg-berry-tint p-3">
          <p className="text-xs text-graphite-soft">Ориентировочная стоимость компонентов:</p>
          <p className="font-display text-2xl font-semibold text-berry">{money(estimate)}</p>
          <p className="mt-1 text-[11px] text-warmgray">Это ориентир, а не финальная цена. Точную стоимость покажет сервер: по тарифам конструктора — при прямом заказе, или предложением кондитера.</p>
        </div>

        {/* Котировка прямого заказа: подберётся производственная карта и посчитается цена */}
        {authorized && form.filling_id && (
          <div className="mt-3 rounded-xl border border-line bg-milk p-3" aria-live="polite">
            {quote.isFetching && !quoteData && (
              <p className="flex items-center gap-2 text-sm text-warmgray"><Loader2 className="h-4 w-4 animate-spin" /> Проверяем возможность прямого заказа…</p>
            )}
            {quote.data && !quote.data.ok && (
              <p className="text-xs text-warmgray">Котировка недоступна — заявку можно отправить кондитерам, они предложат цену и состав.</p>
            )}
            {quoteData && (
              directAvailable ? (
                <div>
                  <p className="text-sm font-semibold text-graphite">Прямой заказ доступен</p>
                  {quoteData.recipe_title && <p className="mt-0.5 text-xs text-graphite-soft">Производственная карта: «{quoteData.recipe_title}»</p>}
                  {quoteData.price_minor != null && (
                    <p className="mt-1 font-display text-xl font-semibold text-berry">{money(quoteData.price_minor)}
                      <span className="ml-1 text-xs font-normal text-warmgray">— стоимость по тарифам конструктора{quoteData.weight_kg ? `, вес ${quoteData.weight_kg.toLocaleString('ru-RU')} кг` : ''}</span></p>
                  )}
                  {quoteData.allergens.length > 0 && (
                    <p className="mt-1 text-xs"><span className="text-warmgray">Аллергены: </span>{quoteData.allergens.map((a) => (
                      <span key={a} className="mr-1 inline-block rounded-full bg-red-50 px-2 py-0.5 text-red-800">{a}</span>
                    ))}</p>
                  )}
                  {quoteData.warnings.length > 0 && (
                    <div className="mt-1.5 rounded-lg bg-amber-50 p-2 text-xs text-graphite-soft" role="note">
                      {quoteData.warnings.map((w, i) => <p key={i}>{w}</p>)}
                    </div>
                  )}
                  <div className="mt-2">
                    <p className="text-xs font-medium text-graphite">Исполнитель</p>
                    <div className="mt-1 space-y-1">
                      {quoteData.executors.map((e) => (
                        <label key={e.conditer_id} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm ${executorId === e.conditer_id ? 'border-berry bg-berry-tint/50' : 'border-line'}`}>
                          <input type="radio" name="executor" className="accent-berry" checked={executorId === e.conditer_id} onChange={() => setExecutorId(e.conditer_id)} />
                          <span className="text-graphite">{e.name ?? 'Кондитер'}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                  {executorId && (
                    <div className="mt-2 space-y-1.5">
                      <input aria-label="Контактное имя для заказа" placeholder="Ваше имя для заказа" className="input-base" value={contacts.name} onChange={(e) => setContacts((c) => ({ ...c, name: e.target.value }))} />
                      <input aria-label="Контактный телефон" placeholder="Телефон для связи" className="input-base" value={contacts.phone} onChange={(e) => setContacts((c) => ({ ...c, phone: e.target.value }))} />
                    </div>
                  )}
                </div>
              ) : (
                <div>
                  <p className="text-sm font-semibold text-graphite">Оформление через согласование</p>
                  {quoteData.recipe_title && <p className="mt-0.5 text-xs text-graphite-soft">Ближайшая производственная карта: «{quoteData.recipe_title}»</p>}
                  {quoteData.reasons.length > 0 && (
                    <ul className="mt-1.5 space-y-1 text-xs text-graphite-soft" role="note">
                      {quoteData.reasons.map((r, i) => <li key={i}>• {r}</li>)}
                    </ul>
                  )}
                  <p className="mt-1.5 text-xs text-warmgray">Отправьте заявку — исполнители пришлют предложение с точной ценой и составом, вы подтвердите или отклоните.</p>
                </div>
              )
            )}
          </div>
        )}
        {!authorized ? (
          <div className="mt-4 space-y-2">
            <p className="text-sm text-graphite-soft">Чтобы отправить проект, войдите или зарегистрируйтесь — переписка и предложения сохранятся в кабинете.</p>
            <Link href="/login?next=/constructor" className="btn-primary w-full">Войти и отправить проект</Link>
          </div>
        ) : (
          <>
            <button
              onClick={() => { const err = validateBeforeSubmit(); if (err) { toast.error(err); return; } submit.mutate(); }}
              disabled={submit.isPending || !form.product_type || !dictionaryOk}
              className="btn-primary mt-4 w-full"
            >
              {submit.isPending ? 'Отправляем…' : executorId ? 'Оформить заказ' : 'Отправить кондитерам'}
            </button>
            {!dictionaryOk && <p className="mt-2 text-xs text-red-600">Отправка недоступна: словарь конструктора не загружен.</p>}
          </>
        )}
        <p className="mt-3 text-xs text-warmgray">{executorId
          ? 'Прямой заказ: состав и цена фиксируются сервером при оформлении; любое изменение состава или цены — только через согласование с вами.'
          : 'Отправив проект, вы получите до 5 независимых предложений. Предложения нельзя менять задним числом — история переговоров сохраняется.'}</p>
      </aside>
    </div>
  );
}
