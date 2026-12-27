import { redirect } from 'next/navigation';
import { buildSeoMetadata } from '@/lib/seo';
import { currentUser } from '@/lib/http';
import { can } from '@/lib/rbac';
import { AdminPanel } from '@/components/admin-panel';
import { WorkspaceShell } from '@/components/workspace/workspace-shell';

export const metadata = buildSeoMetadata({ title: 'Admin', description: 'Личный раздел платформы Conditera.', path: '/admin', robots: 'noindex' });
export const dynamic = 'force-dynamic';

export default async function AdminPage() {
  const user = await currentUser().catch(() => null);
  if (!user) redirect('/login?next=/admin');
  if (!can(user, 'admin.panel')) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center">
        <h1 className="font-display text-2xl font-bold text-graphite">Админ-панель</h1>
        <p className="mt-2 text-sm text-graphite-soft">Раздел доступен только администраторам платформы.</p>
      </div>
    );
  }
  return (
    <WorkspaceShell space="admin" roles={user.roles} userName={user.display_name}>
      <h1 className="mb-2 font-serif text-2xl text-graphite">Админ-панель</h1>
      <p className="mb-4 text-sm text-graphite-soft">
        Пользователи и роли (назначение — только администратор, с записью в аудит), словарь конструктора,
        модерация каталога и журнал действий платформы.
      </p>
      <AdminPanel />
    </WorkspaceShell>
  );
}
