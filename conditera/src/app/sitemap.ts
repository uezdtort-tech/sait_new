// sitemap.xml (SEO, ТЗ §4): публичные маршруты + живые товары из БД.
// force-dynamic: генерация на запрос, чтобы standalone-процесс с БД отдавал актуальный список.
import type { MetadataRoute } from 'next';
import { query } from '@/lib/db';
import { appBaseUrlForSeo } from '@/lib/seo';

export const dynamic = 'force-dynamic';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = appBaseUrlForSeo();
  const now = new Date();
  const staticPaths = ['', '/catalog', '/conditers', '/recipes', '/about', '/delivery', '/payment', '/loyalty', '/support', '/privacy', '/terms'];
  const entries: MetadataRoute.Sitemap = staticPaths.map((p) => ({
    url: `${base}${p || '/'}`,
    lastModified: now,
    changeFrequency: p === '' || p === '/catalog' ? 'daily' : 'weekly',
    priority: p === '' ? 1 : p === '/catalog' ? 0.9 : 0.6,
  }));
  try {
    const products = await query<{ slug: string; updated_at?: string }>(
      `select slug, updated_at from public.products where is_active = true and moderation_state = 'approved' order by updated_at desc nulls last limit 2000`
    );
    for (const p of products) {
      entries.push({ url: `${base}/product/${p.slug}`, lastModified: p.updated_at ? new Date(p.updated_at) : now, changeFrequency: 'weekly', priority: 0.8 });
    }
  } catch {
    // База недоступна при генерации — отдаём статические маршруты, это не ошибка страницы
  }
  return entries;
}
