import { currentUser } from '@/lib/http';
import { buildSeoMetadata } from '@/lib/seo';
import { query } from '@/lib/db';
import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';
export const metadata = buildSeoMetadata({ title: 'Бонусная программа', description: 'Бонусная программа Conditera: бонусы покупателям за заказы и подтверждённые отзывы, выгоды при повторных обращениях к кондитерам платформы.', path: '/loyalty' });

export default async function LoyaltyPage() {
  const user = await currentUser();
  if (!user) redirect('/login?next=/loyalty');

  const account = await query<{ points: string }>(`select points from public.loyalty_accounts where user_id = $1`, [user.id]);
  const transactions = await query<{ delta: number; reason: string; created_at: string }>(
    `select delta, reason, created_at from public.loyalty_transactions where account_id = $1 order by created_at desc limit 20`,
    [user.id]
  );

  return (
    <div className="mx-auto max-w-3xl px-4 py-6">
      <h1 className="text-2xl font-bold text-graphite">Бонусная программа</h1>
      <div className="mt-6 rounded-2xl border border-line bg-gradient-to-br from-berry-tint to-card p-6">
        <p className="text-sm text-graphite-soft">Ваш баланс</p>
        <p className="text-4xl font-bold text-berry">{account[0]?.points ?? 0} баллов</p>
        <p className="mt-2 text-sm text-graphite-soft">Баллы начисляются за регистрацию и оплаченные заказы; списываются у партнёров платформы по их правилам.</p>
      </div>
      <h2 className="mt-8 text-lg font-semibold text-graphite">История операций</h2>
      {transactions.length === 0 ? (
        <p className="mt-3 text-sm text-warmgray">Операций пока нет.</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {transactions.map((t, i) => (
            <li key={i} className="flex items-center justify-between rounded-xl border border-line bg-card p-3 text-sm">
              <span className="text-graphite-700">{t.reason}</span>
              <span className={t.delta > 0 ? 'font-semibold text-emerald-600' : 'font-semibold text-red-600'}>
                {t.delta > 0 ? '+' : ''}{t.delta}
              </span>
              <span className="text-xs text-warmgray">{new Date(t.created_at).toLocaleString('ru-RU')}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
