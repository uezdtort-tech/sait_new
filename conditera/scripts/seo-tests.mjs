// SEO-проверки Conditera («npm run test:seo», ТЗ §18): проверяют фактический HTTP-ответ
// и фактический HTML запущенного приложения, а не формально истинные условия.
// Чек-лист: robots, sitemap, title/description/canonical/OG/Twitter, H1, JSON-LD,
// уникальность метаданных, noindex-стратегия фильтров, 404, приватные маршруты, localhost-утечки.
const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
let failures = 0;
const ok = (m) => console.log(`  ✓ ${m}`);
const bad = (m) => { console.error(`  ✗ ${m}`); failures += 1; };
const check = (c, m) => (c ? ok(m) : bad(m));

const privPatterns = ['/cabinet', '/checkout', '/login', '/register', '/forgot', '/reset', '/api/', '/my-projects', '/workshop', '/admin', '/assistant'];

function getMeta(html) {
  const title = html.match(/<title[^>]*>([^<]*)<\/title>/)?.[1]?.trim() ?? null;
  const desc = html.match(/<meta name="description" content="([^"]*)"/)?.[1] ?? null;
  const canonical = html.match(/<link rel="canonical" href="([^"]*)"/)?.[1] ?? null;
  const ogTitle = html.match(/<meta property="og:title" content="([^"]*)"/)?.[1] ?? null;
  const ogImage = html.match(/<meta property="og:image" content="([^"]*)"/)?.[1] ?? null;
  const twitterCard = html.match(/<meta name="twitter:card" content="([^"]*)"/)?.[1] ?? null;
  const robotsMeta = html.match(/<meta name="robots" content="([^"]*)"/)?.[1] ?? null;
  const h1s = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => m[1].replace(/<[^>]+>/g, '').trim());
  const jsonLd = [...html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)]
    .map((m) => { try { return JSON.parse(m[1].replace(/\\u003c/g, '<')); } catch { return null; } })
    .filter(Boolean);
  return { title, desc, canonical, ogTitle, ogImage, twitterCard, robotsMeta, h1s, jsonLd };
}

function findType(jsonLd, type) {
  for (const node of jsonLd) {
    const list = Array.isArray(node['@graph']) ? node['@graph'] : [node];
    for (const n of list) if (n['@type'] === type) return n;
  }
  return null;
}

async function main() {
  console.log(`[seo-tests] BASE=${BASE}`);

  // --- 1. robots.txt: публичные страницы не закрыты, sitemap согласован ---
  const robotsRes = await fetch(`${BASE}/robots.txt`);
  check(robotsRes.status === 200, `robots.txt → 200`);
  const robots = await robotsRes.text();
  check(!/Disallow:\s*\/conditer\/?$/m.test(robots), 'robots: /conditer/ (публичные профили) НЕ закрыт');
  check(!/Disallow:\s*\/payment\b/m.test(robots), 'robots: информационная страница /payment не закрыта');
  const sitemapUrl = robots.match(/Sitemap:\s*(\S+)/)?.[1];
  check(!!sitemapUrl, 'robots: строка Sitemap присутствует');
  const disallowed = [...robots.matchAll(/Disallow:\s*(\S+)/g)].map((m) => m[1]);
  for (const p of ['/api/', '/cabinet', '/checkout', '/login', '/register', '/admin']) {
    check(disallowed.some((d) => d.startsWith(p)), `robots: служебный ${p} закрыт`);
  }

  // --- 2. sitemap.xml: валидный, абсолютные URL, без приватных маршрутов ---
  const smRes = await fetch(`${BASE}/sitemap.xml`);
  check(smRes.status === 200, `sitemap.xml → 200`);
  const smXml = await smRes.text();
  const locs = [...smXml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  check(locs.length > 20, `sitemap: ${locs.length} URL (>20)`);
  check(locs.every((u) => /^https?:\/\//.test(u)), 'sitemap: все URL абсолютные');
  const smBase = new URL(locs[0]).origin;
  check(locs.every((u) => new URL(u).origin === smBase), `sitemap: единый origin ${smBase}`);
  check(!locs.some((u) => privPatterns.some((p) => new URL(u).pathname.startsWith(p))), 'sitemap: приватных маршрутов нет');
  check(locs.some((u) => new URL(u).pathname === '/conditers'), 'sitemap: раздел кондитеров есть');
  check(locs.some((u) => new URL(u).pathname.startsWith('/conditer/')), 'sitemap: публичные профили кондитеров включены');
  check(locs.some((u) => new URL(u).pathname.startsWith('/product/')), 'sitemap: товары включены');
  check(locs.some((u) => new URL(u).pathname.startsWith('/recipes/')), 'sitemap: рецепты включены');
  check(locs.some((u) => new URL(u).searchParams.get('cat')), 'sitemap: категории включены');
  if (process.env.APP_URL) check(!locs.some((u) => u.includes('localhost') || u.includes('127.0.0.1')), 'sitemap: production APP_URL → нет localhost в карте');
  const dynTargets = {
    product: locs.find((u) => new URL(u).origin === smBase && new URL(u).pathname.startsWith('/product/')),
    conditer: locs.find((u) => new URL(u).origin === smBase && new URL(u).pathname.startsWith('/conditer/')),
    recipe: locs.find((u) => new URL(u).origin === smBase && new URL(u).pathname.startsWith('/recipes/')),
    cat: locs.find((u) => new URL(u).origin === smBase && new URL(u).searchParams.get('cat')),
  };

  // --- 3. Ключевые статические страницы: title/description/canonical/H1/JSON-LD ---
  for (const path of ['/', '/catalog', '/conditers', '/recipes', '/faq', '/delivery']) {
    const res = await fetch(`${BASE}${path}`);
    check(res.status === 200, `${path} → 200`);
    const meta = getMeta(await res.text());
    check(!!meta.title && meta.title.length > 10, `${path}: title есть`);
    check(!!meta.desc && meta.desc.length > 40, `${path}: description есть (>40 симв.)`);
    const wantCanonical = (path === '/' ? `${smBase}/` : `${smBase}${path}`).replace(/\/$/, '');
    // нормализация слешей (ТЗ §8): Next рендерит canonical без trailing slash
    check(meta.canonical?.replace(/\/$/, '') === wantCanonical, `${path}: canonical = ${wantCanonical}`);
    check(meta.h1s.length === 1, `${path}: ровно один H1`);
    check(meta.ogTitle && meta.ogImage?.startsWith('http'), `${path}: OG title+image абсолютные`);
    check(!!meta.twitterCard, `${path}: twitter:card есть`);
    const jsonOk = meta.jsonLd.length > 0 && meta.jsonLd.every((n) => typeof n === 'object');
    check(jsonOk, `${path}: JSON-LD валиден (${meta.jsonLd.length} блок(ов))`);
    if (path === '/') {
      check(!!findType(meta.jsonLd, 'Organization'), '/: JSON-LD Organization');
      check(!!findType(meta.jsonLd, 'WebSite'), '/: JSON-LD WebSite');
    }
  }

  // --- 4. Товар: уникальные метаданные, Product/Service+Offer, крошки, alt ---
  if (dynTargets.product) {
    const res = await fetch(dynTargets.product);
    const html = await res.text();
    const meta = getMeta(html);
    check(res.status === 200 && meta.title && !meta.title.includes('Conditera — торты, которые создают настроение'), `товар: title уникален — "${meta.title}"`);
    check(meta.canonical?.replace(/\/$/, '') === dynTargets.product.replace(/\/$/, ''), 'товар: canonical = собственный URL');
    const ld = meta.jsonLd.find((n) => n['@type'] === 'Product' || n['@type'] === 'Service');
    check(!!ld, 'товар: JSON-LD Product или Service (тип по факту)');
    check(ld && ld['@type'] === 'Service' ? !!ld.offers : ld && ld.offers?.price && ld.offers?.priceCurrency, 'товар: Offer с ценой и валютой');
    check(!!findType(meta.jsonLd, 'BreadcrumbList'), 'товар: BreadcrumbList');
    check(!!ld?.provider?.name, 'товар: исполнитель указан в разметке');
    const agg = ld?.aggregateRating;
    check(!agg || (agg.reviewCount > 0 && agg.ratingValue > 0), 'товар: AggregateRating только при реальных отзывах');
    const noAlt = [...html.matchAll(/<img\b([^>]*)>/g)].filter((m) => !/alt=/.test(m[1]));
    // alt="" допустим: корректная маркировка декоративных изображений (ТЗ §13)
    check(noAlt.length === 0, `товар: у всех <img> есть alt (${noAlt.length} без alt)`);
    check(meta.h1s.length === 1, 'товар: один H1');
  } else bad('sitemap не содержит товаров — проверка карточки пропущена');

  // --- 5. Уникальность title двух разных товаров ---
  const productUrls = locs.filter((u) => new URL(u).origin === smBase && new URL(u).pathname.startsWith('/product/')).slice(0, 2);
  if (productUrls.length === 2) {
    const t1 = getMeta(await (await fetch(productUrls[0])).text()).title;
    const t2 = getMeta(await (await fetch(productUrls[1])).text()).title;
    check(t1 !== t2, `уникальность title товаров: «${t1}» ≠ «${t2}»`);
  } else bad('в sitemap меньше двух товаров — проверка уникальности пропущена');

  // --- 6. Кондитер: Person/Organization ---
  if (dynTargets.conditer) {
    const meta = getMeta(await (await fetch(dynTargets.conditer)).text());
    const ld = findType(meta.jsonLd, 'Person') || findType(meta.jsonLd, 'Organization');
    check(!!ld, 'кондитер: JSON-LD Person или Organization');
    check(meta.canonical?.replace(/\/$/, '') === dynTargets.conditer.replace(/\/$/, ''), 'кондитер: canonical = собственный URL');
    check(!!meta.title && !meta.title.includes('Кондитеры платформы') && !meta.title.includes('Conditera — торты, которые создают настроение'), `кондитер: индивидуальный title — "${meta.title}"`);
  } else bad('sitemap не содержит кондитеров — проверка профиля пропущена');

  // --- 7. Рецепт: Recipe без платного состава ---
  if (dynTargets.recipe) {
    const meta = getMeta(await (await fetch(dynTargets.recipe)).text());
    const ld = findType(meta.jsonLd, 'Recipe');
    check(!!ld, 'рецепт: JSON-LD Recipe');
    check(!ld?.recipeIngredient || ld.recipeIngredient.length === 0, 'рецепт: платный состав не раскрыт в разметке без доступа');
    check(!ld?.recipeInstructions || ld.recipeInstructions.length === 0, 'рецепт: технология не раскрыта в разметке без доступа');
  } else bad('sitemap не содержит рецептов — проверка рецепта пропущена');

  // --- 8. Каталог: фильтры — noindex, категории — index ---
  if (dynTargets.cat) {
    const catUrl = dynTargets.cat;
    const catMeta = getMeta(await (await fetch(catUrl)).text());
    check(catMeta.canonical?.replace(/\/$/, '') === catUrl.replace(/\/$/, '') && catMeta.robotsMeta == null, `каталог ?cat: index + самоканонический (${catUrl})`);
  }
  const noiseMeta = getMeta(await (await fetch(`${BASE}/catalog?sort=price`)).text());
  check(noiseMeta.robotsMeta?.includes('noindex'), 'каталог ?sort=price: noindex');
  check(noiseMeta.canonical?.replace(/\/$/, '') === `${smBase}/catalog`, 'каталог ?sort: canonical на чистый /catalog');
  const qMeta = getMeta(await (await fetch(`${BASE}/catalog?q=торт`)).text());
  check(qMeta.robotsMeta?.includes('noindex'), 'каталог ?q=: noindex (поисковые комбинации не индексируются)');

  // --- 9. 404 несуществующего товара ---
  const nf = await fetch(`${BASE}/product/nesuschestvuyushchiy-tovar-12345`);
  check(nf.status === 404, `несуществующий товар → 404 (получено ${nf.status})`);

  // --- 10. Все URL sitemap отвечают 200 (выборка 12, только на origin приложения) ---
  const appOrigin = new URL(BASE).origin;
  const sample = locs.filter((u) => new URL(u).origin === appOrigin && !privPatterns.some((p) => new URL(u).pathname.startsWith(p))).slice(0, 12);
  let badUrls = 0;
  for (const u of sample) {
    const r = await fetch(u, { redirect: 'follow' });
    if (r.status !== 200) { badUrls += 1; bad(`sitemap URL → ${r.status}: ${u}`); }
  }
  if (sample.length === 0) ok('выборка sitemap: URL вне origin приложения — пропущена (prod-режим на dev-сервере)');
  else check(badUrls === 0, `выборка sitemap (${sample.length} URL) → все 200`);

  console.log(failures === 0 ? '[seo-tests] всё ок' : '[seo-tests] ЕСТЬ ОШИБКИ: ' + failures);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error('[seo-tests] crash:', e?.message ?? e); process.exit(1); });
