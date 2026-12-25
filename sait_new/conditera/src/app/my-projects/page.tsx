import { redirect } from 'next/navigation';
import { buildSeoMetadata } from '@/lib/seo';
import { currentUser } from '@/lib/http';
import { MyProjects } from '@/components/my-projects';

export const metadata = buildSeoMetadata({ title: 'My-projects', description: 'Личный раздел платформы Conditera.', path: '/my-projects', robots: 'noindex' });
export const dynamic = 'force-dynamic';

export default async function MyProjectsPage() {
  const user = await currentUser().catch(() => null);
  if (!user) redirect('/login?next=/my-projects');
  return (
    <div className="mx-auto max-w-4xl px-4 py-6">
      <h1 className="font-display text-3xl font-bold text-graphite">Мои проекты</h1>
      <p className="mt-2 text-sm text-graphite-soft">
        Структурированные пожелания из конструктора и предложения исполнителей. Принятое предложение
        фиксируется как коммерческий snapshot (цена, состав, срок) и создаёт заказ.
      </p>
      <div className="mt-6">
        <MyProjects />
      </div>
    </div>
  );
}
