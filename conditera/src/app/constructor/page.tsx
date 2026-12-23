import { currentUser } from '@/lib/http';
import { buildSeoMetadata } from '@/lib/seo';
import { CakeBuilder } from '@/components/cake-builder';

export const metadata = buildSeoMetadata({ title: 'Конструктор торта', description: 'Cake Builder: соберите структурированное пожелание — параметры торта, бюджет и срок. Кондитеры пришлют предложения с точной ценой и составом, вы выберете лучшее.', path: '/constructor' });
export const dynamic = 'force-dynamic';

export default async function ConstructorPage() {
  const user = await currentUser().catch(() => null);
  return (
    <div className="mx-auto max-w-6xl px-4 py-6">
      <h1 className="font-display text-3xl font-bold text-graphite">Конструктор торта</h1>
      <p className="mt-2 max-w-3xl text-sm text-graphite-soft">
        Конструктор помогает сформировать структурированное пожелание (ТЗ §3.5), а не заменяет мастера:
        выберите изделие, форму, вкусы, палитру и до пяти декоративных элементов — исполнители ответят
        собственными предложениями с ценой, составом и сроком (ТЗ §3.6). Визуализация и стоимость —
        предварительная концепция; финальная версия фиксируется только после вашего подтверждения.
      </p>
      <div className="mt-6">
        <CakeBuilder authorized={!!user} />
      </div>
    </div>
  );
}
