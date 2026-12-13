import { query } from '@/lib/db';
import { SiteHeader } from '@/components/site-header';
import { SiteFooter } from '@/components/site-footer';
import { currentUser } from '@/lib/http';
import type { Metadata } from 'next';
import { Providers } from '@/components/providers';
import './globals.css';

export const metadata: Metadata = {
  title: {
    default: 'Conditera — всё сладкое для вашего праздника',
    template: '%s | Conditera',
  },
  description: 'Маркетплейс авторских десертов и тортов: кондитеры, сладкие столы, услуги праздника, рецепты. Прямой расчёт с исполнителем.',
};

export const dynamic = 'force-dynamic';

type MenuItem = { slug: string; title: string; path: string; location: string; sort_order: number };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [menuItems, user] = await Promise.all([
    query<MenuItem>(
      `select slug, title, path, location, sort_order from public.menu_items where is_visible = true order by sort_order`
    ).catch(() => [] as MenuItem[]),
    currentUser().catch(() => null),
  ]);

  const header = menuItems.filter((m) => m.location === 'header');
  const footer = menuItems.filter((m) => m.location === 'footer');

  return (
    <html lang="ru" suppressHydrationWarning>
      <body className="min-h-screen flex flex-col bg-cream-50 text-graphite-800 antialiased">
        <Providers>
          <SiteHeader items={header} user={user ? { name: user.display_name, roles: user.roles, activeRole: user.active_role_context } : null} />
          <main className="flex-1 w-full">{children}</main>
          <SiteFooter items={footer} />
        </Providers>
      </body>
    </html>
  );
}
