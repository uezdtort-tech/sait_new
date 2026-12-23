'use client';

// Клиентская ошибка рендеринга: человеческое объяснение + повтор без потери контекста (ТЗ §19)
import { useEffect } from 'react';
import { Heart, RefreshCcw } from 'lucide-react';

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    // Ошибка логируется сервером в audit_log при server-side сбое; здесь — только восстановление UI
    console.error('UI render error:', error.message);
  }, [error]);

  return (
    <div className="mx-auto flex max-w-2xl flex-col items-center px-4 py-20 text-center">
      <span className="flex h-16 w-16 items-center justify-center rounded-3xl bg-berry-tint">
        <Heart className="h-8 w-8 fill-berry text-berry" aria-hidden />
      </span>
      <h1 className="mt-5 font-display text-2xl font-semibold text-graphite">Что-то пошло не так</h1>
      <p className="mt-2 max-w-md text-sm leading-relaxed text-graphite-soft">
        Страница не смогла отрисоваться. Ваши данные в порядке — попробуйте повторить действие.
        Если ошибка повторяется, обратитесь в поддержку.
      </p>
      <div className="mt-6 flex gap-3">
        <button onClick={reset} className="btn-primary inline-flex items-center gap-2 px-5"><RefreshCcw className="h-4 w-4" aria-hidden /> Повторить</button>
        <a href="/support" className="inline-flex items-center rounded-xl border border-line px-5 py-2.5 font-medium text-graphite hover:bg-milk-deep">Поддержка</a>
      </div>
      {error.digest && <p className="mt-4 num text-xs text-warmgray">Код ошибки: {error.digest}</p>}
    </div>
  );
}
