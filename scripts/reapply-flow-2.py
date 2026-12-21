#!/usr/bin/env python3
# Этап 3, продолжение: order-actions.tsx (тип, props, upload, блок in_progress, показ фото).
from pathlib import Path

ROOT = Path('/home/z/my-project/sait_new/conditera')
PATCHED = []

def patch(relpath, old, new):
    p = ROOT / relpath
    s = p.read_text(encoding='utf-8')
    assert old in s, f'ANCHOR NOT FOUND in {relpath}: {old[:80]}...'
    assert s.count(old) == 1, f'ANCHOR NOT UNIQUE in {relpath}'
    p.write_text(s.replace(old, new), encoding='utf-8')
    PATCHED.append(relpath)

F = 'src/components/order-actions.tsx'

patch(F,
"import { money } from '@/lib/money';",
"import { money } from '@/lib/money';\nimport { apiFetch } from '@/lib/api-client';")

patch(F,
"""type Order = {
  id: string; status: string; total_minor: number; counterparty: string; my_role: string; created_at: string;
  payment_method_hint: string | null; kind: 'cart' | 'service';""",
"""type Order = {
  id: string; status: string; total_minor: number; counterparty: string; my_role: string; created_at: string;
  fulfilment_photos?: { url: string; alt: string }[] | null;
  payment_method_hint: string | null; kind: 'cart' | 'service';""")

patch(F,
"""  onReportPayment: (comment: string) => void;
  onConfirmPayment: (note: string) => void;
  onStatus: (status: string, note?: string) => void;""",
"""  onReportPayment: (comment: string) => void;
  onConfirmPayment: (note: string) => void;
  onStatus: (status: string, note?: string, extras?: { fulfilment_photos?: { url: string; alt: string }[] }) => void;""")

patch(F,
"""  const [rating, setRating] = useState(5);
  const [reviewText, setReviewText] = useState('');""",
"""  const [rating, setRating] = useState(5);
  const [reviewText, setReviewText] = useState('');
  // Фотографии готового изделия: кондитер прикладывает при переводе в «Готов», покупатель видит их
  const [photos, setPhotos] = useState<{ url: string; alt: string }[]>(order.fulfilment_photos ?? []);
  const [uploadErr, setUploadErr] = useState<string | null>(null);

  async function uploadPhotos(files: FileList | null) {
    if (!files?.length) return;
    setUploadErr(null);
    const next: { url: string; alt: string }[] = [...photos];
    for (const f of [...files].slice(0, 3 - photos.length)) {
      const form = new FormData();
      form.append('file', f, f.name);
      const res = await apiFetch<{ url: string }>('/api/upload', { method: 'POST', body: form });
      if (res.ok) next.push({ url: res.data.url, alt: 'Готовое изделие — фото к заказу' });
      else setUploadErr(res.error.message);
    }
    setPhotos(next);
  }""")

patch(F,
"""  if (order.status === 'in_progress' && myRole === 'conditer') {
    return (
      <button onClick={() => onStatus('ready')} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 touch-target">
        {isService ? 'Услуга оказана — готова к передаче' : 'Изделие готово'}
      </button>
    );
  }""",
"""  if (order.status === 'in_progress' && myRole === 'conditer') {
    return (
      <div className="space-y-2">
        {!isService && (
          <div className="rounded-xl border border-line bg-milk-deep p-3">
            <label htmlFor={`fp-${order.id}`} className="text-xs text-warmgray">
              Фото готового изделия (до 3) — покупатель увидит их до подтверждения передачи
            </label>
            <input
              id={`fp-${order.id}`}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              multiple
              onChange={(e) => { void uploadPhotos(e.target.files); e.target.value = ''; }}
              disabled={photos.length >= 3}
              className="mt-1 block w-full text-sm text-graphite-soft file:mr-3 file:rounded-lg file:border-0 file:bg-berry file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-white"
            />
            {photos.length > 0 && (
              <div className="mt-2 flex gap-2">
                {photos.map((p, i) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={i} src={p.url} alt={p.alt} className="h-16 w-16 rounded-lg border border-line object-cover" />
                ))}
              </div>
            )}
            {uploadErr && <p className="mt-1 text-xs text-red-700">{uploadErr}</p>}
          </div>
        )}
        <button
          onClick={() => onStatus('ready', undefined, !isService && photos.length > 0 ? { fulfilment_photos: photos } : undefined)}
          className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 touch-target"
        >
          {isService ? 'Услуга оказана — готова к передаче' : photos.length > 0 ? 'Изделие готово — отправить фото покупателю' : 'Изделие готово'}
        </button>
      </div>
    );
  }

  // Покупатель видит фото готового изделия в статусах «Готов»/«Доставка»/«Завершён»
  if (!isService && (order.fulfilment_photos ?? []).length > 0 && ['ready', 'delivering', 'completed'].includes(order.status)) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-graphite-soft">Фото готового изделия от кондитера:</p>
        <div className="flex flex-wrap gap-2">
          {(order.fulfilment_photos ?? []).map((p, i) => (
            // eslint-disable-next-line @next/next/no-img-element
            <a key={i} href={p.url} target="_blank" rel="noreferrer">
              <img src={p.url} alt={p.alt} className="h-24 w-24 rounded-xl border border-line object-cover" />
            </a>
          ))}
        </div>
        {order.status === 'delivering' && myRole === 'client' && (
          <p className="text-sm text-graphite-soft">Проверьте изделие при получении — фото выше показывают факт исполнения. После подтверждения передачи заказ завершится.</p>
        )}
      </div>
    );
  }""")

print('PATCHED:', PATCHED)
