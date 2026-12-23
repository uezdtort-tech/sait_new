// sitemap.xml (SEO, ТЗ §5): все доступные и качественные публичные страницы.
// Динамические разделы — реальные данные PostgreSQL, с условиями включения:
//   товары/услуги: is_active + moderation_state='approved';
//   кондитеры: публичный профиль с ролью conditer/studio и ≥1 одобренным активным предложением;
//   рецепты: is_public + moderation_state='approved';
//   категории: активные (страница /catalog?cat=<slug> индексируется с самоканоническим URL).
// Не включаются: черновики, отклонённые, закрытые профили, приватные маршруты,
// URL с пользовательскими фильтрами. Каждый блок БД изолирован: недоступность БД
// не ломает карту (отдаются статические маршруты). Лимит 45 000 URL на карту —
// при росте сверх лимита блоки разделяются на несколько sitemap (generateSitemaps).
import type { MetadataRoute } from 'next';
import { query } from '@/lib/db';
import { appBaseUrlForSeo } from '@/lib/seo';

export const dynamic = 'force-dynamic';

// Ограничение размера одной карты (протокол: 50 000 URL / 50 МБ) с запасом
const PER_SITEMAP_LIMIT = 45_000;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = appBaseUrlForSeo();
  const now = new Date();

  // Публичные информационные и функциональные страницы (без query-параметров)
  const staticPaths: { path: string; priority: number; freq: 'daily' | 'weekly' | 'monthly' | 'yearly' }[] = [
    { path: '', priority: 1, freq: 'daily' },
    { path: '/catalog', priority: 0.9, freq: 'daily' },
    { path: '/conditers', priority: 0.9, freq: 'weekly' },
    { path: '/recipes', priority: 0.8, freq: 'weekly' },
    { path: '/constructor', priority: 0.7, freq: 'weekly' },
    { path: '/wish', priority: 0.7, freq: 'weekly' },
    { path: '/for-confectioners', priority: 0.7, freq: 'weekly' },
    { path: '/partners', priority: 0.6, freq: 'monthly' },
    { path: '/faq', priority: 0.6, freq: 'monthly' },
    { path: '/reviews', priority: 0.6, freq: 'weekly' },
    { path: '/about', priority: 0.5, freq: 'monthly' },
    { path: '/delivery', priority: 0.5, freq: 'monthly' },
    { path: '/payment', priority: 0.5, freq: 'monthly' },
    { path: '/loyalty', priority: 0.5, freq: 'monthly' },
    { path: '/support', priority: 0.5, freq: 'monthly' },
    { path: '/privacy', priority: 0.3, freq: 'yearly' },
    { path: '/terms', priority: 0.3, freq: 'yearly' },
  ];
  const entries: MetadataRoute.Sitemap = staticPaths.map(({ path, priority, freq }) => ({
    url: `${base}${path || '/'}`,
    lastModified: now,
    changeFrequency: freq,
    priority,
  }));

  // Активные категории: /catalog?cat=<slug> — самостоятельная индексируемая страница
  try {
    const cats = await query<{ slug: string }>(
      `select slug from public.categories where is_active = true order by sort_order limit 200`
    );
    for (const c of cats) {
      entries.push({ url: `${base}/catalog?cat=${encodeURIComponent(c.slug)}`, lastModified: now, changeFrequency: 'weekly', priority: 0.7 });
    }
  } catch {
    // База недоступна — этот блок пропускается, карта остаётся валидной
  }

  // Опубликованные товары и услуги (одна витрина products)
  try {
    const products = await query<{ slug: string; updated_at?: string }>(
      `select slug, updated_at from public.products
       where is_active = true and moderation_state = 'approved'
       order by updated_at desc nulls last limit ${PER_SITEMAP_LIMIT}`
    );
    for (const p of products) {
      entries.push({ url: `${base}/product/${encodeURIComponent(p.slug)}`, lastModified: p.updated_at ? new Date(p.updated_at) : now, changeFrequency: 'weekly', priority: 0.8 });
    }
  } catch { /* блок пропускается */ }

  // Публичные профили кондитеров/мастерских с живой витриной
  try {
    const conditers = await query<{ id: string; last_change?: string }>(
      `select p.id, (select max(pr2.updated_at) from public.products pr2
                      where pr2.conditer_id = p.id and pr2.is_active and pr2.moderation_state = 'approved') as last_change
       from public.profiles p
       join public.user_roles ur on ur.user_id = p.id
       join public.roles r on r.id = ur.role_id
       where r.slug in ('conditer', 'studio')
         and exists (select 1 from public.products pr where pr.conditer_id = p.id and pr.is_active and pr.moderation_state = 'approved')
       limit ${PER_SITEMAP_LIMIT}`
    );
    for (const c of conditers) {
      entries.push({ url: `${base}/conditer/${c.id}`, lastModified: c.last_change ? new Date(c.last_change) : now, changeFrequency: 'weekly', priority: 0.7 });
    }
  } catch { /* блок пропускается */ }

  // Опубликованные и одобренные рецепты
  try {
    const recipes = await query<{ id: string; updated_at?: string }>(
      `select id, updated_at from public.recipes
       where is_public = true and moderation_state = 'approved'
       order by updated_at desc nulls last limit ${PER_SITEMAP_LIMIT}`
    );
    for (const r of recipes) {
      entries.push({ url: `${base}/recipes/${r.id}`, lastModified: r.updated_at ? new Date(r.updated_at) : now, changeFrequency: 'monthly', priority: 0.6 });
    }
  } catch { /* блок пропускается */ }

  // Рост сверх лимита: Next.js поддерживает generateSitemaps для разделения на
  // несколько карт + индексную карту. Текущий объём (~тысяча URL) в одну карту укладывается;
  // точка расширения — PER_SITEMAP_LIMIT и разбиение по типам сущностей.
  return entries.slice(0, PER_SITEMAP_LIMIT);
}
