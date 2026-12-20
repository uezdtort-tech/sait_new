'use client';

import { useState } from 'react';
import { Star } from 'lucide-react';

type Order = { id: string; status: string; total_minor: number; counterparty: string; my_role: string; created_at: string; payment_method_hint: string | null };

// Действия сторон по заказу в зависимости от статуса (машина состояний ТЗ 3.8 / прямой расчёт ТЗ 7.1)
export function OrderActions({
  order, busy, myRole, canConfirmPayment, onReportPayment, onConfirmPayment, onStatus, onReview, onOpenDispute,
}: {
  order: Order; busy: boolean; myRole: 'client' | 'conditer'; canConfirmPayment: boolean;
  onReportPayment: (comment: string) => void;
  onConfirmPayment: (note: string) => void;
  onStatus: (status: string, note?: string) => void;
  onReview: (review: { rating: number; text: string }) => void;
  onOpenDispute: (category: string, reason: string) => void;
}) {
  const [comment, setComment] = useState('');
  const [showReview, setShowReview] = useState(false);
  const [showDispute, setShowDispute] = useState(false);
  const [disputeCategory, setDisputeCategory] = useState('quality');
  const [disputeReason, setDisputeReason] = useState('');
  const [rating, setRating] = useState(5);
  const [reviewText, setReviewText] = useState('');

  if (busy) return <p className="text-sm text-warmgray">Обработка…</p>;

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
      </div>
    );
  }

  if (order.status === 'awaiting_payment' && myRole === 'conditer') {
    return <p className="text-sm text-amber-700">Ожидание прямого перевода от покупателя (СБП/карта). Реквизиты и инструкции — в сообщении заказа.</p>;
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
      <button onClick={() => onStatus('ready')} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 touch-target">
        Изделие готово
      </button>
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
        <div className="flex flex-wrap gap-2">
        <button onClick={() => setShowReview((v) => !v)} className="rounded-lg border border-berry px-4 py-2 text-sm font-medium text-berry-deep hover:bg-berry-tint touch-target">
          {showReview ? 'Скрыть форму отзыва' : 'Оставить отзыв'}
        </button>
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

  // Спор доступен и в промежуточных статусах производства для обеих сторон
  if (['payment_confirmed', 'in_progress', 'ready', 'delivering'].includes(order.status)) {
    return disputeBlock;
  }

  return null;
}
