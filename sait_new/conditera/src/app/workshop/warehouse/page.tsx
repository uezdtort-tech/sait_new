import { redirect } from 'next/navigation';
import { buildSeoMetadata } from '@/lib/seo';
import { currentUser } from '@/lib/http';
import { hasRole } from '@/lib/rbac';
import { WorkspaceShell } from '@/components/workspace/workspace-shell';
import { WarehouseManager } from '@/components/production/warehouse-manager';

export const metadata = buildSeoMetadata({ title: 'Склад и закупки', description: 'Складской учёт мастерской Conditera.', path: '/workshop/warehouse', robots: 'noindex' });
export const dynamic = 'force-dynamic';

export default async function WarehousePage() {
  const user = await currentUser().catch(() => null);
  if (!user) redirect('/login?next=/workshop/warehouse');
  const allowed = hasRole(user, 'conditer') || hasRole(user, 'studio') || hasRole(user, 'admin') || hasRole(user, 'super_admin');
  if (!allowed) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center">
        <h1 className="font-display text-2xl font-bold text-graphite">Склад и закупки</h1>
        <p className="mt-2 text-sm text-graphite-soft">Раздел доступен исполнителям (роль «кондитер» или «студия»).</p>
      </div>
    );
  }
  const space = hasRole(user, 'studio') ? 'studio' as const : 'conditer' as const;
  return (
    <WorkspaceShell space={space} roles={user.roles} userName={user.display_name}>
      <h1 className="mb-1 font-display text-xl font-bold text-graphite">Склад и закупки</h1>
      <p className="mb-4 text-sm text-graphite-soft">
        Остатки по журналу операций, резервы под заказы, потребность в закупке из производственных спецификаций.
      </p>
      <WarehouseManager />
    </WorkspaceShell>
  );
}
