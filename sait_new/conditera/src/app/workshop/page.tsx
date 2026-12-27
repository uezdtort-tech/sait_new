import { redirect } from 'next/navigation';
import { buildSeoMetadata } from '@/lib/seo';
import { currentUser } from '@/lib/http';
import { hasRole } from '@/lib/rbac';
import { Workshop } from '@/components/workshop';
import { WorkspaceShell } from '@/components/workspace/workspace-shell';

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
  const space = hasRole(user, 'studio') ? 'studio' as const : 'conditer' as const;
  return (
    <WorkspaceShell
      space={space}
      roles={user.roles}
      userName={user.display_name}
      extraItems={[{ href: `/conditer/${user.id}`, label: 'Витрина и портфолио', icon: 'storefront' as const }]}
    >
      <p className="mb-4 text-sm text-graphite-soft">
        Входящие заявки из конструктора (ТЗ §3.6): выберите подходящие проекты и отправьте собственное
        предложение — цена, состав, срок, доставка. Каждый исполнитель отвечает независимо.
      </p>
      <Workshop />
    </WorkspaceShell>
  );
}
