// robots.txt (SEO, ТЗ §4): служебные и личные маршруты закрыты от обхода,
// карта сайта — /sitemap.xml.
import type { MetadataRoute } from 'next';
import { appBaseUrlForSeo } from '@/lib/seo';

export const dynamic = 'force-dynamic';

export default function robots(): MetadataRoute.Robots {
  const base = appBaseUrlForSeo();
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: ['/api/', '/cabinet', '/conditer/', '/checkout', '/payment', '/reset', '/forgot'],
      },
    ],
    sitemap: `${base}/sitemap.xml`,
  };
}
