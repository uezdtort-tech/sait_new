// Единая SEO-система Conditera (ТЗ §6): базовый URL, metadataBase, canonical,
// Open Graph, Twitter, robots. Каждая страница собирает метаданные через buildSeoMetadata,
// чтобы canonical не разъезжался и localhost не попадал в production-метаданные.
import type { Metadata } from 'next';

export const SITE_NAME = 'Conditera';
export const SITE_TITLE_DEFAULT = 'Conditera — торты, которые создают настроение';
export const SITE_DESCRIPTION = 'Платформа «Уездный кондитер»: опишите желание своими словами — подберём готовые изделия, услуги кондитеров или организуем индивидуальный заказ. Прямой расчёт с исполнителем.';

// База для canonical/OG/sitemap: APP_URL задаётся окружением в production
// (например https://conditera.ru); в dev/preview — локальный адрес.
// ВАЖНО (Turbopack): APP_URL инлайнится при npm run build — задавать его на этапе сборки
// production-версии (см. отчёт §6: APP_URL=https://conditera.ru npm run build).
export function appBaseUrlForSeo(): string {
  return (process.env.APP_URL ?? 'http://127.0.0.1:3000').replace(/\/$/, '');
}

export function absoluteUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const base = appBaseUrlForSeo();
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

// Ограничение длины description: поисковики обрезают длинные сниппеты
export function truncateDescription(s: string, max = 220): string {
  const clean = s.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return `${cut.slice(0, lastSpace > max * 0.6 ? lastSpace : max)}…`;
}

type SeoInput = {
  title: string;
  description: string;
  /** canonical-путь (без query-мусора). Для фильтров передавайте нормализованный URL. */
  path: string;
  /** изображение для соцсетей: абсолютный URL или путь от корня сайта */
  image?: string | null;
  /** noindex для приватных/служебных страниц (robots.txt их также закрывает от обхода) */
  robots?: 'index' | 'noindex';
};

// Единый построитель Metadata: canonical → свой URL, OG/Twitter → тот же title/description/image.
// Template '%s | Conditera' из layout добавляет бренд — здесь он не дублируется.
export function buildSeoMetadata({ title, description, path, image, robots = 'index' }: SeoInput): Metadata {
  const canonical = absoluteUrl(path);
  const ogImage = image ? absoluteUrl(image) : absoluteUrl('/og-default.png');
  const base: Metadata = {
    title,
    description: truncateDescription(description),
    alternates: { canonical },
    openGraph: {
      type: 'website',
      siteName: SITE_NAME,
      locale: 'ru_RU',
      title,
      description: truncateDescription(description),
      url: canonical,
      images: [{ url: ogImage }],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description: truncateDescription(description),
      images: [ogImage],
    },
  };
  if (robots === 'noindex') {
    base.robots = { index: false, follow: true };
  }
  return base;
}

// JSON-LD собирается как обычный объект и сериализуется — пользовательские строки
// экранируются JSON.stringify (внедрение HTML через данные пользователей исключено).
export function jsonLdScript(data: object): { __html: string } {
  return { __html: JSON.stringify(data).replace(/</g, '\\u003c') };
}
