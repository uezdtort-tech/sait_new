# Conditera — отчёт: полный технический SEO-аудит, исправления и развитие продвижения

Дата: 2026-12-23 · Репозиторий: `uezdtort-tech/sait_new`

## 1. Исходное состояние и сохранение (§2)

| Факт | Значение |
|---|---|
| База (origin/main) | `6ba9e00` (e2b40e6e) — частичная SEO-версия от владельца |
| Восстановление ветки исправлений | `fix/conditera-restoration` — коммит `6d2889f` (эквивалент утерянного `0dba4aa`; песочница перезапускалась, рабочая копия реконструирована из сохранённых патч-скриптов и перепроверена: build=0, unit 13/13, e2e 8/8) |
| Рабочая SEO-ветка | `seo/search-optimization` — коммит `381348e` (40 файлов, +806/−50) |
| Push/merge в main | **не выполнялись** (токен без Contents:write — 403; merge только после ревью владельца) |

Среда: PostgreSQL 17.4 + pgvector 0.8.0, 28 миграций, seed (20 одобренных карточек, 8 демо-пользователей), production build.

## 2. Что обнаружено и исправлено (этапы 2–6)

### Этап 2 — критические ошибки индексации
1. **`robots.ts` закрывал публичные профили кондитеров** (`Disallow: /conditer/`) — исправлено: профили открыты. Также открыта информационная `/payment` (ошибочно была закрыта). Закрыты только личные/служебные: `/api/`, `/cabinet`, `/checkout`, `/login`, `/register`, `/forgot`, `/reset`, `/my-projects`, `/workshop`, `/admin`, `/assistant`.
2. **`sitemap.ts` содержал только 31 URL** (11 статических + 20 товаров) — переработан: 77 URL. Добавлены категории (35× `/catalog?cat=<slug>`), услуги (в той же витрине), публичные профили кондитеров с живой витриной (2), одобренные публичные рецепты (3), информационные разделы (faq, reviews, partners, for-confectioners, constructor, wish…). Условия включения — из БД (`is_active`, `moderation_state='approved'`, `is_public`), `lastModified` по реальным `updated_at`, каждый блок БД изолирован try/catch, лимит 45 000 URL = точка разделения на несколько sitemap.
3. **Единая SEO-система `src/lib/seo.ts`**: `appBaseUrlForSeo()` (APP_URL), `buildSeoMetadata()` (canonical + OG + Twitter + robots в одном месте), `truncateDescription()`, `jsonLdScript()` (сериализация с экранированием `<` — внедрение HTML через пользовательские данные исключено).
4. **`layout.tsx`**: `metadataBase`, OG/Twitter-дефолты, брендированная `public/og-default.png` (1200×630, сгенерирована из фирменных цветов — не стоковое фото), JSON-LD `Organization` + `WebSite` с `SearchAction` по реальному поиску каталога. Без выдуманных адресов/телефонов.
5. Canonical: все индексируемые страницы ссылаются сами на себя; localhost не попадает в production (см. §6 отчёта).

### Этап 3 — динамические метаданные
- `product/[slug]`: уникальный title («Мастер-класс «Капкейки своими руками» — услуга кондитера в Тула | Conditera»), описание из реальных данных, OG-фото из галереи, canonical.
- `conditer/[id]`: имя/мастерская + город + bio + реальное число предложений; `Person`/`Organization` по фактической роли.
- `recipes/[id]`: описание только из открытой аннотации — **платный состав и технология не раскрываются** в сниппете и JSON-LD без покупки.
- `catalog`: каноническая стратегия фильтров (§8): база — index; `?cat=<slug>` — самоканонический индексируемый URL; `?q,?min,?max,?conditer,?rating,?feature,?sort,?filling,?city` и комбинации — `noindex,follow` + canonical на чистый URL. Массовый noindex каталога не применён.
- 15 публичных страниц получили уникальные честные description; 8 приватных маршрутов — `noindex` (метаданные вынесены в server-layouts для client-страниц login/register/forgot/reset/checkout).

### Этап 4 — структурированная разметка
- Компонент `Breadcrumbs`: видимая навигация + `BreadcrumbList` JSON-LD.
- Товар: `Product`+`Offer` (цена/валюта, url, itemCondition) или `Service` для услуг (тип не подменяется); `AggregateRating`/`Review` — только из одобренных отзывов; `provider` — исполнитель с городом.
- Рецепт: `Recipe` (полный — только при оплаченном доступе).
- Home: `Organization`, `WebSite`.

### Этапы 5–6 — перелинковка, изображения, аналитика
- Рецепт → профиль автора; товар → кондитер (уже был); кондитер → его товары (было); товар → сопутствующие товары каталога (было). Крошки: товар/кондитер/рецепт/каталог.
- alt: все содержательные `<img>` с описательными alt; декоративные — `alt=""` (корректная практика).
- Аналитика (§17): `src/components/analytics.tsx` — Яндекс Метрика/GA4 **только через env** (`NEXT_PUBLIC_YANDEX_METRIKA_ID`, `NEXT_PUBLIC_GA_ID`); без ID не рендерится. `trackEvent()` + событие `wish_submit`. Перечень событий: `view_item`, `to_conditer`, `begin_checkout`, `wish_submit`, `builder_submit`, `offer_send`, `order_paid`. Персональные данные не передаются.

## 3. Карта индексируемых URL (77 в sitemap)

- Статические (17): `/`, `/catalog`, `/conditers`, `/recipes`, `/constructor`, `/wish`, `/for-confectioners`, `/partners`, `/faq`, `/reviews`, `/about`, `/delivery`, `/payment`, `/loyalty`, `/support`, `/privacy`, `/terms`
- Категории (35): `/catalog?cat=<slug>` (самоканонические)
- Товары и услуги (20): `/product/<slug>`
- Профили (2): `/conditer/<id>`
- Рецепты (3): `/recipes/<id>`

**Исключены из индексации** (robots + noindex): `/cabinet*` (включая новые `/cabinet/wishes`), `/checkout`, `/login`, `/register`, `/forgot`, `/reset`, `/my-projects`, `/workshop`, `/admin`, `/assistant`, `/api/*`; фильтры каталога с query-мусором — noindex,follow.

## 4. Автоматические проверки (§18) и результаты

| Проверка | Результат |
|---|---|
| `npm run build` (production, Turbopack) | **BUILD=0** |
| `npm test` (unit-tests.mjs) | **13/13 ✓** (RLS, машина состояний, идемпотентность, 28 миграций = 28 файлов, витрина) |
| `npm run test:seo` (seo-tests.mjs) | **92 ✓ / 0 ✗** — robots-правила, sitemap (валидность, приватность, единый origin), title/description/canonical/OG/Twitter/H1, JSON-LD валиден, уникальность title товаров, noindex-стратегия фильтров, 404, доступность выборки sitemap-URL (все 200) |
| `npm run test:e2e` (Playwright, реальный браузер) | **8/8 «всё ок»** — auth, wish (A/B+clarify+бюджет), wish-history, service-market, security (CSRF/Origin), builder, features, **mobile** (390px: 8 страниц без горизонтального переполнения, меню группами, закрытие после перехода) |

Браузерная проверка desktop+mobile: выполнена e2e-набором (viewport 1360×900 и 390×844, скриншоты в /tmp). Серверный HTML содержит весь контент (страницы — server components, `force-dynamic` для актуальности цен).

## 5. До / после (ключевые метрики)

| Метрика | До | После |
|---|---|---|
| robots.txt блокирует публичные профили | да (`/conditer/`) | нет |
| URL в sitemap | 31 | 77 (+рост с БД) |
| Динамические страницы с generateMetadata | 0 из 3 | 3 из 3 + catalog |
| Canonical на страницах | нет | все индексируемые |
| Open Graph / Twitter | нет | все индексируемые + og-default.png |
| JSON-LD | 0 | 7 типов (Organization, WebSite, Product, Service, Person/Organization, Recipe, BreadcrumbList) |
| Одинаковый title у карточек | все | уникальные |
| noindex у приватных страниц | нет | да (+robots.txt) |
| Авто-SEO-проверки | нет | 92 проверки (`npm run test:seo`) |

## 6. Важное ограничение: APP_URL задаётся при СБОРКЕ

Turbopack инлайнит `process.env.APP_URL` в server-код на этапе `npm run build`. Проверено:

```
APP_URL=https://conditera.ru npm run build && APP_URL=https://conditera.ru npm start
→ robots: Sitemap: https://conditera.ru/sitemap.xml
→ canonical: <link rel="canonical" href="https://conditera.ru"/>
→ og:url: https://conditera.ru/product/…
```

**Инструкция деплоя на conditera.ru (ПК 192.168.1.52, порты 80/443/3000 проброшены):**
1. `APP_URL=https://conditera.ru npm run build` (иначе метаданные получат dev-адрес).
2. Запуск: `APP_URL=https://conditera.ru npx next start -p 3000` (за Caddy, см. `Caddyfile` — reverse_proxy на 127.0.0.1:3000, автоматический HTTPS через Let's Encrypt).
3. После первого запуска на проде проверить: `BASE_URL=https://conditera.ru APP_URL=https://conditera.ru npm run test:seo` — все 92 проверки уже включают проверку «нет localhost».
4. DNS у Рег.ру (ns1/ns2.reg.ru, A@→185.218.111.176, Awww→185.218.111.176) — задано владельцем; дождаться резолва перед выпуском сертификата.

## 7. Подключение поисковых систем (инструкции)

- **Яндекс Вебмастер** (webmaster.yandex.ru): добавить домен, подтвердить через meta-файл в `public/` или DNS. Отправить `https://conditera.ru/sitemap.xml`. В «Переобход» — главная, каталог, категории.
- **Google Search Console**: добавить property (domain), DNS-подтверждение TXT, отправить sitemap. Использовать URL-инспекцию для 3–5 ключевых страниц.
- **Яндекс Метрика**: счётчик уже подготовлен кодом — добавить в `.env.local` сервера `NEXT_PUBLIC_YANDEX_METRIKA_ID=111432662` и пересобрать (env читается на build). OAuth-токен владельца (`4260a5…`) в код не включался — он для API Метрики на стороне владельца, в репозиторий не добавлялся (секрет).
- **GA4** (опционально): `NEXT_PUBLIC_GA_ID=G-XXXXXXX`.
- Sitemap в Rob.txt согласованы: `Sitemap: https://conditera.ru/sitemap.xml` (генерируется автоматически из APP_URL).

## 8. Секреты владельца — обработка

Токены/ключи из сообщения (Yandex OAuth, Dadata, VK, ClientID/Secret, токен GitHub) **в код и репозиторий не включены**; в `.env.local` добавлен только `NEXT_PUBLIC_YANDEX_METRIKA_ID` (публичный идентификатор счётчика, не секрет). Рекомендация: перевыпустить GitHub-токен с `Contents: Read and write` для пуша веток; отозвать засветившиеся в переписке ключи (Dadata, VK, Yandex OAuth, dadata secret).

## 9. Что осталось (вне объёма этого этапа)

1. Push веток на GitHub — после выдачи токена с правом записи (ветки `fix/conditera-restoration` и `seo/search-optimization` готовы локально; merge в `main` — после ревью).
2. Страницы городов (§12) — модель подготовлена (город фильтруется в каталоге, `?city` — noindex до появления реального контента); индексируемые городские страницы создавать по мере роста числа исполнителей.
3. Генеративный per-page OG-image (динамическая карточка с фото товара) — сейчас общий брендированный og-default.png + реальные фото товара в og:image карточки.
4. События аналитики `to_conditer`/`begin_checkout`/`offer_send`/`order_paid` — подключить точечно в соответствующих клиентских компонентах (helper `trackEvent` готов).
5. Не заявляется рост позиций/индексация поисковиками — это проверяется фактическими данными Search Console/Вебмастера после деплоя на conditera.ru.
