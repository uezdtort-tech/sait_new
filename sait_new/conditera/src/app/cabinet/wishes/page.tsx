import Link from 'next/link';
import { currentUser } from '@/lib/http';
import { query } from '@/lib/db';
import { redirect } from 'next/navigation';
import { money } from '@/lib/money';
import { Wand2, ChevronRight } from 'lucide-react';
import { WishDeleteButton } from '@/components/wish-delete-button';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Мои желания — Conditera' };

// История желаний (ТЗ §6.3): только свои записи (user_id = текущий пользователь,
// плюс RLS rls_wishes_read_own на уровне БД). Гость истории не имеет — панель желания работает без регистрации.
export default async function CabinetWishesPage() {
  const user = await currentUser();
  if (!user) redirect('/login?next=/cabinet/wishes');

  const wishes = await query<{
    id: string; text: string; budget_minor: string | null; event_date: string | null; city: string | null;
    intent: string | null; refs: { url: string }[]; clarify_q: string | null; clarify_a: string | null; created_at: string;
  }>(
    `select id, text, budget_minor, event_date, city, intent, refs, clarify_q, clarify_a, created_at
     from public.wishes
     where user_id = $1
     order by created_at desc
     limit 50`,
    [user.id]
  );

  const intentLabel: Record<string, string> = { products: 'Готовые изделия', services: 'Услуги', mixed: 'Изделия и услуги', custom: 'Индивидуальный заказ' };

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <div className="flex items-center justify-between">
        <h1 className="font-display text-3xl font-semibold text-graphite">Мои желания</h1>
        <Link href="/wish" className="btn-primary inline-flex items-center gap-2 px-5"><Wand2 className="h-4 w-4" aria-hidden /> Новое желание</Link>
      </div>
      <p className="mt-2 text-sm text-graphite-soft">
        Каждое описание сохраняется вместе с референсами, уточнениями и результатом подбора — можно вернуться, продолжить заказ или повторить подбор с новыми условиями.
      </p>

      {wishes.length === 0 ? (
        <div className="mt-8 card p-8 text-center">
          <p className="font-semibold text-graphite">Желаний пока нет</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-graphite-soft">Опишите, что хотите получить, своими словами — платформа сама подберёт готовые изделия, услуги кондитеров или организует индивидуальный заказ.</p>
          <Link href="/wish" className="btn-primary mt-4 inline-flex px-6">Описать желание</Link>
        </div>
      ) : (
        <ul className="mt-6 space-y-3">
          {wishes.map((w) => (
            <li key={w.id}>
              <div className="card flex items-center gap-2 p-4 transition hover:border-berry/40">
                <Link href={`/cabinet/wishes/${w.id}`} className="flex min-w-0 flex-1 items-center gap-4">
                  {w.refs?.[0]?.url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={w.refs[0].url} alt="Референс желания" className="h-14 w-14 shrink-0 rounded-xl border border-line object-cover" />
                  ) : (
                    <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-berry-tint"><Wand2 className="h-6 w-6 text-berry" aria-hidden /></span>
                  )}
                  <span className="min-w-0 flex-1 block">
                    <span className="line-clamp-2 block text-sm font-medium text-graphite">{w.text}</span>
                    <span className="mt-1 block text-xs text-warmgray">
                      {new Date(w.created_at).toLocaleDateString('ru-RU')}
                      {w.intent && ` · ${intentLabel[w.intent] ?? w.intent}`}
                      {w.budget_minor ? ` · до ${money(Number(w.budget_minor))}` : ''}
                      {w.city ? ` · ${w.city}` : ''}
                      {w.event_date ? ` · ${new Date(`${w.event_date}T00:00:00Z`).toLocaleDateString('ru-RU')}` : ''}
                    </span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-warmgray" aria-hidden />
                </Link>
                <WishDeleteButton wishId={w.id} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
