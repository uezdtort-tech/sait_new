'use client';

// Каталог кондитера (§3–§4): товары и услуги. Создание и редактирование карточки,
// фото (до 10, главное — первое), доп. опции услуги, принцип расчёта цены, условия,
// доступность. Модерация: create → pending; activate требует одобрения.
// Фото: до 10 загрузок, главное — первое; аллергены и сахарозаменители — опционально.
import { useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { apiPatch, apiPost, apiUpload } from '@/lib/api-client';

type ServiceOption = { name: string; price_minor: number; note?: string };
type Product = {
  id: string; title: string; slug: string; price_minor: number; is_active: boolean; moderation_state: string;
  min_lead_hours: number; weight_g: number | null; description: string;
  kind: 'good' | 'service'; category_id: string;
  price_note: string | null; service_options: ServiceOption[]; service_terms: string | null; availability_note: string | null;
  photos: { url: string; alt?: string }[];
  allergens: string[]; sugar_substitutes: string[];
};
type Category = { id: string; title: string };
type PhotoItem = { url: string; name: string };

const MOD_LABEL: Record<string, string> = { draft: 'Черновик', pending: 'На модерации', approved: 'Одобрено', hidden: 'Скрыто', rejected: 'Отклонено' };

// Частые аллергены кондитерских изделий — кондитер отмечает, если готов указать.
const ALLERGENS = ['Глютен (мука)', 'Яйца', 'Молоко (лактоза)', 'Орехи', 'Арахис', 'Соя', 'Мёд', 'Клубника и ягоды', 'Цитрусовые', 'Шоколад (какао)', 'Кофеин'];
// Сахарозаменители, которые кондитер может использовать в изделии.
const SUGAR_SUBS = ['Стевия', 'Эритрит', 'Ксилит', 'Инулин', 'Сироп топинамбура', 'Финиковый сироп', 'Сорбит'];

const MAX_PHOTOS = 10;
const MAX_FILE = 4 * 1024 * 1024;
const money = (minor: number) => new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 0 }).format(minor / 100);

type FormState = {
  title: string; category_id: string; kind: 'good' | 'service'; priceRub: string;
  weight_g: string; min_lead_hours: string; description: string;
  price_note: string; service_terms: string; availability_note: string;
};

const EMPTY_FORM: FormState = { title: '', category_id: '', kind: 'good', priceRub: '', weight_g: '', min_lead_hours: '48', description: '', price_note: '', service_terms: '', availability_note: '' };

export function ConditerCatalog({ products, categories }: { products: Product[]; categories: Category[] }) {
  const qc = useQueryClient();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>({ ...EMPTY_FORM, category_id: categories[0]?.id ?? '' });
  const [options, setOptions] = useState<ServiceOption[]>([]); // доп. опции услуги

  // Фото карточки: порядок в списке = порядок загрузки, первое — главное.
  const [photos, setPhotos] = useState<PhotoItem[]>([]);
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const [allergens, setAllergens] = useState<string[]>([]);
  const [allergensOther, setAllergensOther] = useState('');
  const [sugarSubs, setSugarSubs] = useState<string[]>([]);
  const [sugarSubsOther, setSugarSubsOther] = useState('');

  async function onPickFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = ''; // повторный выбор того же файла должен работать
    const room = MAX_PHOTOS - photos.length;
    if (room <= 0) return toast.error(`Не больше ${MAX_PHOTOS} фото на карточку`);
    const picked = files.slice(0, room);
    if (files.length > room) toast.error(`Добавлены первые ${room}: максимум ${MAX_PHOTOS} фото`);

    setUploading(true);
    const added: PhotoItem[] = [];
    for (const f of picked) {
      if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(f.type)) {
        toast.error(`«${f.name}»: поддерживаются PNG, JPEG, WebP, GIF`);
        continue;
      }
      if (f.size > MAX_FILE) {
        toast.error(`«${f.name}»: файл больше 4 МБ`);
        continue;
      }
      const fd = new FormData();
      fd.append('file', f);
      const res = await apiUpload<{ url: string }>('/api/upload', fd);
      if (res.ok) added.push({ url: res.data.url, name: f.name });
      else toast.error(`«${f.name}»: ${res.error.message}`);
    }
    setUploading(false);
    if (added.length > 0) setPhotos((prev) => [...prev, ...added]);
  }

  function makeMain(index: number) {
    setPhotos((prev) => {
      const copy = [...prev];
      const item = copy.splice(index, 1)[0];
      return item ? [item, ...copy] : copy;
    });
  }

  function removePhoto(index: number) {
    setPhotos((prev) => prev.filter((_, i) => i !== index));
  }

  function toggle(list: string[], setList: (v: string[]) => void, value: string) {
    setList(list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);
  }

  function mergeWithOther(checked: string[], other: string): string[] {
    const extra = other.split(',').map((s) => s.trim()).filter(Boolean);
    return [...checked, ...extra];
  }

  function resetForm() {
    setForm({ ...EMPTY_FORM, category_id: categories[0]?.id ?? '' });
    setOptions([]);
    setPhotos([]);
    setAllergens([]);
    setAllergensOther('');
    setSugarSubs([]);
    setSugarSubsOther('');
  }

  function openEdit(p: Product) {
    setEditingId(p.id);
    setShowForm(true);
    setForm({
      title: p.title, category_id: p.category_id || categories[0]?.id || '', kind: p.kind, priceRub: String(p.price_minor / 100),
      weight_g: p.weight_g ? String(p.weight_g) : '', min_lead_hours: String(p.min_lead_hours), description: p.description,
      price_note: p.price_note ?? '', service_terms: p.service_terms ?? '', availability_note: p.availability_note ?? '',
    });
    setOptions((p.service_options ?? []).map((o) => ({ name: o.name, price_minor: o.price_minor, note: o.note ?? '' })));
    setPhotos((p.photos ?? []).map((ph, i) => ({ url: ph.url, name: ph.alt || `Фото ${i + 1}` })));
    const knownAllergens = (p.allergens ?? []).filter((a) => ALLERGENS.includes(a));
    const otherAllergens = (p.allergens ?? []).filter((a) => !ALLERGENS.includes(a)).join(', ');
    setAllergens(knownAllergens);
    setAllergensOther(otherAllergens);
    const knownSubs = (p.sugar_substitutes ?? []).filter((s) => SUGAR_SUBS.includes(s));
    const otherSubs = (p.sugar_substitutes ?? []).filter((s) => !SUGAR_SUBS.includes(s)).join(', ');
    setSugarSubs(knownSubs);
    setSugarSubsOther(otherSubs);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function addOption() {
    if (options.length >= 10) return toast.error('Не больше 10 дополнительных опций');
    setOptions((prev) => [...prev, { name: '', price_minor: 0, note: '' }]);
  }

  function updateOption(i: number, patch: Partial<ServiceOption>) {
    setOptions((prev) => prev.map((o, idx) => (idx === i ? { ...o, ...patch } : o)));
  }

  function removeOption(i: number) {
    setOptions((prev) => prev.filter((_, idx) => idx !== i));
  }

  function validate(): string | null {
    if (!form.title.trim()) return 'Укажите название';
    if (form.priceRub === '' || !Number.isFinite(Number(form.priceRub)) || Number(form.priceRub) < 0) return 'Укажите базовую стоимость';
    if (form.kind === 'service' && !form.price_note.trim()) return 'Для услуги опишите принцип расчёта цены («от X ₽ за …»)';
    for (const o of options) {
      if (!o.name.trim() || !(o.price_minor > 0)) return 'Каждая опция услуги: название и цена больше нуля';
    }
    return null;
  }

  function payloadPhotos(): unknown {
    return photos.map((p) => ({ url: p.url, alt: p.name }));
  }

  async function submitForm(e: React.FormEvent) {
    e.preventDefault();
    if (uploading) return toast.error('Дождитесь завершения загрузки фото');
    const err = validate();
    if (err) return toast.error(err);
    setBusy(true);
    const common = {
      title: form.title,
      category_id: form.category_id,
      price_minor: Math.round(Number(form.priceRub) * 100),
      weight_g: form.kind === 'good' && form.weight_g ? Number(form.weight_g) : null,
      min_lead_hours: Number(form.min_lead_hours),
      description: form.description,
      photos: payloadPhotos(),
      allergens: mergeWithOther(allergens, allergensOther),
      sugar_substitutes: mergeWithOther(sugarSubs, sugarSubsOther),
      kind: form.kind,
      price_note: form.price_note,
      service_terms: form.service_terms,
      availability_note: form.availability_note,
      service_options: options.map((o) => ({ name: o.name.trim(), price_minor: Math.round(Number(o.price_minor)), note: o.note?.trim() ?? '' })),
    };
    const res = editingId
      ? await apiPatch<{ message: string }>('/api/catalog/products', { product_id: editingId, action: 'update', ...common })
      : await apiPost<{ message: string }>('/api/catalog/products', common);
    setBusy(false);
    if (res.ok) {
      toast.success(res.data.message);
      setShowForm(false);
      setEditingId(null);
      resetForm();
      qc.invalidateQueries();
      router.refresh();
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
      router.refresh();
    } else {
      toast.error(res.error.message);
    }
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-graphite">Мой каталог услуг и изделий</h1>
          <p className="mt-1 text-sm text-graphite-soft">
            Публикуйте услуги и изделия: покупатель заказывает напрямую у вас, деньги получает вы.
            Согласуйте условия, подтвердите оплату и выполните заказ — платформа не удерживает средства.
          </p>
        </div>
        <button onClick={() => { if (showForm) { setShowForm(false); setEditingId(null); } else setShowForm(true); }} className="rounded-lg bg-berry px-4 py-2 font-medium text-white hover:bg-berry-deep touch-target">
          {showForm ? (editingId ? 'Отменить редактирование' : 'Отмена') : '+ Новая карточка'}
        </button>
      </div>

      {showForm && (
        <form onSubmit={submitForm} className="mt-4 grid gap-3 rounded-2xl border border-line bg-card p-5 sm:grid-cols-2 grid-cols-1">
          {editingId && <p className="sm:col-span-2 rounded-lg bg-powder-soft p-2 text-sm text-graphite-700">Редактирование карточки. Изменения применяются сразу (история в аудите платформы).</p>}
          <div className="sm:col-span-2">
            <label className="text-sm text-graphite-700" htmlFor="cc-title">Название</label>
            <input id="cc-title" required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm" />
          </div>
          <div>
            <label className="text-sm text-graphite-700" htmlFor="cc-kind">Тип карточки</label>
            <select id="cc-kind" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as 'good' | 'service' })} className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm">
              <option value="good">Изделие (товар, заказ через корзину)</option>
              <option value="service">Услуга (заявка и согласование условий)</option>
            </select>
          </div>
          <div>
            <label className="text-sm text-graphite-700" htmlFor="cc-cat">Категория</label>
            <select id="cc-cat" required value={form.category_id} onChange={(e) => setForm({ ...form, category_id: e.target.value })} className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm">
              {categories.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
            </select>
          </div>
          <div>
            <label className="text-sm text-graphite-700" htmlFor="cc-price">{form.kind === 'service' ? 'Базовая цена, ₽ (за услугу целиком / от)' : 'Цена, ₽'}</label>
            <input id="cc-price" required type="number" min="0" step="50" value={form.priceRub} onChange={(e) => setForm({ ...form, priceRub: e.target.value })} className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm" />
          </div>
          {form.kind === 'service' && (
            <div className="sm:col-span-2">
              <label className="text-sm text-graphite-700" htmlFor="cc-pnote">Принцип расчёта цены (обязательно для услуги)</label>
              <p className="text-xs text-warmgray">Как формируется итоговая стоимость: «от 5 000 ₽ за 3 часа, далее 1 200 ₽/час», «1 800 ₽ за участника» и т.п. Покупатель увидит это в карточке.</p>
              <input id="cc-pnote" required value={form.price_note} onChange={(e) => setForm({ ...form, price_note: e.target.value })} className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm" placeholder="Например: от 5 000 ₽ за 3 часа, далее 1 200 ₽/час" />
            </div>
          )}
          {form.kind === 'good' && (
            <div>
              <label className="text-sm text-graphite-700" htmlFor="cc-weight">Вес, г (необязательно)</label>
              <input id="cc-weight" type="number" min="0" value={form.weight_g} onChange={(e) => setForm({ ...form, weight_g: e.target.value })} className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm" />
            </div>
          )}
          <div>
            <label className="text-sm text-graphite-700" htmlFor="cc-lead">Минимальный срок выполнения, ч</label>
            <input id="cc-lead" required type="number" min="1" value={form.min_lead_hours} onChange={(e) => setForm({ ...form, min_lead_hours: e.target.value })} className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm" />
          </div>
          <div className="sm:col-span-2">
            <label className="text-sm text-graphite-700" htmlFor="cc-desc">Описание{form.kind === 'service' ? ' услуги' : ''}</label>
            <textarea id="cc-desc" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={3} className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm" />
          </div>

          {form.kind === 'service' && (
            <>
              {/* Доп. опции услуги */}
              <fieldset className="sm:col-span-2">
                <legend className="text-sm font-medium text-graphite">Дополнительные опции (покупатель выберет при заявке)</legend>
                {options.length === 0 && <p className="mt-1 text-xs text-warmgray">Опций нет — можно оставить только базовую цену.</p>}
                <div className="mt-2 space-y-2">
                  {options.map((o, i) => (
                    <div key={i} className="grid gap-2 rounded-lg border border-line bg-white p-2 sm:grid-cols-[1.2fr_0.7fr_1.2fr_auto] grid-cols-1">
                      <input value={o.name} onChange={(e) => updateOption(i, { name: e.target.value })} placeholder="Название опции" className="rounded border border-line bg-milk p-2 text-sm" aria-label={`Опция ${i + 1}: название`} />
                      <input type="number" min="1" step="1" value={o.price_minor ? String(o.price_minor / 100) : ''} onChange={(e) => updateOption(i, { price_minor: Math.round(Number(e.target.value) * 100) })} placeholder="Цена, ₽" className="rounded border border-line bg-milk p-2 text-sm" aria-label={`Опция ${i + 1}: цена`} />
                      <input value={o.note ?? ''} onChange={(e) => updateOption(i, { note: e.target.value })} placeholder="Пояснение (необязательно)" className="rounded border border-line bg-milk p-2 text-sm" aria-label={`Опция ${i + 1}: пояснение`} />
                      <button type="button" onClick={() => removeOption(i)} className="rounded px-2 py-1 text-xs text-stone-500 hover:bg-stone-100">Убрать</button>
                    </div>
                  ))}
                </div>
                <button type="button" onClick={addOption} className="mt-2 rounded-lg border border-berry px-3 py-1.5 text-xs font-medium text-berry hover:bg-berry-tint">+ Добавить опцию</button>
              </fieldset>

              <div className="sm:col-span-2">
                <label className="text-sm text-graphite-700" htmlFor="cc-terms">Условия оказания услуги</label>
                <p className="text-xs text-warmgray">География выезда/доставки, требования к площадке, ограничения, сроки записи.</p>
                <textarea id="cc-terms" value={form.service_terms} onChange={(e) => setForm({ ...form, service_terms: e.target.value })} rows={3} className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm" />
              </div>
            </>
          )}

          <div className="sm:col-span-2">
            <label className="text-sm text-graphite-700" htmlFor="cc-avail">Доступность / особые условия (необязательно)</label>
            <input id="cc-avail" value={form.availability_note} onChange={(e) => setForm({ ...form, availability_note: e.target.value })} className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm" placeholder="Например: принимаю заказы до 20-го числа каждого месяца" />
          </div>

          {/* Фото изделия: до 10, главное — первое загруженное */}
          <div className="sm:col-span-2">
            <label className="text-sm font-medium text-graphite">Фотографии и примеры работ</label>
            <p className="text-xs text-warmgray">До {MAX_PHOTOS} изображений (PNG/JPEG/WebP/GIF, до 4 МБ). Первое загруженное становится главным — оно показывается в каталоге и сверху карточки. Остальные выводятся под главным в уменьшенном виде, и покупатель может переключить их кликом.</p>
            <input
              ref={fileInput}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              multiple
              onChange={onPickFiles}
              disabled={uploading || photos.length >= MAX_PHOTOS}
              className="mt-2 w-full rounded-lg border border-dashed border-line bg-white p-2 text-sm file:mr-3 file:rounded-md file:border-0 file:bg-berry file:px-3 file:py-1.5 file:text-white"
            />
            {uploading && <p className="mt-1 text-xs text-berry">Загружаем фото…</p>}
            {photos.length > 0 && (
              <ul className="mt-3 flex flex-wrap gap-3">
                {photos.map((p, i) => (
                  <li key={p.url} className={`relative w-28 rounded-xl border bg-white p-1.5 ${i === 0 ? 'border-berry' : 'border-line'}`}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={p.url} alt={`Фото ${i + 1}: ${p.name}`} className="h-20 w-full rounded-lg object-cover" />
                    <p className="mt-1 truncate text-[11px] text-warmgray">{i === 0 ? 'Главное' : `Фото ${i + 1}`}</p>
                    <div className="mt-1 flex justify-between gap-1">
                      {i !== 0 && (
                        <button type="button" onClick={() => makeMain(i)} className="rounded bg-berry-tint px-1.5 py-0.5 text-[11px] text-berry hover:bg-berry/10">Главным</button>
                      )}
                      <button type="button" onClick={() => removePhoto(i)} className="ml-auto rounded px-1.5 py-0.5 text-[11px] text-stone-500 hover:bg-stone-100">Убрать</button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Аллергены — опционально */}
          <fieldset className="sm:col-span-2">
            <legend className="text-sm font-medium text-graphite">Аллергены <span className="font-normal text-warmgray">(необязательно, если готовы указать)</span></legend>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
              {ALLERGENS.map((a) => (
                <label key={a} className="flex items-center gap-1.5 text-sm text-graphite-soft">
                  <input type="checkbox" checked={allergens.includes(a)} onChange={() => toggle(allergens, setAllergens, a)} className="accent-berry" />
                  {a}
                </label>
              ))}
            </div>
            <input value={allergensOther} onChange={(e) => setAllergensOther(e.target.value)} placeholder="Другое — через запятую (необязательно)" className="mt-2 w-full rounded-lg border border-line bg-white p-2 text-sm" />
          </fieldset>

          {/* Сахарозаменители — опционально */}
          <fieldset className="sm:col-span-2">
            <legend className="text-sm font-medium text-graphite">Сахарозаменители <span className="font-normal text-warmgray">(необязательно, если используются в изделии)</span></legend>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
              {SUGAR_SUBS.map((s) => (
                <label key={s} className="flex items-center gap-1.5 text-sm text-graphite-soft">
                  <input type="checkbox" checked={sugarSubs.includes(s)} onChange={() => toggle(sugarSubs, setSugarSubs, s)} className="accent-berry" />
                  {s}
                </label>
              ))}
            </div>
            <input value={sugarSubsOther} onChange={(e) => setSugarSubsOther(e.target.value)} placeholder="Другие заменители — через запятую (необязательно)" className="mt-2 w-full rounded-lg border border-line bg-white p-2 text-sm" />
          </fieldset>

          <button type="submit" disabled={busy || uploading} className="rounded-lg bg-emerald-600 px-4 py-2 font-medium text-white hover:bg-emerald-700 disabled:opacity-50 sm:col-span-2 touch-target">
            {busy ? 'Сохраняем…' : editingId ? 'Сохранить изменения' : 'Создать карточку (на модерацию)'}
          </button>
        </form>
      )}

      <div className="mt-6 space-y-3">
        {products.length === 0 ? (
          <p className="rounded-xl border border-line bg-card p-6 text-sm text-graphite-soft">Карточек пока нет. Создайте первую услугу или изделие — она отправится на модерацию.</p>
        ) : (
          products.map((p) => (
            <article key={p.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-card p-4">
              <div className="min-w-0">
                <p className="font-semibold text-graphite">
                  <span className={`mr-2 inline-block rounded-full px-2 py-0.5 text-[11px] font-medium ${p.kind === 'service' ? 'bg-berry-tint text-berry' : 'bg-milk-deep text-graphite-soft'}`}>
                    {p.kind === 'service' ? 'Услуга' : 'Изделие'}
                  </span>
                  {p.title}
                </p>
                <p className="text-sm text-graphite-soft">
                  {money(p.price_minor)} · от {p.min_lead_hours} ч · {MOD_LABEL[p.moderation_state] ?? p.moderation_state} · {p.is_active ? 'опубликовано' : 'на паузе'}
                </p>
              </div>
              <div className="flex flex-wrap gap-2 text-sm">
                {p.moderation_state === 'approved' && (
                  <Link href={`/product/${encodeURIComponent(p.slug)}`} className="rounded-lg border border-line px-3 py-2 text-graphite hover:bg-milk-deep touch-target">Посмотреть</Link>
                )}
                <button onClick={() => openEdit(p)} disabled={busy} className="rounded-lg border border-berry px-3 py-2 text-berry hover:bg-berry-tint touch-target">Изменить</button>
                {p.moderation_state === 'approved' && !p.is_active && (
                  <button onClick={() => act(p.id, 'activate')} disabled={busy} className="rounded-lg bg-emerald-600 px-3 py-2 text-white hover:bg-emerald-700 touch-target">Опубликовать</button>
                )}
                {p.is_active && (
                  <button onClick={() => act(p.id, 'pause')} disabled={busy} className="rounded-lg border border-amber-500 px-3 py-2 text-amber-700 hover:bg-amber-50 touch-target">Снять с публикации</button>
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
