'use client';

// Карточка «Привязать Telegram» (ТЗ §Привязка профиля): выдаёт одноразовый код
// (8 символов, 30 минут) через GET /api/telegram/link-code; код вводится боту командой /link.
import { useState } from 'react';

export function TelegramLinkCard({ botUsername }: { botUsername?: string }) {
  const [code, setCode] = useState<string | null>(null);
  const [expires, setExpires] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function issue() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/telegram/link-code', { credentials: 'same-origin' });
      const data = await res.json();
      if (!res.ok || !data?.data?.code) throw new Error(data?.error?.message ?? 'Не удалось выдать код');
      setCode(data.data.code);
      setExpires(data.data.expires_at);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка запроса');
    } finally {
      setBusy(false);
    }
  }

  function expiresUntil(): string {
    if (!expires) return '';
    try {
      return ` (до ${new Date(expires).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })})`;
    } catch {
      return '';
    }
  }

  return (
    <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
      <h3 className="font-semibold text-stone-900">Telegram</h3>
      <p className="mt-1 text-sm text-stone-600">
        Привяжите аккаунт — уведомления о заказах будут приходить в личку бота.
        {botUsername ? ` Бот: @${botUsername}` : ''}
      </p>
      {!code ? (
        <button
          type="button"
          onClick={issue}
          disabled={busy}
          className="mt-3 rounded-xl bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-700 disabled:opacity-50"
        >
          {busy ? 'Выдаём код…' : 'Привязать Telegram'}
        </button>
      ) : (
        <div className="mt-3 rounded-xl bg-sky-50 border border-sky-200 p-3">
          <p className="text-sm text-sky-900">
            Код действует 30 минут{expiresUntil()}:
          </p>
          <p className="mt-1 font-mono text-2xl font-bold tracking-widest text-sky-900">{code}</p>
          <p className="mt-1 text-sm text-sky-800">
            Откройте бота{botUsername ? ` @${botUsername}` : ''} и отправьте: <code className="rounded bg-white px-1">/link {code}</code>
          </p>
        </div>
      )}
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
    </section>
  );
}
