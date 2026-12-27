import { query } from '@/lib/db';
import { SiteHeader } from '@/components/site-header';
import { SiteFooter } from '@/components/site-footer';
import { DrawerHost } from '@/components/drawer-host';
import { BottomNav } from '@/components/bottom-nav';
import { currentUser } from '@/lib/http';
import { SITE_NAME, SITE_DESCRIPTION, appBaseUrlForSeo, absoluteUrl, jsonLdScript } from '@/lib/seo';
import type { Metadata } from 'next';
import { Providers } from '@/components/providers';
import { Analytics } from '@/components/analytics';
import { Playfair_Display, Geist, Geist_Mono } from 'next/font/google';
import './globals.css';

// Шрифты (ТЗ §4.2): Geist — интерфейсный текст, Geist Mono — цены и числовые показатели,
// антиква (Playfair Display) — заголовки и логотип до подключения фирменных файлов
// Brokgauz & Efron (файлы в проект не переданы; подключение = положить woff2 в public/fonts
// и заменить var(--font-serif) в globals.css). Self-hosted на сборке через next/font.
// Triod Postnaja Medium — акцентный шрифт: файлы не переданы, отдельное подключение
// ОТСУТСТВУЕТ (честное состояние); акцентные надписи пока набраны Playfair Display
// и ягодным цветом (var(--font-serif)). Не выдавать фолбэк за фирменный шрифт.
const playfair = Playfair_Display({
  subsets: ['cyrillic', 'latin'],
  weight: ['500', '600', '700'],
  variable: '--font-playfair',
  display: 'swap',
});
const geist = Geist({
  subsets: ['cyrillic', 'latin'],
  variable: '--font-geist',
  display: 'swap',
});
const geistMono = Geist_Mono({
  subsets: ['cyrillic', 'latin'],
  variable: '--font-geist-mono',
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
  const [menuItems, user, categories] = await Promise.all([
    query<MenuItem>(
      `select slug, title, path, location, sort_order from public.menu_items where is_visible = true order by sort_order`
    ).catch(() => [] as MenuItem[]),
    currentUser().catch(() => null),
    // Категории для Dropdown «Каталог» и навигационного Drawer (реальные, из БД)
    query<{ slug: string; title: string }>(
      `select slug, title from public.categories where is_active = true and parent_id is null order by sort_order limit 12`
    ).catch(() => [] as { slug: string; title: string }[]),
  ]);

  const header = menuItems.filter((m) => m.location === 'header');
  const footer = menuItems.filter((m) => m.location === 'footer');
  // Разделы «Информация» для навигационного Drawer — из тех же menu_items
  const INFO_SLUGS = ['menu-delivery', 'menu-payment', 'menu-support', 'menu-faq', 'menu-recipes', 'menu-loyalty'];
  const infoItems = header.filter((m) => INFO_SLUGS.includes(m.slug)).map((m) => ({ slug: m.slug, title: m.title, path: m.path }));

  return (
    <html lang="ru" suppressHydrationWarning className={`${playfair.variable} ${geist.variable} ${geistMono.variable}`}>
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
          <div className="flex w-full min-w-0 flex-col">
            <SiteHeader
              items={header}
              user={user ? { name: user.display_name, roles: user.roles, activeRole: user.active_role_context } : null}
              categories={categories}
              infoItems={infoItems}
            />
            {/* main непрозрачный на общем фоне страницы (var(--page-bg), управляется
                контроллером прокрутки) и z-выше футера: футер sticky bottom-0 «выезжает»
                из-под страницы при прокрутке (раскрытие, референс Habitat) */}
            <main className="page-bg relative z-10 flex-1 w-full pb-16 md:pb-0">{children}</main>
            <SiteFooter items={footer} />
          </div>
          <BottomNav />
          {/* Единая система выдвижных панелей: навигация, профиль, корзина, фильтры */}
          <DrawerHost
            user={user ? { name: user.display_name, roles: user.roles } : null}
            categories={categories}
            infoItems={infoItems}
          />
        </Providers>
        <Analytics />
      </body>
    </html>
  );
}
