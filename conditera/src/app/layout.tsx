import { query } from '@/lib/db';
import { SiteHeader } from '@/components/site-header';
import { SiteFooter } from '@/components/site-footer';
import { currentUser } from '@/lib/http';
import type { Metadata } from 'next';
import { Providers } from '@/components/providers';
import { Playfair_Display, Manrope } from 'next/font/google';
import './globals.css';

// Шрифты референса: антиква для заголовков и логотипа, гротеск для текста (self-hosted на сборке)
const playfair = Playfair_Display({
  subsets: ['cyrillic', 'latin'],
  weight: ['500', '600', '700'],
  variable: '--font-playfair',
  display: 'swap',
});
const manrope = Manrope({
  subsets: ['cyrillic', 'latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-manrope',
  display: 'swap',
});

export const metadata: Metadata = {
  title: {
    default: 'Conditera — торты, которые создают настроение',
    template: '%s | Conditera',
  },
  description: 'Авторские десерты от лучших кондитеров: торты, капкейки, десерты и услуги праздника. Прямой расчёт с исполнителем.',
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
    <html lang="ru" suppressHydrationWarning className={`${playfair.variable} ${manrope.variable}`}>
      <head>
        {/* Цветовая схема без вспышки: применяется до первой отрисовки (localStorage → data-scheme) */}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var s=localStorage.getItem('conditera-scheme');if(s&&['berry','caramel','mint','lavender','cocoa'].indexOf(s)>=0)document.documentElement.dataset.scheme=s;}catch(e){}`,
          }}
        />
      </head>
      <body className="min-h-screen flex flex-col bg-milk text-graphite antialiased">
        <Providers>
          <SiteHeader items={header} user={user ? { name: user.display_name, roles: user.roles, activeRole: user.active_role_context } : null} />
          <main className="flex-1 w-full">{children}</main>
          <SiteFooter items={footer} />
        </Providers>
      </body>
    </html>
  );
}
