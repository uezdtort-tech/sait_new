import { queryOne } from '@/lib/db';
import { buildSeoMetadata } from '@/lib/seo';
import { currentUser } from '@/lib/http';
import { WishIntake } from '@/components/wish-intake';

export const dynamic = 'force-dynamic';
export const metadata = buildSeoMetadata({ title: 'Опишите желание', description: 'Опишите, что хотите получить, своими словами — Conditera подберёт готовые изделия, услуги кондитеров или организует индивидуальный заказ через конструктор.', path: '/wish' });

// Панель желания: единая точка входа для потребности покупателя (§1–§2).
// Поддерживает предзаполнение из главного экрана: ?text= и опциональные детали
// мини-панели HeroWish (?budget=, ?date=YYYY-MM-DD, ?city=) — данные передаются
// в полную панель через тот же механизм предзаполнения, что и история желаний.
type WishSearchParams = { text?: string; from?: string; budget?: string; date?: string; city?: string };

export default async function WishPage({ searchParams }: { searchParams: Promise<WishSearchParams> }) {
  const sp = await searchParams;
  const user = await currentUser().catch(() => null);
  const profile = user
    ? await queryOne<{ city: string | null }>(`select city from public.profiles where id = $1`, [user.id])
    : null;

  // Предзаполнение из мини-панели первого экрана (только валидные значения, refs пуст)
  const queryBudget = sp.budget && /^\d{1,7}$/.test(sp.budget.replace(/\s/g, '')) ? sp.budget.replace(/\s/g, '') : '';
  const queryDate = sp.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? sp.date : '';
  const queryCity = sp.city ? sp.city.trim().slice(0, 60) : '';
  let initialWish: { text: string; budget: string; event_date: string; city: string; refs: { url: string }[] } | null = null;
  if ((sp.text || queryBudget || queryDate || queryCity) && !sp.from) {
    initialWish = { text: (sp.text ?? '').slice(0, 300), budget: queryBudget, event_date: queryDate, city: queryCity, refs: [] };
  }

  // История желаний (ТЗ §6.3): повторный подбор со своими исходными условиями (?from=<wishId>)
  let fromWish: { text: string; budget: string; event_date: string; city: string; refs: { url: string }[] } | null = null;
  if (user && sp.from && /^[0-9a-f-]{36}$/i.test(sp.from)) {
    const row = await queryOne<{ text: string; budget_minor: string | null; event_date: string | null; city: string | null; refs: { url: string }[] }>(
      `select text, budget_minor, event_date, city, refs from public.wishes where id = $1 and user_id = $2`,
      [sp.from, user.id]
    );
    if (row) {
      fromWish = {
        text: row.text,
        budget: row.budget_minor ? String(Number(row.budget_minor) / 100) : '',
        // node-pg возвращает DATE как JS Date — приводим к строке YYYY-MM-DD для input[type=date]
        event_date: row.event_date ? new Date(row.event_date).toISOString().slice(0, 10) : '',
        city: row.city ?? '',
        refs: row.refs ?? [],
      };
    }
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-6">
      {/* h1 на уровне страницы: WishIntake — компонент подбора, заголовок несёт SEO и структурную роль (§7) */}
      <h1 className="mb-4 text-2xl font-bold text-graphite">Опишите желание</h1>
      <WishIntake
        defaultCity={profile?.city ?? null}
        authorized={Boolean(user)}
        initialText={(sp.text ?? '').slice(0, 300)}
        initialWish={fromWish ?? initialWish}
      />
    </div>
  );
}
