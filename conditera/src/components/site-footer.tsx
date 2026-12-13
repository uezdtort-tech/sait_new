import Link from 'next/link';

export type FooterItem = { slug: string; title: string; path: string };

export function SiteFooter({ items }: { items: FooterItem[] }) {
  return (
    <footer className="mt-auto border-t border-cream-300 bg-cream-100">
      <div className="mx-auto grid max-w-6xl gap-6 px-4 py-8 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <p className="text-sm font-semibold text-graphite-800">Уездный кондитер</p>
          <p className="mt-2 text-sm text-graphite-600">
            Маркетплейс: всё сладкое для вашего праздника. Прямой расчёт с исполнителем, подтверждение оплаты обеими сторонами.
          </p>
        </div>
        <nav aria-label="Навигация подвала" className="lg:col-span-2">
          <ul className="grid grid-cols-2 gap-2 text-sm text-graphite-600 sm:grid-cols-3">
            {items.map((i) => (
              <li key={i.slug}>
                <Link className="hover:text-berry-600" href={i.path}>{i.title}</Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="text-sm text-graphite-600">
          <p className="font-semibold text-graphite-800">Поддержка</p>
          <p className="mt-2">Чат поддержки: ежедневно 9:00–21:00</p>
          <p>conditera.ru — рабочая среда разработки</p>
        </div>
      </div>
    </footer>
  );
}
