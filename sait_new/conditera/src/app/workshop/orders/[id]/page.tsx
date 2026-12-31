import { redirect } from 'next/navigation';
import { buildSeoMetadata } from '@/lib/seo';
import { currentUser } from '@/lib/http';
import { hasRole } from '@/lib/rbac';
import { WorkspaceShell } from '@/components/workspace/workspace-shell';
import { OrderProduction } from '@/components/production/order-production';

export const metadata = buildSeoMetadata({ title: 'Производственная карточка заказа', description: 'Рабочее место кондитера по заказу.', path: '/workshop/orders', robots: 'noindex' });
export const dynamic = 'force-dynamic';

export default async function OrderProductionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await currentUser().catch(() => null);
  if (!user) redirect(`/login?next=/workshop/orders/${id}`);
  const allowed = hasRole(user, 'conditer') || hasRole(user, 'studio') || hasRole(user, 'admin') || hasRole(user, 'super_admin');
  if (!allowed) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center">
        <h1 className="font-display text-2xl font-bold text-graphite">Производственная карточка</h1>
        <p className="mt-2 text-sm text-graphite-soft">Раздел доступен исполнителям (роль «кондитер» или «студия»).</p>
      </div>
    );
  }
  const space = hasRole(user, 'studio') ? 'studio' as const : 'conditer' as const;
  return (
    <WorkspaceShell space={space} roles={user.roles} userName={user.display_name}>
      <h1 className="mb-1 font-display text-xl font-bold text-graphite">Производственная карточка заказа</h1>
      <p className="mb-4 text-sm text-graphite-soft">
        Спецификация, материалы и резервы, себестоимость, этапы с фактическим расходом, замены, готовность и передача.
      </p>
      <OrderProduction orderId={id} />
    </WorkspaceShell>
  );
}
