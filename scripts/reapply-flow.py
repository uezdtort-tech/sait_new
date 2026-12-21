#!/usr/bin/env python3
# Этап 3: фотографии готового изделия в цепочке заказа (минимальный производственный сценарий).
# Миграция 05 добавляет orders.fulfilment_photos; status/route принимает фото ТОЛЬКО
# от кондитера при переводе в 'ready'; OrderActions даёт загрузку/показ; кабинет передаёт поле.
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

# ---------- 1) status route: приём фото при ready ----------
F = 'src/app/api/orders/[id]/status/route.ts'

patch(F,
"""    const rule = ALLOWED_ACTORS[toStatus];
    if (!rule) return HTTP.badRequest(`Неизвестный целевой статус: ${toStatus}`);""",
"""    const rule = ALLOWED_ACTORS[toStatus];
    if (!rule) return HTTP.badRequest(`Неизвестный целевой статус: ${toStatus}`);

    // Фотографии готового изделия (Этап 3): прикладывает ТОЛЬКО кондитер и ТОЛЬКО при переводе
    // в 'ready'; ссылки — только на собственные загрузки /api/media/ или статику платформы.
    let fulfilmentPhotos: { url: string; alt: string }[] | null = null;
    if (Array.isArray(body.fulfilment_photos)) {
      if (toStatus !== 'ready' || myParty !== 'conditer') {
        return HTTP.badRequest('Фотографии готового изделия прикладывает кондитер при переводе в «Готов»');
      }
      fulfilmentPhotos = (body.fulfilment_photos as unknown[])
        .slice(0, 3)
        .map((p) => {
          const rec = p as { url?: unknown; alt?: unknown };
          const url = typeof rec?.url === 'string' ? rec.url : '';
          const alt = typeof rec?.alt === 'string' ? rec.alt : '';
          return url.startsWith('/api/media/') || url.startsWith('/products/')
            ? { url: url.slice(0, 500), alt: alt.slice(0, 120) }
            : null;
        })
        .filter((x): x is { url: string; alt: string } => x != null);
      if (fulfilmentPhotos.length === 0) return HTTP.badRequest('Ссылки на фото недопустимы: используйте загруженные снимки');
    }""")

patch(F,
"""               completed_at = case when $2 = 'completed' then now() else o.completed_at end,
               cancelled_at = case when $2 = 'cancelled' then now() else o.cancelled_at end
           where o.id = $1 and public.order_transition_allowed(o.status, $2)
           returning status`,
          [id, toStatus]
        );""",
"""               completed_at = case when $2 = 'completed' then now() else o.completed_at end,
               cancelled_at = case when $2 = 'cancelled' then now() else o.cancelled_at end,
               fulfilment_photos = case when $2 = 'ready' and $3::jsonb <> '[]'::jsonb then $3::jsonb else o.fulfilment_photos end
           where o.id = $1 and public.order_transition_allowed(o.status, $2)
           returning status`,
          [id, toStatus, JSON.stringify(fulfilmentPhotos ?? [])]
        );""")

# ---------- 2) cabinet/page.tsx: передать fulfilment_photos в дашборд ----------
F = 'src/app/cabinet/page.tsx'

patch(F,
"    `select o.id, o.status, o.total_minor, o.created_at, o.payment_method_hint, o.kind, o.service_request,",
"    `select o.id, o.status, o.total_minor, o.created_at, o.payment_method_hint, o.kind, o.fulfilment_photos, o.service_request,")

# ---------- 3) cabinet-dashboard.tsx: тип, extras в statusAction ----------
F = 'src/components/cabinet-dashboard.tsx'

patch(F,
"""  payment_method_hint: string | null; kind: 'cart' | 'service';
  service_request?: { base_price_minor?: number; event_date?: string | null; participants?: number | null; wish?: string; ref_urls?: string[]; selected_options?: { name: string; price_minor: number; note?: string }[]; agreed_terms?: string; agreed_lead?: string; agreed_message?: string } | null;
  proposal?: { price_minor: number; lead_note: string | null; terms: string; message: string | null; status: string; created_at: string } | null;
};""",
"""  payment_method_hint: string | null; kind: 'cart' | 'service';
  fulfilment_photos?: { url: string; alt: string }[] | null;
  service_request?: { base_price_minor?: number; event_date?: string | null; participants?: number | null; wish?: string; ref_urls?: string[]; selected_options?: { name: string; price_minor: number; note?: string }[]; agreed_terms?: string; agreed_lead?: string; agreed_message?: string } | null;
  proposal?: { price_minor: number; lead_note: string | null; terms: string; message: string | null; status: string; created_at: string } | null;
};""")

patch(F,
"""  async function statusAction(orderId: string, status: string, note?: string) {
    setBusyId(orderId);
    const res = await apiPost<{ message: string }>(`/api/orders/${orderId}/status`, { status, note });""",
"""  async function statusAction(orderId: string, status: string, note?: string, extras?: { fulfilment_photos?: { url: string; alt: string }[] }) {
    setBusyId(orderId);
    const res = await apiPost<{ message: string }>(`/api/orders/${orderId}/status`, { status, note, ...extras });""")

patch(F,
"                    onStatus={(status, note) => statusAction(o.id, status, note)}",
"                    onStatus={(status, note, extras) => statusAction(o.id, status, note, extras)}")

# ---------- 4) order-actions.tsx: тип, загрузка, показ фото ----------
F = 'src/components/order-actions.tsx'

patch(F,
"""import { useState } from 'react';
import { Star } from 'lucide-react';
import { money } from '@/lib/money';""",
"""import { useState } from 'react';
import { Star } from 'lucide-react';
import { money } from '@/lib/money';
import { apiFetch } from '@/lib/api-client';""")

patch(F,
"""  payment_method_hint: string | null; kind: 'cart' | 'service';
  service_request?: { base_price_minor?: number; event_date?: string | null; participants?: number | null; wish?: string; ref_urls?: string[]; selected_options?: { name: string; price_minor: number; note?: string }[]; agreed_terms?: string; agreed_lead?: string; agreed_message?: string } | null;
  proposal?: { price_minor: number; lead_note: string | null; terms: string; message: string | null; status: string; created_at: string } | null;
};""",
"""  payment_method_hint: string | null; kind: 'cart' | 'service';
  fulfilment_photos?: { url: string; alt: string }[] | null;
  service_request?: { base_price_minor?: number; event_date?: string | null; participants?: number | null; wish?: string; ref_urls?: string[]; selected_options?: { name: string; price_minor: number; note?: string }[]; agreed_terms?: string; agreed_lead?: string; agreed_message?: string } | null;
  proposal?: { price_minor: number; lead_note: string | null; terms: string; message: string | null; status: string; created_at: string } | null;
};""")

patch(F,
"""  onReportPayment, onConfirmPayment, onStatus, onReview, onOpenDispute, onNegotiate, onProposalDecision,
}: {
  order: Order; busy: boolean; myRole: 'client' | 'conditer'; canConfirmPayment: boolean;
  onReportPayment: (comment: string) => void;
  onConfirmPayment: (note: string) => void;
  onStatus: (status: string, note?: string) => void;""",
"""  onReportPayment, onConfirmPayment, onStatus, onReview, onOpenDispute, onNegotiate, onProposalDecision,
}: {
  order: Order; busy: boolean; myRole: 'client' | 'conditer'; canConfirmPayment: boolean;
  onReportPayment: (comment: string) => void;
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
              onChange={(e) => { void uploadPhotos(e.target.files); }}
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
          <p className="text-sm text-graphite-soft">Проверьте изделие при получении — фото выше соответствуют факту. После подтверждения передачи заказ завершится.</p>
        )}
        {order.status === 'ready' && myRole === 'conditer' && null}
      </div>
    );
  }""")

print('PATCHED:', PATCHED)
