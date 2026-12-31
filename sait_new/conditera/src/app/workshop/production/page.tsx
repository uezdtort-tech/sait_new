import { redirect } from 'next/navigation';
import { buildSeoMetadata } from '@/lib/seo';
import { currentUser } from '@/lib/http';
import { hasRole } from '@/lib/rbac';
import { WorkspaceShell } from '@/components/workspace/workspace-shell';
import { ProductionPlan } from '@/components/production/production-plan';

export const metadata = buildSeoMetadata({ title: 'Производственный план', description: 'План производства мастерской Conditera.', path: '/workshop/production', robots: 'noindex' });
export const dynamic = 'force-dynamic';

export default async function ProductionPlanPage() {
  const user = await currentUser().catch(() => null);
  if (!user) redirect('/login?next=/workshop/production');
  const allowed = hasRole(user, 'conditer') || hasRole(user, 'studio') || hasRole(user, 'admin') || hasRole(user, 'super_admin');
  if (!allowed) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center">
        <h1 className="font-display text-2xl font-bold text-graphite">Производственный план</h1>
        <p className="mt-2 text-sm text-graphite-soft">Раздел доступен исполнителям (роль «кондитер» или «студия»).</p>
      </div>
    );
  }
  const space = hasRole(user, 'studio') ? 'studio' as const : 'conditer' as const;
  return (
    <WorkspaceShell space={space} roles={user.roles} userName={user.display_name}>
      <h1 className="mb-1 font-display text-xl font-bold text-graphite">Производственный план</h1>
      <p className="mb-4 text-sm text-graphite-soft">
        Очередь принятых заказов, календарь производства, исполнители и позиции, ожидающие закупки.
      </p>
      <ProductionPlan />
    </WorkspaceShell>
  );
}
