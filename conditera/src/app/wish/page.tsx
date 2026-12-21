import { queryOne } from '@/lib/db';
import { currentUser } from '@/lib/http';
import { WishIntake } from '@/components/wish-intake';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Опишите желание' };

// Панель желания: единая точка входа для потребности покупателя (§1–§2).
// Поддерживает предзаполнение описания из главного экрана (?text=).
type WishSearchParams = { text?: string };

export default async function WishPage({ searchParams }: { searchParams: Promise<WishSearchParams> }) {
  const sp = await searchParams;
  const user = await currentUser().catch(() => null);
  const profile = user
    ? await queryOne<{ city: string | null }>(`select city from public.profiles where id = $1`, [user.id])
    : null;

  return (
    <div className="mx-auto max-w-4xl px-4 py-6">
      <WishIntake defaultCity={profile?.city ?? null} authorized={Boolean(user)} initialText={(sp.text ?? '').slice(0, 300)} />
    </div>
  );
}
