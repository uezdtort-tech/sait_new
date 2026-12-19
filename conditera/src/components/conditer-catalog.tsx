'use client';

// Каталог кондитера: создание карточки (модерация), пауза/архив, редактирование состава.
// Фото: до 10 загрузок, главное — первое; аллергены и сахарозаменители — опционально.
import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { apiPatch, apiPost, apiUpload } from '@/lib/api-client';

type Product = { id: string; title: string; slug: string; price_minor: number; is_active: boolean; moderation_state: string; min_lead_hours: number; weight_g: number | null; description: string };
type Category = { id: string; title: string };
type PhotoItem = { url: string; name: string };

const MOD_LABEL: Record<string, string> = { draft: 'Черновик', pending: 'На модерации', approved: 'Одобрено', hidden: 'Скрыто', rejected: 'Отклонено' };

// Частые аллергены кондитерских изделий — кондитер отмечает, если готов указать.
const ALLERGENS = ['Глютен (мука)', 'Яйца', 'Молоко (лактоза)', 'Орехи', 'Арахис', 'Соя', 'Мёд', 'Клубника и ягоды', 'Цитрусовые', 'Шоколад (какао)', 'Кофеин'];
// Сахарозаменители, которые кондитер может использовать в изделии.
const SUGAR_SUBS = ['Стевия', 'Эритрит', 'Ксилит', 'Инулин', 'Сироп топинамбура', 'Финиковый сироп', 'Сорбит'];

const MAX_PHOTOS = 10;
const MAX_FILE = 4 * 1024 * 1024;

export function ConditerCatalog({ products, categories }: { products: Product[]; categories: Category[] }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ title: '', category_id: categories[0]?.id ?? '', priceRub: '', weight_g: '', min_lead_hours: '48', description: '' });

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
    setForm({ title: '', category_id: categories[0]?.id ?? '', priceRub: '', weight_g: '', min_lead_hours: '48', description: '' });
    setPhotos([]);
    setAllergens([]);
    setAllergensOther('');
    setSugarSubs([]);
    setSugarSubsOther('');
  }

  async function createProduct(e: React.FormEvent) {
    e.preventDefault();
    if (uploading) return toast.error('Дождитесь завершения загрузки фото');
    setBusy(true);
    const res = await apiPost<{ message: string }>('/api/catalog/products', {
      title: form.title,
      category_id: form.category_id,
      price_minor: Math.round(Number(form.priceRub) * 100),
      weight_g: form.weight_g ? Number(form.weight_g) : null,
      min_lead_hours: Number(form.min_lead_hours),
      description: form.description,
      photos: photos.map((p) => p.url),
      allergens: mergeWithOther(allergens, allergensOther),
      sugar_substitutes: mergeWithOther(sugarSubs, sugarSubsOther),
    });
    setBusy(false);
    if (res.ok) {
      toast.success(res.data.message);
      setShowForm(false);
      resetForm();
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
        <h1 className="text-2xl font-bold text-graphite">Мой каталог</h1>
        <button onClick={() => setShowForm((v) => !v)} className="rounded-lg bg-berry px-4 py-2 font-medium text-white hover:bg-berry-deep touch-target">
          {showForm ? 'Отмена' : '+ Новая карточка'}
        </button>
      </div>

      {showForm && (
        <form onSubmit={createProduct} className="mt-4 grid gap-3 rounded-2xl border border-line bg-card p-5 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="text-sm text-graphite-700">Название</label>
            <input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm" />
          </div>
          <div>
            <label className="text-sm text-graphite-700">Категория</label>
            <select required value={form.category_id} onChange={(e) => setForm({ ...form, category_id: e.target.value })} className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm">
              {categories.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
            </select>
          </div>
          <div>
            <label className="text-sm text-graphite-700">Цена, ₽</label>
            <input required type="number" min="0" step="50" value={form.priceRub} onChange={(e) => setForm({ ...form, priceRub: e.target.value })} className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm" />
          </div>
          <div>
            <label className="text-sm text-graphite-700">Вес, г (необязательно)</label>
            <input type="number" min="0" value={form.weight_g} onChange={(e) => setForm({ ...form, weight_g: e.target.value })} className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm" />
          </div>
          <div>
            <label className="text-sm text-graphite-700">Срок изготовления, ч</label>
            <input required type="number" min="1" value={form.min_lead_hours} onChange={(e) => setForm({ ...form, min_lead_hours: e.target.value })} className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm" />
          </div>
          <div className="sm:col-span-2">
            <label className="text-sm text-graphite-700">Описание</label>
            <textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={3} className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm" />
          </div>

          {/* Фото изделия: до 10, главное — первое загруженное */}
          <div className="sm:col-span-2">
            <label className="text-sm font-medium text-graphite">Фото изделия</label>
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
            {busy ? 'Сохраняем…' : 'Создать карточку (на модерацию)'}
          </button>
        </form>
      )}

      <div className="mt-6 space-y-3">
        {products.length === 0 ? (
          <p className="rounded-xl border border-line bg-card p-6 text-sm text-graphite-soft">Карточек пока нет. Создайте первую — она отправится на модерацию.</p>
        ) : (
          products.map((p) => (
            <article key={p.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-card p-4">
              <div>
                <p className="font-semibold text-graphite">{p.title}</p>
                <p className="text-sm text-graphite-soft">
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
