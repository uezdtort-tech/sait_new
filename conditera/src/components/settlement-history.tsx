'use client';
// История расчётов по заказу (§7 прямого расчёта): журнал заявления покупателя о переводе,
// фактического подтверждения продавцом и записей внешнего ledger.
// Платформа деньги не хранит и не изображает оплату — показываются только честные записи.
import { useEffect, useState } from 'react';

type LedgerEntry = {
  id: string;
  transaction_id: string;
  account_code: string;
  direction: string;
  amount_minor: string;
  currency: string;
  note: string | null;
  created_at: string;
};

type Settlement = {
  id: string;
  amount_minor: string;
  currency: string;
  method: string;
  status: string;
  evidence: Record<string, unknown> | null;
  confirmed_at: string | null;
  created_at: string;
  payer_name: string;
  payee_name: string;
};

const METHOD_RU: Record<string, string> = { sbp: 'СБП', card: 'карта', cash: 'наличные', other: 'другое' };
const STATUS_RU: Record<string, string> = {
  awaiting_payment: 'ожидает перевода',
  reported: 'покупатель заявил о переводе',
  confirmed: 'получение подтверждено продавцом',
};

export function SettlementHistory({ orderId }: { orderId: string }) {
  const [data, setData] = useState<{ settlement: Settlement | null; ledger: LedgerEntry[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetch(`/api/orders/${orderId}/settlements`)
      .then((r) => r.json())
      .then((j) => {
        if (!alive) return;
        if (j.ok) setData(j.data);
        else setError(j.error?.message ?? 'Не удалось загрузить историю расчётов');
      })
      .catch(() => alive && setError('Не удалось загрузить историю расчётов'));
    return () => { alive = false; };
  }, [orderId]);

  if (error) return null; // история недоступна — блок не мешает карточке
  if (!data?.settlement) return null;

  const s = data.settlement;
  const fmt = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 0 });

  return (
    <details className="mt-3 rounded-xl border border-line bg-milk-deep">
      <summary className="cursor-pointer select-none px-3 py-2 text-sm font-medium text-graphite">
        История расчётов · {fmt.format(Number(s.amount_minor) / 100)} · {METHOD_RU[s.method] ?? s.method} · {STATUS_RU[s.status] ?? s.status}
      </summary>
      <div className="border-t border-line px-3 py-2 text-sm text-graphite-soft">
        <ol className="space-y-1.5">
          <li>
            <strong className="text-graphite">{new Date(s.created_at).toLocaleString('ru-RU')}</strong> — покупатель {s.payer_name} заявил о прямом переводе
            {s.evidence?.comment ? <span className="block pl-4 text-xs">Комментарий: {String(s.evidence.comment)}</span> : null}
          </li>
          {s.status === 'confirmed' && s.confirmed_at && (
            <li>
              <strong className="text-graphite">{new Date(s.confirmed_at).toLocaleString('ru-RU')}</strong> — продавец {s.payee_name} подтвердил фактическое получение средств
            </li>
          )}
        </ol>
        {data.ledger.length > 0 && (
          <div className="mt-2 border-t border-line pt-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-warmgray">Журнал внешнего расчёта (ledger)</p>
            <ul className="mt-1 space-y-1 text-xs">
              {data.ledger.map((e) => (
                <li key={e.id}>
                  {new Date(e.created_at).toLocaleString('ru-RU')} · {e.direction === 'credit' ? '+' : '−'}
                  {fmt.format(Number(e.amount_minor) / 100)} · {e.account_code} · {e.note ?? ''}
                </li>
              ))}
            </ul>
          </div>
        )}
        <p className="mt-2 text-xs text-warmgray">
          Расчёт идёт напрямую между покупателем и продавцом; платформа фиксирует только заявления и подтверждения сторон.
        </p>
      </div>
    </details>
  );
}
