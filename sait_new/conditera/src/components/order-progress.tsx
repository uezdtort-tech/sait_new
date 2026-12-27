import { Check } from 'lucide-react';

/*
  Индикатор этапов заказа (ТЗ §4.5.2): прогресс из реальной бизнес-логики —
  статуса заказа платформы (см. STATUS_LABELS в cabinet-dashboard). Финансовая
  модель не имитируется: статусы оплаты отражают фактические заявления покупателя
  и подтверждения исполнителя, а не автоматические «оплаты».
*/

// Канонический порядок статусов товарного заказа
const CART_ORDER = ['new', 'awaiting_payment', 'payment_reported', 'payment_confirmed', 'in_progress', 'ready', 'delivering', 'completed'];
const CART_STAGES: { label: string; at: number }[] = [
  { label: 'Оформлен', at: 0 },
  { label: 'Оплата', at: 1 },
  { label: 'Производство', at: 4 },
  { label: 'Готов', at: 5 },
  { label: 'Передача', at: 6 },
  { label: 'Завершён', at: 7 },
];
// Сервисная заявка до превращения в заказ: цепочка согласования
const SERVICE_CHAIN: { label: string; reachedBy: string[] }[] = [
  { label: 'Заявка', reachedBy: ['requested', 'negotiating', 'confirmed'] },
  { label: 'Согласование', reachedBy: ['negotiating', 'confirmed'] },
  { label: 'Подтверждение', reachedBy: ['confirmed'] },
];

export function OrderProgress({ status, kind }: { status: string; kind: 'cart' | 'service' }) {
  if (['cancelled', 'disputed', 'rejected'].includes(status)) {
    return <p className="mt-2 text-xs font-medium text-warmgray">Цепочка этапов остановлена (статус: {status})</p>;
  }

  const stages =
    kind === 'service' && SERVICE_CHAIN.every((s) => s.reachedBy.includes(status) || status === 'requested')
      ? SERVICE_CHAIN.map((s) => ({ label: s.label, reached: s.reachedBy.includes(status) }))
      : CART_STAGES.map((s) => ({ label: s.label, reached: CART_ORDER.indexOf(status) >= s.at && CART_ORDER.includes(status) }));

  return (
    <ol className="mt-2.5 flex items-center gap-1" aria-label={`Этапы заказа, текущий статус: ${status}`}>
      {stages.map((s, i) => (
        <li key={s.label} className="flex min-w-0 flex-1 items-center gap-1">
          <span
            aria-hidden
            className={`flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
              s.reached ? 'bg-berry text-white' : 'bg-milk-deep text-warmgray'
            }`}
          >
            {s.reached ? <Check className="size-3" /> : i + 1}
          </span>
          <span className={`truncate text-[11px] leading-tight ${s.reached ? 'font-semibold text-graphite' : 'text-warmgray'}`}>
            {s.label}
          </span>
          {i < stages.length - 1 && <span aria-hidden className={`h-px min-w-2 flex-1 ${s.reached ? 'bg-berry/40' : 'bg-line'}`} />}
        </li>
      ))}
    </ol>
  );
}
