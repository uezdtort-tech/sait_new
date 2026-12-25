import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { currentUser } from '@/lib/http';
import { queryOne } from '@/lib/db';
import { money } from '@/lib/money';
import { Wand2, RefreshCcw } from 'lucide-react';

export const dynamic = 'force-dynamic';

// Просмотр конкретного желания (ТЗ §6.3): исходное описание, референсы, бюджет/город/дата,
// предыдущие уточнения, снимок результата подбора и понятные продолжения:
// повторный подбор с исходными условиями, переход к изделиям/услугам/конструктору.
// Доступ строго к своим записям: server-side проверка user_id + RLS в БД.
type WishRow = {
  id: string; text: string; budget_minor: string | null; event_date: string | null; city: string | null;
  intent: string | null; refs: { url: string }[]; clarify_q: string | null; clarify_a: string | null;
  result: { summary?: string } | null; created_at: string;
};

export default async function WishDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await currentUser();
  if (!user) redirect(`/login?next=/cabinet/wishes/${id}`);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();

  const w = await queryOne<WishRow>(
    `select id, text, budget_minor, event_date, city, intent, refs, clarify_q, clarify_a, result, created_at
     from public.wishes where id = $1 and user_id = $2`,
    [id, user.id]
  );
  if (!w) notFound();

  const intentLabel: Record<string, string> = { products: 'Готовые изделия', services: 'Услуги', mixed: 'Изделия и услуги', custom: 'Индивидуальный заказ' };

  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <Link href="/cabinet/wishes" className="link-action">← Все мои желания</Link>
      <h1 className="mt-3 font-display text-2xl font-semibold text-graphite">Желание от {new Date(w.created_at).toLocaleDateString('ru-RU')}</h1>

      <section className="card mt-5 p-5">
        <p className="text-sm text-warmgray">Описание</p>
        <p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-graphite">{w.text}</p>
        <dl className="mt-4 grid gap-2 text-sm sm:grid-cols-3 grid-cols-1">
          <div><dt className="text-xs text-warmgray">Бюджет</dt><dd className="text-graphite">{w.budget_minor ? `до ${money(Number(w.budget_minor))}` : 'не указан'}</dd></div>
          <div><dt className="text-xs text-warmgray">Дата события</dt><dd className="text-graphite">{w.event_date ? new Date(`${w.event_date}T00:00:00Z`).toLocaleDateString('ru-RU') : 'не указана'}</dd></div>
          <div><dt className="text-xs text-warmgray">Город</dt><dd className="text-graphite">{w.city ?? 'не указан'}</dd></div>
        </dl>
        {w.refs?.length > 0 && (
          <div className="mt-4">
            <p className="text-xs text-warmgray">Прикреплённые референсы</p>
            <div className="mt-2 flex gap-2">
              {w.refs.map((r, i) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={i} src={r.url} alt={`Референс желания ${i + 1}`} className="h-20 w-20 rounded-xl border border-line object-cover" />
              ))}
            </div>
          </div>
        )}
        {w.clarify_q && (
          <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-3">
            <p className="text-xs font-semibold text-amber-900">Уточнение системы</p>
            <p className="mt-1 text-sm text-amber-900">{w.clarify_q}</p>
            {w.clarify_a && <p className="mt-1 text-sm text-graphite"><span className="text-xs text-warmgray">Ваш ответ: </span>{w.clarify_a}</p>}
          </div>
        )}
      </section>

      {w.result?.summary && (
        <section className="card mt-4 p-5">
          <p className="text-sm text-warmgray">Результат подбора ({w.intent ? intentLabel[w.intent] ?? w.intent : '—'})</p>
          <p className="mt-1 text-sm leading-relaxed text-graphite-700">{w.result.summary}</p>
        </section>
      )}

      {/* Продолжения: повторный подбор с исходными условиями; прямые переходы к найденному */}
      <div className="mt-5 flex flex-wrap gap-3">
        <Link href={`/wish?from=${w.id}`} className="btn-primary inline-flex items-center gap-2 px-5"><RefreshCcw className="h-4 w-4" aria-hidden /> Повторить подбор</Link>
        <Link href="/catalog" className="inline-flex items-center rounded-xl border border-berry px-5 py-2.5 font-medium text-berry-deep hover:bg-berry-tint">В каталог</Link>
        <Link href="/constructor" className="inline-flex items-center gap-2 rounded-xl border border-line px-5 py-2.5 font-medium text-graphite hover:bg-powder-soft"><Wand2 className="h-4 w-4 text-berry" aria-hidden /> Конструктор</Link>
      </div>
    </div>
  );
}
