import Link from 'next/link';
import { absoluteUrl, jsonLdScript } from '@/lib/seo';

export type Crumb = { label: string; href?: string };

// Хлебные крошки (ТЗ §10 + §9): видимая навигация для пользователя и
// BreadcrumbList JSON-LD для поисковых систем — одним компонентом.
// Последний элемент (текущая страница) не является ссылкой.
export function Breadcrumbs({ items }: { items: Crumb[] }) {
  const visible = items.filter((i) => i.label);
  return (
    <>
      <nav aria-label="Хлебные крошки" className="text-sm text-warmgray">
        {visible.map((c, i) => (
          <span key={i}>
            {i > 0 && <span aria-hidden> › </span>}
            {c.href && i < visible.length - 1 ? (
              <Link href={c.href} className="hover:text-berry">{c.label}</Link>
            ) : (
              <span aria-current={i === visible.length - 1 ? 'page' : undefined}>{c.label}</span>
            )}
          </span>
        ))}
      </nav>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={jsonLdScript({
          '@context': 'https://schema.org',
          '@type': 'BreadcrumbList',
          itemListElement: visible.map((c, i) => ({
            '@type': 'ListItem',
            position: i + 1,
            name: c.label,
            item: c.href ? absoluteUrl(c.href) : undefined,
          })),
        })}
      />
    </>
  );
}
