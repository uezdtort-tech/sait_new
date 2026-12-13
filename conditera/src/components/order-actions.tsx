'use client';

import { useState } from 'react';
import { Star } from 'lucide-react';

type Order = { id: string; status: string; total_minor: number; counterparty: string; my_role: string; created_at: string; payment_method_hint: string | null };

// Действия сторон по заказу в зависимости от статуса (машина состояний ТЗ 3.8 / прямой расчёт ТЗ 7.1)
export function OrderActions({
  order, busy, myRole, canConfirmPayment, onReportPayment, onConfirmPayment, onStatus, onReview,
}: {
  order: Order; busy: boolean; myRole: 'client' | 'conditer'; canConfirmPayment: boolean;
  onReportPayment: (comment: string) => void;
  onConfirmPayment: (note: string) => void;
  onStatus: (status: string, note?: string) => void;
  onReview: (review: { rating: number; text: string }) => void;
}) {
  const [comment, setComment] = useState('');
  const [showReview, setShowReview] = useState(false);
  const [rating, setRating] = useState(5);
  const [reviewText, setReviewText] = useState('');

  if (busy) return <p className="text-sm text-graphite-400">Обработка…</p>;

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
          className="flex-1 rounded-lg border border-cream-300 bg-white p-2 text-sm"
          aria-label="Комментарий к переводу"
        />
        <button
          onClick={() => onReportPayment(comment)}
          disabled={!comment.trim()}
          className="rounded-lg bg-berry-600 px-4 py-2 text-sm font-medium text-white hover:bg-berry-700 disabled:opacity-50 touch-target"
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
        <p className="flex-1 text-sm text-graphite-600">Покупатель заявил о переводе. Проверьте поступление денег на своих реквизитах, затем подтвердите — только после этого начнётся производство.</p>
        <button onClick={() => onConfirmPayment('')} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 touch-target">
          Подтверждаю получение оплаты
        </button>
      </div>
    );
  }

  if (order.status === 'payment_confirmed' && myRole === 'conditer') {
    return (
      <button onClick={() => onStatus('in_progress')} className="rounded-lg bg-berry-600 px-4 py-2 text-sm font-medium text-white hover:bg-berry-700 touch-target">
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
        <button onClick={() => onStatus('delivering')} className="rounded-lg bg-berry-600 px-4 py-2 text-sm font-medium text-white hover:bg-berry-700 touch-target">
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
        <button onClick={() => setShowReview((v) => !v)} className="rounded-lg border border-berry-600 px-4 py-2 text-sm font-medium text-berry-700 hover:bg-berry-50 touch-target">
          {showReview ? 'Скрыть форму отзыва' : 'Оставить отзыв'}
        </button>
        {showReview && (
          <div className="mt-3 rounded-xl border border-cream-300 bg-white p-4">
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
              className="mt-2 w-full rounded-lg border border-cream-300 bg-cream-50 p-2 text-sm"
              rows={3}
              aria-label="Текст отзыва"
            />
            <button
              onClick={() => { onReview({ rating, text: reviewText }); setShowReview(false); }}
              disabled={!reviewText.trim()}
              className="mt-2 rounded-lg bg-berry-600 px-4 py-2 text-sm font-medium text-white hover:bg-berry-700 disabled:opacity-50 touch-target"
            >
              Опубликовать отзыв
            </button>
          </div>
        )}
      </>
    );
  }

  if (order.status === 'completed' && myRole === 'conditer') {
    return <p className="text-sm text-emerald-700">Заказ завершён. Средства получены прямым расчётом — платформа не удерживала деньги.</p>;
  }

  return null;
}
