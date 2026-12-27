import Link from 'next/link';
import type { LucideIcon } from 'lucide-react';

/*
  List Group (ТЗ §4.6): логичная группировка ссылок внутри Drawer, Dropdown и футера.
  Не является самостоятельной навигационной системой — только группировка.
*/
export type ListGroupItem = { href: string; label: string; icon?: LucideIcon; hint?: string };

export function ListGroup({ title, items, onNavigate, variant = 'drawer' }: {
  title?: string;
  items: ListGroupItem[];
  onNavigate?: () => void;
  variant?: 'drawer' | 'footer';
}) {
  return (
    <section className={variant === 'drawer' ? 'mb-5' : 'mb-4'}>
      {title && (
        <h3 className="mb-1.5 px-1 text-[11px] font-bold uppercase tracking-wider text-graphite-soft">{title}</h3>
      )}
      <ul className="flex flex-col gap-0.5">
        {items.map((it) => (
          <li key={it.href}>
            <Link
              href={it.href}
              onClick={onNavigate}
              className={`flex items-center gap-2.5 rounded-xl px-3 text-sm font-medium text-graphite transition hover:bg-powder-soft hover:text-berry focus-visible:outline-berry ${
                variant === 'drawer' ? 'h-[var(--nav-item-h)]' : 'py-1'
              }`}
            >
              {it.icon && <it.icon className="size-4.5 shrink-0 text-berry" aria-hidden />}
              <span className="min-w-0 flex-1 truncate">{it.label}</span>
              {it.hint && <span className="text-xs text-graphite-soft">{it.hint}</span>}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
