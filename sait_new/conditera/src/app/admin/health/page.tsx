import { redirect } from 'next/navigation';
import { buildSeoMetadata } from '@/lib/seo';
import { currentUser } from '@/lib/http';
import { can } from '@/lib/rbac';
import { AdminHealthCenter } from '@/components/admin-health-center';

export const metadata = buildSeoMetadata({ title: 'Центр качества и развития', description: 'Технический самоконтроль, согласованность и развитие платформы Conditera.', path: '/admin/health', robots: 'noindex' });
export const dynamic = 'force-dynamic';

export default async function AdminHealthPage() {
  const user = await currentUser().catch(() => null);
  if (!user) redirect('/login?next=/admin/health');
  if (!can(user, 'admin.panel')) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center">
        <h1 className="font-display text-2xl font-bold text-graphite">Центр качества и развития</h1>
        <p className="mt-2 text-sm text-graphite-soft">Раздел доступен только администраторам платформы.</p>
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-6xl px-4 py-6">
      <h1 className="font-display text-3xl font-bold text-graphite">Центр качества и развития</h1>
      <p className="mt-2 text-sm text-graphite-soft">
        Технический самоконтроль, согласованность UI/API/БД, пользовательские сценарии, безопасность и очередь
        исправлений. Все результаты — фактические данные реальных проверок; решения о деньгах и статусах
        принимает только серверная бизнес-логика.
      </p>
      <div className="mt-6">
        <AdminHealthCenter />
      </div>
    </div>
  );
}
