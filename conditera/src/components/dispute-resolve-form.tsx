'use client';

// Форма решения спора для администратора: три исхода с обязательным обоснованием.
import { useState } from 'react';

const ACTIONS = [
  { key: 'favor_conditer', label: 'В пользу исполнителя (завершить заказ)' },
  { key: 'favor_client', label: 'В пользу покупателя (отменить заказ)' },
  { key: 'resume', label: 'Продолжить производство' },
] as const;

export function DisputeResolveForm({
  disputeId, onResolve, busy,
}: {
  disputeId: string;
  onResolve: (action: 'favor_client' | 'favor_conditer' | 'resume', resolution: string) => void;
  busy: boolean;
}) {
  const [action, setAction] = useState<string>('favor_conditer');
  const [resolution, setResolution] = useState('');

  return (
    <div className="mt-3 rounded-xl border border-line bg-milk p-3">
      <label className="text-xs text-stone-600" htmlFor={`resolve-${disputeId}`}>Решение администратора</label>
      <select
        id={`resolve-${disputeId}`}
        value={action}
        onChange={(e) => setAction(e.target.value)}
        className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm"
        aria-label="Исход спора"
      >
        {ACTIONS.map((a) => (
          <option key={a.key} value={a.key}>{a.label}</option>
        ))}
      </select>
      <textarea
        value={resolution}
        onChange={(e) => setResolution(e.target.value)}
        placeholder="Обоснование решения (увидят обе стороны)"
        className="mt-2 w-full rounded-lg border border-line bg-white p-2 text-sm"
        rows={2}
        aria-label="Обоснование решения спора"
      />
      <button
        onClick={() => onResolve(action as 'favor_client' | 'favor_conditer' | 'resume', resolution)}
        disabled={busy || resolution.trim().length < 5}
        className="mt-2 rounded-lg bg-graphite px-4 py-2 text-sm font-medium text-white hover:bg-graphite-soft disabled:opacity-50 touch-target"
      >
        {busy ? 'Сохранение…' : 'Вынести решение'}
      </button>
    </div>
  );
}
