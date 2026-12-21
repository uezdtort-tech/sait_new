#!/usr/bin/env python3
# Реконструкция SEO-ветки, часть 2: layout.tsx, home metadata, перенос метаданных
# client-страниц в server-layouts, TS-фиксы, recipe-автор, trackEvent, package.json.
from pathlib import Path
import re

ROOT = Path('/home/z/my-project/sait_new/conditera')
DONE = []

# ---------- 1) client-страницы: убрать metadata, создать server-layout ----------
for route in ['login', 'register', 'forgot', 'reset', 'checkout']:
    d = ROOT / f'src/app/{route}'
    p = d / 'page.tsx'
    s = p.read_text(encoding='utf-8')
    s = re.sub(r"import \{ buildSeoMetadata \} from '@/lib/seo';\n", '', s)
    s = re.sub(r"export const metadata = buildSeoMetadata\(\{[^}]*\}\);\n\n", '', s)
    s = re.sub(r"export const metadata = buildSeoMetadata\(\{[^}]*\}\);\n", '', s)
    p.write_text(s, encoding='utf-8')
    (d / 'layout.tsx').write_text(
        "import type { Metadata } from 'next';\n"
        "import { buildSeoMetadata } from '@/lib/seo';\n\n"
        "// Личный/транзакционный маршрут (ТЗ §3): закрыт в robots.txt и помечен noindex\n"
        f"export const metadata: Metadata = buildSeoMetadata({{ title: '{route.capitalize()}', description: 'Личный раздел платформы Conditera.', path: '/{route}', robots: 'noindex' }});\n\n"
        "export default function RouteLayout({ children }: { children: React.ReactNode }) {\n"
        "  return children;\n"
        "}\n",
        encoding='utf-8',
    )
    DONE.append(f'{route}: metadata → layout.tsx')

# ---------- 2) layout.tsx: импорты, metadataBase/OG, JSON-LD, Analytics ----------
p = ROOT / 'src/app/layout.tsx'
s = p.read_text(encoding='utf-8')
if 'metadataBase' not in s:
    s = s.replace("import { currentUser } from '@/lib/http';",
                  "import { currentUser } from '@/lib/http';\nimport { SITE_NAME, SITE_DESCRIPTION, appBaseUrlForSeo, absoluteUrl, jsonLdScript } from '@/lib/seo';", 1)
    s = s.replace("""export const metadata: Metadata = {
  title: {
    default: 'Conditera — торты, которые создают настроение',
    template: '%s | Conditera',
  },
  description: 'Авторские десерты от лучших кондитеров: торты, капкейки, десерты и услуги праздника. Прямой расчёт с исполнителем.',
};""",
"""// Единая SEO-база (ТЗ §6): metadataBase резолвит относительные OG-URL;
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
};""", 1)
    s = s.replace("import { Providers } from '@/components/providers';",
                  "import { Providers } from '@/components/providers';\nimport { Analytics } from '@/components/analytics';", 1)
    # JSON-LD в <head> после скрипта цветовой схемы
    s = s.replace("""          __html: `try{var s=localStorage.getItem('conditera-scheme');if(s&&['berry','caramel','mint','lavender','cocoa'].indexOf(s)>=0)document.documentElement.dataset.scheme=s;}catch(e){}`,
          }}
        />
      </head>""",
"""          __html: `try{var s=localStorage.getItem('conditera-scheme');if(s&&['berry','caramel','mint','lavender','cocoa'].indexOf(s)>=0)document.documentElement.dataset.scheme=s;}catch(e){}`,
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
      </head>""", 1)
    s = s.replace("          <SiteFooter items={footer} />\n        </Providers>",
                  "          <SiteFooter items={footer} />\n        </Providers>\n        <Analytics />", 1)
    p.write_text(s, encoding='utf-8')
    DONE.append('layout.tsx: metadataBase/OG/JSON-LD/Analytics')

# ---------- 3) главная: metadata ----------
p = ROOT / 'src/app/page.tsx'
s = p.read_text(encoding='utf-8')
if "buildSeoMetadata" not in s:
    s = s.replace("import { currentUser } from '@/lib/http';",
                  "import { currentUser } from '@/lib/http';\nimport { buildSeoMetadata } from '@/lib/seo';", 1)
    s = s.replace("export const dynamic = 'force-dynamic';",
                  "export const dynamic = 'force-dynamic';\n\nexport const metadata = buildSeoMetadata({ title: 'Conditera — торты, которые создают настроение', description: 'Платформа «Уездный кондитер»: опишите желание своими словами — подберём готовые изделия, услуги кондитеров или организуем индивидуальный заказ. Прямой расчёт с исполнителем.', path: '/' });", 1)
    p.write_text(s, encoding='utf-8')
    DONE.append('home: metadata')

# ---------- 4) TS-фикс product: ratingRow null-safety ----------
p = ROOT / 'src/app/product/[slug]/page.tsx'
s = p.read_text(encoding='utf-8')
if 'const ratingCount' not in s:
    s = s.replace("  const ratingAvg = ratingRow && Number(ratingRow.count) > 0 ? Number(ratingRow.avg) : null;",
                  "  const ratingCount = ratingRow ? Number(ratingRow.count) : 0;\n  const ratingAvg = ratingCount > 0 ? Number(ratingRow?.avg) : null;", 1)
    s = s.replace("reviewCount: Number(ratingRow.count)", "reviewCount: ratingCount", 1)
    p.write_text(s, encoding='utf-8')
    DONE.append('product: ratingCount fix')

# ---------- 5) TS-фикс recipes: hasAccess → (purchased || isAuthor) ----------
p = ROOT / 'src/app/recipes/[id]/page.tsx'
s = p.read_text(encoding='utf-8')
if '...(purchased || isAuthor' not in s and '...(hasAccess' in s:
    s = s.replace('...(hasAccess\n', '...(purchased || isAuthor\n', 1)
    p.write_text(s, encoding='utf-8')
    DONE.append('recipes: hasAccess fix')

# ---------- 6) recipe-view: ссылка на автора ----------
p = ROOT / 'src/components/recipe-view.tsx'
s = p.read_text(encoding='utf-8')
if 'conditerId: string;' not in s:
    s = s.replace('  conditerName: string;', '  conditerName: string;\n  conditerId: string;', 1)
    s = s.replace('<p className="mt-1 text-sm text-warmgray">Автор: {recipe.conditerName}',
                  '<p className="mt-1 text-sm text-warmgray">Автор: <a href={`/conditer/${recipe.conditerId}`} className="link-action">{recipe.conditerName}</a>', 1)
    p.write_text(s, encoding='utf-8')
    DONE.append('recipe-view: автор-ссылка')
p = ROOT / 'src/app/recipes/[id]/page.tsx'
s = p.read_text(encoding='utf-8')
if 'conditerId: recipe.conditer_id' not in s:
    s = s.replace('conditerName: recipe.conditer_name,', 'conditerName: recipe.conditer_name,\n        conditerId: recipe.conditer_id,', 1)
    p.write_text(s, encoding='utf-8')
    DONE.append('recipe page: conditerId')

# ---------- 7) wish-intake: событие wish_submit ----------
p = ROOT / 'src/components/wish-intake.tsx'
s = p.read_text(encoding='utf-8')
if "trackEvent('wish_submit'" not in s:
    assert "import { useRouter } from 'next/navigation';" in s
    s = s.replace("import { useRouter } from 'next/navigation';",
                  "import { useRouter } from 'next/navigation';\nimport { trackEvent } from '@/lib/analytics';", 1)
    old = '      setResult(res.data);'
    assert s.count(old) == 1
    s = s.replace(old, """      setResult(res.data);
      // Аналитика (ТЗ §17): обезличенное событие органической конверсии панели желания
      trackEvent('wish_submit', { intent: res.data.intent ?? '' });""", 1)
    p.write_text(s, encoding='utf-8')
    DONE.append('wish-intake: wish_submit')

# ---------- 8) package.json: test:seo ----------
import json
pj = ROOT / 'package.json'
d = json.loads(pj.read_text(encoding='utf-8'))
if 'test:seo' not in d['scripts']:
    d['scripts']['test:seo'] = 'node scripts/seo-tests.mjs'
    pj.write_text(json.dumps(d, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
    DONE.append('package.json: test:seo')

for x in DONE:
    print(' -', x)
print('DONE', len(DONE))
