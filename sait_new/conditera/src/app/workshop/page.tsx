import { redirect } from 'next/navigation';
import { buildSeoMetadata } from '@/lib/seo';
import { currentUser } from '@/lib/http';
import { hasRole } from '@/lib/rbac';
import { Workshop } from '@/components/workshop';

export const metadata = buildSeoMetadata({ title: 'Workshop', description: 'Личный раздел платформы Conditera.', path: '/workshop', robots: 'noindex' });
export const dynamic = 'force-dynamic';

export default async function WorkshopPage() {
  const user = await currentUser().catch(() => null);
  if (!user) redirect('/login?next=/workshop');
  const allowed = hasRole(user, 'conditer') || hasRole(user, 'studio') || hasRole(user, 'admin') || hasRole(user, 'super_admin');
  if (!allowed) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center">
        <h1 className="font-display text-2xl font-bold text-graphite">Мастерская кондитера</h1>
        <p className="mt-2 text-sm text-graphite-soft">
          Раздел доступен исполнителям (роль «кондитер» или «студия»). Если вы кондитер — дождитесь подтверждения роли администратором.
        </p>
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <h1 className="font-display text-3xl font-bold text-graphite">Мастерская</h1>
      <p className="mt-2 text-sm text-graphite-soft">
        Входящие заявки из конструктора (ТЗ §3.6): выберите подходящие проекты и отправьте собственное
        предложение — цена, состав, срок, доставка. Каждый исполнитель отвечает независимо.
      </p>
      <div className="mt-6">
        <Workshop />
      </div>
    </div>
  );
}
