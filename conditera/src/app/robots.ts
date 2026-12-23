// robots.txt (SEO, ТЗ §4): открыты все публичные страницы (каталог, товары, услуги,
// публичные профили кондитеров /conditer/, рецепты, информационные разделы).
// Закрыты от обхода только личные и служебные маршруты. robots.txt — не средство
// защиты данных: приватные маршруты защищены авторизацией и серверными проверками.
// База — APP_URL окружения: в production URL sitemap не может быть localhost.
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
        disallow: [
          '/api/',
          '/cabinet',       // личный кабинет и всё внутри (желания, избранное, профиль)
          '/checkout',      // оформление заказа
          '/login',
          '/register',
          '/forgot',
          '/reset',
          '/my-projects',   // личные проекты конструктора
          '/workshop',      // рабочее место кондитера
          '/admin',
          '/assistant',
        ],
      },
    ],
    sitemap: `${base}/sitemap.xml`,
  };
}
