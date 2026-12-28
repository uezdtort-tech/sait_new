'use client';

import { useState } from 'react';
import { Star } from 'lucide-react';
import { money } from '@/lib/money';
import { apiFetch } from '@/lib/api-client';

type Order = {
  id: string; status: string; total_minor: number; counterparty: string; my_role: string; created_at: string;
  fulfilment_photos?: { url: string; alt: string }[] | null;
  payment_method_hint: string | null; kind: 'cart' | 'service';
  service_request?: { base_price_minor?: number; event_date?: string | null; participants?: number | null; wish?: string; ref_urls?: string[]; selected_options?: { name: string; price_minor: number; note?: string }[]; agreed_terms?: string; agreed_lead?: string; agreed_message?: string } | null;
  proposal?: { price_minor: number; lead_note: string | null; terms: string; message: string | null; status: string; created_at: string } | null;
  has_review?: boolean;
};

// Действия сторон по заказу в зависимости от статуса (машина состояний ТЗ 3.8 / §6–§7).
// Заявка на услугу: requested → negotiating (контроффер кондитера) → confirmed (подтверждение
// покупателем, фиксация цены) → awaiting_payment (прямой расчёт) → производство → передача → завершение.
export function OrderActions({
  order, busy, myRole, canConfirmPayment, onReportPayment, onConfirmPayment, onStatus, onReview, onOpenDispute,
  onNegotiate, onProposalDecision,
}: {
  order: Order; busy: boolean; myRole: 'client' | 'conditer'; canConfirmPayment: boolean;
  onReportPayment: (comment: string) => void;
  onConfirmPayment: (note: string) => void;
  onStatus: (status: string, note?: string, extras?: { fulfilment_photos?: { url: string; alt: string }[] }) => void;
  onReview: (review: { rating: number; text: string }) => void;
  onOpenDispute: (category: string, reason: string) => void;
  onNegotiate: (p: { price_rub: string; lead_note: string; terms: string; message: string }) => void;
  onProposalDecision: (action: 'accept' | 'decline') => void;
}) {
  const [comment, setComment] = useState('');
  const [showReview, setShowReview] = useState(false);
  const [showDispute, setShowDispute] = useState(false);
  const [showCancel, setShowCancel] = useState(false);
  const [cancelNote, setCancelNote] = useState('');
  const [disputeCategory, setDisputeCategory] = useState('quality');
  const [disputeReason, setDisputeReason] = useState('');
  const [rating, setRating] = useState(5);
  const [reviewText, setReviewText] = useState('');
  // Фотографии готового изделия: кондитер прикладывает при переводе в «Готов», покупатель видит их
  const [photos, setPhotos] = useState<{ url: string; alt: string }[]>(order.fulfilment_photos ?? []);
  const [uploadErr, setUploadErr] = useState<string | null>(null);
  // Число незавершённых загрузок: пока фото летит на сервер, «Изделие готово» заблокирована —
  // иначе клик до завершения отправки уходит БЕЗ фото (фото теряется, покупатель его не видит).
  const [uploadsInFlight, setUploadsInFlight] = useState(0);

  async function uploadPhotos(files: FileList | null) {
    if (!files?.length) return;
    setUploadErr(null);
    const next: { url: string; alt: string }[] = [...photos];
    setUploadsInFlight((n) => n + 1);
    try {
      for (const f of [...files].slice(0, 3 - photos.length)) {
        const form = new FormData();
        form.append('file', f, f.name);
        const res = await apiFetch<{ url: string }>('/api/upload', { method: 'POST', body: form });
        if (res.ok) next.push({ url: res.data.url, alt: 'Готовое изделие — фото к заказу' });
        else setUploadErr(res.error.message);
      }
    } finally {
      setPhotos(next);
      setUploadsInFlight((n) => Math.max(0, n - 1));
    }
  }
  // Согласование условий (кондитер)
  const [showNegotiate, setShowNegotiate] = useState(false);
  const [negotiate, setNegotiate] = useState({ price_rub: String(order.total_minor / 100), lead_note: '', terms: '', message: '' });

  if (busy) return <p className="text-sm text-warmgray">Обработка…</p>;

  const isService = order.kind === 'service';
  const DISPUTE_STATUSES = new Set(['payment_confirmed', 'in_progress', 'ready', 'delivering', 'completed']);
  const disputeBlock = DISPUTE_STATUSES.has(order.status) && order.status !== 'disputed' ? (
    <div className="mt-3 border-t border-line pt-3">
      <button onClick={() => setShowDispute((v) => !v)} className="rounded-lg border border-red-300 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 touch-target">
        {showDispute ? 'Отменить спор' : 'Открыть спор'}
      </button>
      {showDispute && (
        <div className="mt-2 rounded-xl border border-red-200 bg-white p-3">
          <label className="text-xs text-stone-600" htmlFor={`dispute-cat-${order.id}`}>Причина спора</label>
          <select
            id={`dispute-cat-${order.id}`}
            value={disputeCategory}
            onChange={(e) => setDisputeCategory(e.target.value)}
            className="mt-1 w-full rounded-lg border border-line bg-milk p-2 text-sm"
          >
            <option value="quality">Качество изделия</option>
            <option value="timing">Сроки</option>
            <option value="amount">Сумма и расчёт</option>
            <option value="communication">Коммуникация</option>
            <option value="other">Другое</option>
          </select>
          <textarea
            value={disputeReason}
            onChange={(e) => setDisputeReason(e.target.value)}
            placeholder="Что случилось? Опишите факты (минимум 10 символов)"
            className="mt-2 w-full rounded-lg border border-line bg-milk p-2 text-sm"
            rows={3}
            aria-label="Описание проблемы"
          />
          <button
            onClick={() => { onOpenDispute(disputeCategory, disputeReason); setShowDispute(false); }}
            disabled={disputeReason.trim().length < 10}
            className="mt-2 rounded-lg bg-red-700 px-4 py-2 text-sm font-medium text-white hover:bg-red-800 disabled:opacity-50 touch-target"
          >
            Передать администратору
          </button>
        </div>
      )}
    </div>
  ) : null;

  if (order.status === 'disputed') {
    return (
      <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
        По заказу открыт спор. Решение принимает администратор платформы; обе стороны увидят результат в кабинете.
      </p>
    );
  }

  // ======== Заявка на услугу: этап согласования ========
  if (isService && order.status === 'requested' && myRole === 'conditer') {
    const baseMinor = order.service_request?.base_price_minor ?? order.total_minor;
    return (
      <div className="space-y-3">
        <div className="rounded-xl bg-milk-deep p-3 text-sm text-graphite-soft">
          <p><strong className="text-graphite">Заявка от покупателя.</strong> Предварительная стоимость — {money(order.total_minor)} (базовая {money(baseMinor)}
            {order.service_request?.selected_options?.length ? ` + опции` : ''}). Итоговую цену и срок вы называете в предложении.</p>
        </div>
        {showNegotiate ? (
          <div className="rounded-xl border border-line bg-white p-3">
            <div className="grid gap-3 sm:grid-cols-2 grid-cols-1">
              <div>
                <label className="text-xs text-stone-600" htmlFor={`neg-price-${order.id}`}>Окончательная цена, ₽</label>
                <input id={`neg-price-${order.id}`} type="number" min="1" value={negotiate.price_rub} onChange={(e) => setNegotiate({ ...negotiate, price_rub: e.target.value })} className="mt-1 w-full rounded-lg border border-line bg-milk p-2 text-sm" />
              </div>
              <div>
                <label className="text-xs text-stone-600" htmlFor={`neg-lead-${order.id}`}>Срок исполнения</label>
                <input id={`neg-lead-${order.id}`} value={negotiate.lead_note} onChange={(e) => setNegotiate({ ...negotiate, lead_note: e.target.value })} className="mt-1 w-full rounded-lg border border-line bg-milk p-2 text-sm" placeholder="Например: выполню к 15 июня, 5 дней на изготовление" />
              </div>
            </div>
            <div className="mt-3">
              <label className="text-xs text-stone-600" htmlFor={`neg-terms-${order.id}`}>Условия: что входит, доставка/выезд, ограничения</label>
              <textarea id={`neg-terms-${order.id}`} value={negotiate.terms} onChange={(e) => setNegotiate({ ...negotiate, terms: e.target.value })} rows={3} className="mt-1 w-full rounded-lg border border-line bg-milk p-2 text-sm" placeholder="Что именно вы сделаете за эту цену, как передадите результат, ограничения" />
            </div>
            <div className="mt-3">
              <label className="text-xs text-stone-600" htmlFor={`neg-msg-${order.id}`}>Пояснение покупателю (необязательно)</label>
              <input id={`neg-msg-${order.id}`} value={negotiate.message} onChange={(e) => setNegotiate({ ...negotiate, message: e.target.value })} className="mt-1 w-full rounded-lg border border-line bg-milk p-2 text-sm" />
            </div>
            <div className="mt-3 flex gap-2">
              <button
                onClick={() => onNegotiate(negotiate)}
                disabled={!Number.isFinite(Number(negotiate.price_rub)) || Number(negotiate.price_rub) <= 0 || negotiate.terms.trim().length < 10}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50 touch-target"
              >
                Отправить условия покупателю
              </button>
              <button onClick={() => setShowNegotiate(false)} className="rounded-lg border border-stone-400 px-4 py-2 text-sm text-stone-600 hover:bg-stone-50 touch-target">Отмена</button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <button onClick={() => setShowNegotiate(true)} className="rounded-lg bg-berry px-4 py-2 text-sm font-medium text-white hover:bg-berry-deep touch-target">
              Предложить условия и цену
            </button>
            <button onClick={() => onStatus('awaiting_payment', 'Принял заявку по базовым условиям услуги')} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 touch-target">
              Принять по базовым условиям ({money(baseMinor)})
            </button>
            <button onClick={() => onStatus('rejected')} className="rounded-lg border border-stone-400 px-4 py-2 text-sm text-stone-600 hover:bg-stone-50 touch-target">
              Отклонить заявку
            </button>
          </div>
        )}
      </div>
    );
  }

  if (isService && order.status === 'requested' && myRole === 'client') {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm text-amber-700">Заявка у кондитера — дождитесь предложения с окончательной ценой и сроком.</p>
        <button onClick={() => onStatus('cancelled', 'Покупатель отменил заявку до ответа')} className="rounded-lg border border-stone-400 px-3 py-2 text-sm text-stone-600 hover:bg-stone-50 touch-target">Отменить заявку</button>
      </div>
    );
  }

  if (isService && order.status === 'negotiating' && myRole === 'client' && order.proposal) {
    const p = order.proposal;
    return (
      <div className="space-y-3">
        <div className="rounded-xl border border-berry/40 bg-berry-tint p-4">
          <p className="font-semibold text-graphite">Предложение кондитера</p>
          <p className="mt-1 text-lg font-bold text-berry">{money(p.price_minor)}{p.lead_note ? <span className="ml-2 text-sm font-medium text-graphite-soft">· {p.lead_note}</span> : null}</p>
          <p className="mt-2 whitespace-pre-line text-sm text-graphite-soft">{p.terms}</p>
          {p.message && <p className="mt-2 rounded-lg bg-white p-2 text-sm text-graphite-soft">«{p.message}»</p>}
          <p className="mt-2 text-xs text-warmgray">Подтвердив, вы фиксируете цену и условия заказа. Оплата — напрямую кондитеру после подтверждения.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => onProposalDecision('accept')} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 touch-target">
            Подтверждаю условия ({money(p.price_minor)})
          </button>
          <button onClick={() => onProposalDecision('decline')} className="rounded-lg border border-stone-400 px-4 py-2 text-sm text-stone-600 hover:bg-stone-50 touch-target">
            Отклонить предложение
          </button>
        </div>
      </div>
    );
  }

  if (isService && order.status === 'negotiating' && myRole === 'conditer') {
    return (
      <div className="space-y-3">
        <p className="text-sm text-amber-700">Условия отправлены покупателю — ожидайте его решения. Вы можете предложить обновлённые условия или отозвать согласование.</p>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => setShowNegotiate(true)} className="rounded-lg bg-berry px-4 py-2 text-sm font-medium text-white hover:bg-berry-deep touch-target">
            {order.proposal ? 'Предложить новые условия' : 'Предложить условия'}
          </button>
          <button onClick={() => onStatus('rejected')} className="rounded-lg border border-stone-400 px-4 py-2 text-sm text-stone-600 hover:bg-stone-50 touch-target">
            Отклонить заказ
          </button>
        </div>
        {showNegotiate && (
          <div className="rounded-xl border border-line bg-white p-3">
            <div className="grid gap-3 sm:grid-cols-2 grid-cols-1">
              <div>
                <label className="text-xs text-stone-600" htmlFor={`neg2-price-${order.id}`}>Новая цена, ₽</label>
                <input id={`neg2-price-${order.id}`} type="number" min="1" value={negotiate.price_rub} onChange={(e) => setNegotiate({ ...negotiate, price_rub: e.target.value })} className="mt-1 w-full rounded-lg border border-line bg-milk p-2 text-sm" />
              </div>
              <div>
                <label className="text-xs text-stone-600" htmlFor={`neg2-lead-${order.id}`}>Срок исполнения</label>
                <input id={`neg2-lead-${order.id}`} value={negotiate.lead_note} onChange={(e) => setNegotiate({ ...negotiate, lead_note: e.target.value })} className="mt-1 w-full rounded-lg border border-line bg-milk p-2 text-sm" />
              </div>
            </div>
            <div className="mt-3">
              <label className="text-xs text-stone-600" htmlFor={`neg2-terms-${order.id}`}>Условия</label>
              <textarea id={`neg2-terms-${order.id}`} value={negotiate.terms} onChange={(e) => setNegotiate({ ...negotiate, terms: e.target.value })} rows={3} className="mt-1 w-full rounded-lg border border-line bg-milk p-2 text-sm" />
            </div>
            <button
              onClick={() => { onNegotiate(negotiate); setShowNegotiate(false); }}
              disabled={!Number.isFinite(Number(negotiate.price_rub)) || Number(negotiate.price_rub) <= 0 || negotiate.terms.trim().length < 10}
              className="mt-3 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50 touch-target"
            >
              Отправить обновлённые условия
            </button>
          </div>
        )}
      </div>
    );
  }

  if (isService && order.status === 'confirmed' && myRole === 'conditer') {
    return (
      <div className="space-y-2">
        <p className="text-sm text-emerald-700">Условия согласованы: <strong>{money(order.total_minor)}</strong>. Откройте этап оплаты — покупатель увидит инструкции по прямому переводу.</p>
        <button onClick={() => onStatus('awaiting_payment', 'Заказ подтверждён, открыт этап прямой оплаты')} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 touch-target">
          Открыть этап оплаты
        </button>
      </div>
    );
  }

  if (isService && order.status === 'confirmed' && myRole === 'client') {
    return <p className="text-sm text-sky-700">Условия зафиксированы: {money(order.total_minor)}. Кондитер откроет этап оплаты — реквизиты появятся здесь и в уведомлении.</p>;
  }

  // ======== Общий конвейер оплаты и производства ========
  if (order.status === 'new' && myRole === 'conditer') {
    return (
      <div className="flex flex-wrap gap-2">
        <button onClick={() => onStatus('awaiting_payment')} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 touch-target">
          Принять заказ → ожидание оплаты
        </button>
        <button onClick={() => onStatus('rejected')} className="rounded-lg border border-stone-400 px-4 py-2 text-sm text-stone-600 hover:bg-stone-50 touch-target">
          Отклонить
        </button>
      </div>
    );
  }

  if (order.status === 'awaiting_payment' && myRole === 'client') {
    return (
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          placeholder="Когда и как перевели: банк, время, сумма"
          className="flex-1 rounded-lg border border-line bg-white p-2 text-sm"
          aria-label="Комментарий к переводу"
        />
        <button
          onClick={() => onReportPayment(comment)}
          disabled={!comment.trim()}
          className="rounded-lg bg-berry px-4 py-2 text-sm font-medium text-white hover:bg-berry-deep disabled:opacity-50 touch-target"
        >
          Я оплатил (заявление о переводе)
        </button>
        {/* Отмена до производства: машина состояний разрешает cancelled из awaiting_payment
            обеим сторонам (§6); деньги не удерживались платформой — прямой расчёт */}
        {showCancel ? (
          <button onClick={() => onStatus('cancelled', cancelNote || 'Покупатель отменил заказ до производства')} className="rounded-lg border border-stone-400 px-3 py-2 text-sm text-stone-600 hover:bg-stone-50 touch-target">
            Отменить заказ
          </button>
        ) : (
          <button onClick={() => setShowCancel(true)} className="rounded-lg border border-stone-400 px-3 py-2 text-sm text-stone-600 hover:bg-stone-50 touch-target">
            Передумал — отменить
          </button>
        )}
      </div>
    );
  }

  if (order.status === 'awaiting_payment' && myRole === 'conditer') {
    return <p className="text-sm text-amber-700">Ожидание прямого перевода от покупателя (СБП/карта). Реквизиты и инструкции — в сообщении заказа.</p>;
  }

  if (order.status === 'payment_reported' && myRole === 'client') {
    return (
      <div className="flex flex-col gap-2 sm:flex-row items-start sm:items-center">
        <p className="flex-1 text-sm text-graphite-soft">Вы сообщили о переводе — кондитер подтвердит получение денег, после чего начнёт производство.</p>
        <button onClick={() => onStatus('cancelled', 'Покупатель отменил заказ после заявления о переводе (деньги не поступили)')} className="rounded-lg border border-stone-400 px-3 py-2 text-sm text-stone-600 hover:bg-stone-50 touch-target">
          Отменить заказ
        </button>
      </div>
    );
  }

  if (order.status === 'payment_reported' && myRole === 'conditer' && canConfirmPayment) {
    return (
      <div className="flex flex-col gap-2 sm:flex-row">
        <p className="flex-1 text-sm text-graphite-soft">Покупатель заявил о переводе. Проверьте поступление денег на своих реквизитах, затем подтвердите — только после этого начнётся производство.</p>
        <button onClick={() => onConfirmPayment('')} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 touch-target">
          Подтверждаю получение оплаты
        </button>
      </div>
    );
  }

  if (order.status === 'payment_confirmed' && myRole === 'conditer') {
    return (
      <button onClick={() => onStatus('in_progress')} className="rounded-lg bg-berry px-4 py-2 text-sm font-medium text-white hover:bg-berry-deep touch-target">
        Начать производство
      </button>
    );
  }

  if (order.status === 'in_progress' && myRole === 'conditer') {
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
            {uploadsInFlight > 0 && <p className="mt-1 text-xs text-graphite-soft" role="status">Фото загружаются…</p>}
            {uploadErr && <p className="mt-1 text-xs text-red-700">{uploadErr}</p>}
          </div>
        )}
        <button
          onClick={() => onStatus('ready', undefined, !isService && photos.length > 0 ? { fulfilment_photos: photos } : undefined)}
          disabled={uploadsInFlight > 0}
          className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 touch-target disabled:opacity-50"
        >
          {uploadsInFlight > 0 ? 'Фото загружаются…' : isService ? 'Услуга оказана — готова к передаче' : photos.length > 0 ? 'Изделие готово — отправить фото покупателю' : 'Изделие готово'}
        </button>
      </div>
    );
  }

  // Покупатель видит фото готового изделия в статусах «Готов»/«Доставка»/«Завершён»
  if (!isService && myRole === 'client' && (order.fulfilment_photos ?? []).length > 0 && ['ready', 'delivering'].includes(order.status)) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-graphite-soft">Фото готового изделия от кондитера:</p>
        <div className="flex flex-wrap gap-2">
          {(order.fulfilment_photos ?? []).map((p, i) => (
            <a key={i} href={p.url} target="_blank" rel="noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.url} alt={p.alt} className="h-24 w-24 rounded-xl border border-line object-cover" />
            </a>
          ))}
        </div>
        {order.status === 'delivering' && myRole === 'client' && (
          <p className="text-sm text-graphite-soft">Проверьте изделие при получении — фото выше показывают факт исполнения. После подтверждения передачи заказ завершится.</p>
        )}
        {/* Подтверждение получения покупателем (ТЗ §1.15): завершает заказ на его стороне,
            кондитер видит тот же статус. Машина состояний разрешает completed обеим сторонам. */}
        <button onClick={() => onStatus('completed', 'Получение подтверждено покупателем')} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 touch-target">
          Подтверждаю получение — завершить заказ
        </button>
      </div>
    );
  }

  if (order.status === 'ready' && myRole === 'conditer') {
    return (
      <div className="flex flex-wrap gap-2">
        <button onClick={() => onStatus('delivering')} className="rounded-lg bg-berry px-4 py-2 text-sm font-medium text-white hover:bg-berry-deep touch-target">
          Передать в доставку
        </button>
        <button onClick={() => onStatus('completed', 'Самовывоз, передача покупателю')} className="rounded-lg border border-emerald-600 px-4 py-2 text-sm text-emerald-700 hover:bg-emerald-50 touch-target">
          Выдан покупателю
        </button>
      </div>
    );
  }

  if (order.status === 'delivering' && myRole === 'conditer') {
    return (
      <button onClick={() => onStatus('completed', 'Передача подтверждена')} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 touch-target">
        Подтвердить передачу покупателю
      </button>
    );
  }

  if (order.status === 'completed' && myRole === 'client') {
    return (
      <>
        {!isService && (order.fulfilment_photos ?? []).length > 0 && (
          <div className="space-y-2">
            <p className="text-sm text-graphite-soft">Фото готового изделия (архив заказа):</p>
            <div className="flex flex-wrap gap-2">
              {(order.fulfilment_photos ?? []).map((p, i) => (
                <a key={i} href={p.url} target="_blank" rel="noreferrer">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.url} alt={p.alt} className="h-24 w-24 rounded-xl border border-line object-cover" />
                </a>
              ))}
            </div>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
        {order.has_review ? (
          <span className="rounded-lg bg-emerald-50 px-4 py-2 text-sm font-medium text-emerald-800" aria-label="Отзыв оставлен">Вы оставили отзыв — спасибо!</span>
        ) : (
        <button onClick={() => setShowReview((v) => !v)} className="rounded-lg border border-berry px-4 py-2 text-sm font-medium text-berry-deep hover:bg-berry-tint touch-target">
          {showReview ? 'Скрыть форму отзыва' : 'Оставить отзыв'}
        </button>
        )}
        {showReview && (
          <div className="mt-3 rounded-xl border border-line bg-white p-4">
            <div className="flex items-center gap-1" role="radiogroup" aria-label="Оценка">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  onClick={() => setRating(n)}
                  className="p-1 touch-target"
                  aria-label={`Оценка ${n}`}
                  aria-checked={rating === n}
                  role="radio"
                >
                  <Star className={`h-6 w-6 ${n <= rating ? 'fill-amber-400 text-amber-400' : 'text-stone-300'}`} />
                </button>
              ))}
            </div>
            <textarea
              value={reviewText}
              onChange={(e) => setReviewText(e.target.value)}
              placeholder="Вкус, внешний вид, коммуникация, срок"
              className="mt-2 w-full rounded-lg border border-line bg-milk p-2 text-sm"
              rows={3}
              aria-label="Текст отзыва"
            />
            <button
              onClick={() => { onReview({ rating, text: reviewText }); setShowReview(false); }}
              disabled={!reviewText.trim()}
              className="mt-2 rounded-lg bg-berry px-4 py-2 text-sm font-medium text-white hover:bg-berry-deep disabled:opacity-50 touch-target"
            >
              Опубликовать отзыв
            </button>
          </div>
        )}
        </div>
        {disputeBlock}
      </>
    );
  }

  if (order.status === 'completed' && myRole === 'conditer') {
    return (
      <>
        <p className="text-sm text-emerald-700">Заказ завершён. Средства получены прямым расчётом — платформа не удерживала деньги.</p>
        {disputeBlock}
      </>
    );
  }

  // Спор доступен и в промежуточных статусах производства для обеих сторон.
  // Покупатель в «Готов»/«Доставка» (если фото не приложены) видит подтверждение получения.
  if (['payment_confirmed', 'in_progress', 'ready', 'delivering'].includes(order.status)) {
    if (myRole === 'client' && ['ready', 'delivering'].includes(order.status)) {
      return (
        <div className="space-y-2">
          <p className="text-sm text-graphite-soft">Изделие готово к передаче. Проверьте его при получении и подтвердите — заказ завершится.</p>
          <button onClick={() => onStatus('completed', 'Получение подтверждено покупателем')} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 touch-target">
            Подтверждаю получение — завершить заказ
          </button>
          {disputeBlock}
        </div>
      );
    }
    return disputeBlock;
  }

  return null;
}
