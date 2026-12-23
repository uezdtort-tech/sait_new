import { query } from '@/lib/db';
import { SiteHeader } from '@/components/site-header';
import { SiteFooter } from '@/components/site-footer';
import { currentUser } from '@/lib/http';
import { SITE_NAME, SITE_DESCRIPTION, appBaseUrlForSeo, absoluteUrl, jsonLdScript } from '@/lib/seo';
import type { Metadata } from 'next';
import { Providers } from '@/components/providers';
import { Analytics } from '@/components/analytics';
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

// Единая SEO-база (ТЗ §6): metadataBase резолвит относительные OG-URL;
// canonical и OG отдельных страниц собираются через buildSeoMetadata из lib/seo.
export const metadata: Metadata = {
  metadataBase: new URL(appBaseUrlForSeo()),
  title: {
    default: 'Conditera — торты, которые создают настроение',
    template: '%s | Conditera',
  },
  description: SITE_DESCRIPTION,
  openGraph: {
    type: 'website',
    siteName: SITE_NAME,
    locale: 'ru_RU',
    description: SITE_DESCRIPTION,
    images: [{ url: '/og-default.png', width: 1200, height: 630, alt: 'Conditera — платформа «Уездный кондитер»' }],
  },
  twitter: {
    card: 'summary_large_image',
    description: SITE_DESCRIPTION,
    images: ['/og-default.png'],
  },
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
        {/* Structured data (ТЗ §9): только подтверждённые факты о платформе — без адресов и телефонов,
            которых нет в проекте. SearchAction отражает реальный поиск по каталогу. */}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={jsonLdScript({
            '@context': 'https://schema.org',
            '@graph': [
              {
                '@type': 'Organization',
                name: SITE_NAME,
                url: appBaseUrlForSeo(),
                logo: { '@type': 'ImageObject', url: absoluteUrl('/og-default.png'), width: 1200, height: 630 },
                description: SITE_DESCRIPTION,
              },
              {
                '@type': 'WebSite',
                name: SITE_NAME,
                url: appBaseUrlForSeo(),
                inLanguage: 'ru-RU',
                potentialAction: {
                  '@type': 'SearchAction',
                  target: { '@type': 'EntryPoint', urlTemplate: `${appBaseUrlForSeo()}/catalog?q={search_term_string}` },
                  'query-input': 'required name=search_term_string',
                },
              },
            ],
          })}
        />
      </head>
      <body className="min-h-screen flex flex-col bg-milk text-graphite antialiased">
        <Providers>
          <SiteHeader items={header} user={user ? { name: user.display_name, roles: user.roles, activeRole: user.active_role_context } : null} />
          <main className="flex-1 w-full">{children}</main>
          <SiteFooter items={footer} />
        </Providers>
        <Analytics />
      </body>
    </html>
  );
}
