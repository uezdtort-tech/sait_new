// Отчёт: инвентаризация и восстановление Conditera (ru). Recipe R1 + DS-1, Profile A (TNR/SimSun, чёрный), TOC 3-секции.
const {
  Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell,
  Header, Footer, PageNumber, NumberFormat, AlignmentType, HeadingLevel,
  WidthType, BorderStyle, ShadingType, SectionType, TableOfContents,
  TableLayoutType, PageBreak,
} = require("docx");
const fs = require("fs");

// ── Палитра DS-1 (Deep Sea) ──
const P = {
  bg: "0B1C2C", accent: "529286",
  cover: { titleColor: "FFFFFF", subtitleColor: "B0B8C0", metaColor: "90989F", footerColor: "687078" },
  table: { headerBg: "529286", headerText: "FFFFFF", accentLine: "529286", innerLine: "BECFCC", surface: "E8ECEB" },
};
const NB = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
const noBorders = { top: NB, bottom: NB, left: NB, right: NB };
const allNoBorders = { ...noBorders, insideHorizontal: NB, insideVertical: NB };

// ── Title layout helpers (из design-system.md) ──
function splitTitleLines(title, charsPerLine) {
  if (title.length <= charsPerLine) return [title];
  const breakAfter = new Set([...",.;:!?", ..."-_/ \t", ..."—–·"]);
  const lines = []; let remaining = title;
  while (remaining.length > charsPerLine) {
    let breakAt = -1;
    for (let i = charsPerLine; i >= Math.floor(charsPerLine * 0.6); i--) {
      if (i < remaining.length && breakAfter.has(remaining[i - 1])) { breakAt = i; break; }
    }
    if (breakAt === -1) breakAt = charsPerLine;
    lines.push(remaining.slice(0, breakAt).trim());
    remaining = remaining.slice(breakAt).trim();
  }
  if (remaining) lines.push(remaining);
  if (lines.length > 1 && lines[lines.length - 1].length <= 2) {
    const last = lines.pop(); lines[lines.length - 1] += " " + last;
  }
  return lines;
}
function calcTitleLayout(title, maxWidthTwips, preferredPt = 40, minPt = 24) {
  // русские буквы ~ латинская ширина: pt*11 twips на символ
  const charW = (pt) => pt * 11;
  let titlePt = preferredPt, lines;
  while (titlePt >= minPt) {
    const cpl = Math.floor(maxWidthTwips / charW(titlePt));
    if (cpl < 4) { titlePt -= 2; continue; }
    lines = splitTitleLines(title, cpl);
    if (lines.length <= 3) break;
    titlePt -= 2;
  }
  if (!lines || lines.length > 3) { lines = splitTitleLines(title, Math.floor(maxWidthTwips / charW(minPt))); titlePt = minPt; }
  return { titlePt, titleLines: lines };
}
function calcCoverSpacing(p) {
  const { titleLineCount = 1, titlePt = 36, hasSubtitle = false, hasEnglishLabel = false,
    metaLineCount = 0, fixedHeight = 400, pageHeight = 16838 } = p;
  const SAFETY = 1200;
  const usable = pageHeight - SAFETY;
  const content = titleLineCount * (titlePt * 23 + 200) + (hasSubtitle ? 12 * 23 + 600 : 0) +
    (hasEnglishLabel ? 9 * 23 + 600 : 0) + metaLineCount * (10 * 23 + 100) + fixedHeight + 3 * 300;
  const rem = Math.max(usable - content, 400);
  const FOOTER_MIN = 800;
  const rawTop = Math.floor(rem * 0.45), rawBottom = Math.floor(rem * 0.45);
  const bottomSpacing = Math.max(rawBottom, FOOTER_MIN);
  const topSpacing = Math.max(rawTop - Math.max(0, FOOTER_MIN - rawBottom), 400);
  return { topSpacing, midSpacing: Math.max(rem - topSpacing - bottomSpacing, 0), bottomSpacing };
}

// ── Cover R1 ──
function buildCoverR1(config) {
  const C = config.palette; const padL = 1200, padR = 800;
  // C: { bg, accent, titleColor, subtitleColor, metaColor, footerColor }
  // Ручные строки заголовка (семантический разрыв, ширина проверена: 25×34×11=9350 < 9606)
  const titlePt = config.titlePtOverride || 34;
  const titleLines = config.titleLinesOverride || (() => {
    const t = calcTitleLayout(config.title, 11906 - padL - padR - 300, 40, 24);
    return t.titleLines;
  })();
  const titleSize = titlePt * 2;
  const spacing = calcCoverSpacing({
    titleLineCount: titleLines.length, titlePt, hasSubtitle: !!config.subtitle,
    hasEnglishLabel: !!config.englishLabel, metaLineCount: (config.metaLines || []).length, fixedHeight: 400,
  });
  const accentLeft = { style: BorderStyle.SINGLE, size: 8, color: C.accent, space: 12 };
  const children = [];
  children.push(new Paragraph({ spacing: { before: spacing.topSpacing } }));
  if (config.englishLabel) children.push(new Paragraph({
    indent: { left: padL, right: padR }, spacing: { after: 500 },
    border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: C.accent, space: 8 } },
    children: [new TextRun({ text: config.englishLabel.split("").join("  "), size: 18, color: C.accent, font: { ascii: "Calibri", eastAsia: "SimHei" }, characterSpacing: 40 })],
  }));
  for (let i = 0; i < titleLines.length; i++) children.push(new Paragraph({
    indent: { left: padL },
    spacing: { after: i < titleLines.length - 1 ? 100 : 300, line: Math.ceil(titlePt * 23), lineRule: "atLeast" },
    children: [new TextRun({ text: titleLines[i], size: titleSize, bold: true, color: C.titleColor, font: { eastAsia: "SimHei", ascii: "Arial" } })],
  }));
  if (config.subtitle) children.push(new Paragraph({
    indent: { left: padL }, spacing: { after: 800 },
    children: [new TextRun({ text: config.subtitle, size: 24, color: C.subtitleColor, font: { eastAsia: "Microsoft YaHei", ascii: "Arial" } })],
  }));
  for (const line of (config.metaLines || [])) children.push(new Paragraph({
    indent: { left: padL + 200 }, spacing: { after: 80 }, border: { left: accentLeft },
    children: [new TextRun({ text: line, size: 24, color: C.metaColor, font: { eastAsia: "Microsoft YaHei", ascii: "Arial" } })],
  }));
  children.push(new Paragraph({ spacing: { before: spacing.bottomSpacing } }));
  children.push(new Paragraph({
    indent: { left: padL, right: padR },
    border: { top: { style: BorderStyle.SINGLE, size: 2, color: C.accent, space: 8 } },
    spacing: { before: 200 },
    children: [
      new TextRun({ text: config.footerLeft || "", size: 16, color: C.footerColor, font: { ascii: "Arial" } }),
      new TextRun({ text: "                                        " }),
      new TextRun({ text: config.footerRight || "", size: 16, color: C.footerColor, font: { ascii: "Arial" } }),
    ],
  }));
  return [new Table({
    width: { size: 100, type: WidthType.PERCENTAGE }, layout: TableLayoutType.FIXED, borders: allNoBorders,
    rows: [new TableRow({
      height: { value: 16838, rule: "exact" },
      children: [new TableCell({ shading: { type: ShadingType.CLEAR, fill: C.bg }, borders: noBorders, verticalAlign: "top", children })],
    })],
  })];
}

// ── Компоненты тела (Profile A: TNR/SimSun, чёрный, 12pt, line 312, indent 480) ──
const FONT = { ascii: "Times New Roman", eastAsia: "SimSun" };
function h1(text) {
  return new Paragraph({
    heading: HeadingLevel.HEADING_1, spacing: { before: 360, after: 160, line: 312 },
    children: [new TextRun({ text, bold: true, size: 32, color: "000000", font: { ascii: "Times New Roman", eastAsia: "SimHei" } })],
  });
}
function h2(text) {
  return new Paragraph({
    heading: HeadingLevel.HEADING_2, spacing: { before: 240, after: 120, line: 312 },
    children: [new TextRun({ text, bold: true, size: 30, color: "000000", font: { ascii: "Times New Roman", eastAsia: "SimHei" } })],
  });
}
function body(text, opts = {}) {
  return new Paragraph({
    alignment: AlignmentType.JUSTIFIED, indent: { firstLine: 480 }, spacing: { line: 312, after: 80 },
    children: [new TextRun({ text, size: 24, color: "000000", font: FONT, bold: !!opts.bold })],
  });
}
function bodyRuns(runs) {
  return new Paragraph({
    alignment: AlignmentType.JUSTIFIED, indent: { firstLine: 480 }, spacing: { line: 312, after: 80 },
    children: runs.map(r => new TextRun({ text: r.text, size: 24, color: "000000", font: FONT, bold: !!r.bold })),
  });
}
function li(text, ref) {
  return new Paragraph({
    numbering: { reference: ref, level: 0 }, spacing: { line: 312, after: 60 },
    children: [new TextRun({ text, size: 24, color: "000000", font: FONT })],
  });
}
function caption(text) {
  return new Paragraph({
    keepNext: true, spacing: { before: 160, after: 80, line: 312 },
    children: [new TextRun({ text, bold: true, size: 21, color: "000000", font: FONT })],
  });
}
// Horizontal-Only таблица (проценты, margins, tableHeader, cantSplit)
function makeTable(headers, widths, rows, opts = {}) {
  const size = opts.size || 18;
  const cell = (text, i, isHeader) => new TableCell({
    width: { size: widths[i], type: WidthType.PERCENTAGE },
    shading: isHeader ? { type: ShadingType.CLEAR, fill: P.table.headerBg } : undefined,
    margins: { top: 50, bottom: 50, left: 90, right: 90 },
    children: String(text).split("\n").map(line => new Paragraph({
      spacing: { line: 240 },
      children: [new TextRun({ text: line, size, bold: isHeader, color: isHeader ? P.table.headerText : "000000", font: FONT })],
    })),
  });
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: {
      top: { style: BorderStyle.SINGLE, size: 2, color: P.table.accentLine },
      bottom: { style: BorderStyle.SINGLE, size: 2, color: P.table.accentLine },
      left: NB, right: NB,
      insideHorizontal: { style: BorderStyle.SINGLE, size: 1, color: P.table.innerLine },
      insideVertical: NB,
    },
    rows: [
      new TableRow({ tableHeader: true, cantSplit: true, children: headers.map((t, i) => cell(t, i, true)) }),
      ...rows.map(r => new TableRow({ cantSplit: true, children: r.map((t, i) => cell(t, i, false)) })),
    ],
  });
}

// ═══════════ ДАННЫЕ МАТРИЦЫ ═══════════
const M1 = [ // Покупательские разделы: Раздел | Старый | Новый | Что изменилось | Решение | Проверка
  ["Главная", "SSR-витрина «Уездный кондитер», статистика-мок (0/0/0/—), ссылки-заглушки на карточках кондитеров", "Сценарий «Опишите, что вы хотите», честная статистика (19 изделий, 4 услуги, 2 кондитера, 4 отзыва), реальные ссылки", "Убраны моки и заглушки, счётчики привязаны к БД; добавлен центральный сценарий", "Переработано", "curl 200; e2e-сценарий A; браузер 5 разрешений"],
  ["Описание желания (/wish)", "3-шаговый мастер, 6 фото, валидация; /api/wishes 401 без входа", "Единая панель: текст, бюджет, дата, город, фото-референс, история желаний, предзаполнение с главной", "Сценарий сохранён, интегрирован с каталогом и конструктором; h1 добавлен в этой работе", "Переработано", "curl 200; e2e (шаг 2 сценария A); браузер"],
  ["Каталог (/catalog)", "JS-фильтры (категории, цена, кондитеры, рейтинг, поводы, вкусы, оплата); SSR нули", "SSR-каталог 23 товара/услуги, GET-фильтры (?cat, ?type=good|service), сортировка по рейтингу из approved-отзывов", "Фильтр вкусов/диет и рассрочки из старого не перенесены (нет подтверждённой логики)", "Переработано", "curl 200; e2e-сценарий B; БД products=23"],
  ["Поиск", "AI-подсказки «Помочь выбрать» в каталоге", "Поиск по каталогу + AI-помощник /assistant (сценарный движок, health: ai_assistant=true)", "Эквивалент сохранён", "Сохранено", "curl 200 /assistant; /api/health"],
  ["Категории", "28 категорий", "38 категорий (seed), 8 на главной + «Ещё 30 категорий»", "Расширены", "Сохранено", "БД categories=38; curl 200"],
  ["Готовые изделия (/ready-made)", "Отдельная страница, 8 товаров", "Каталог ?type=good + legacy-redirect /ready-made → /catalog", "Отдельная витрина заменена фильтром каталога", "Переработано", "curl 200; e2e legacy-редирект"],
  ["Карточка товара", "Данных карточек в SSR нет", "/product/[slug]: цена, состав, срок, исполнитель, «С этим заказом»", "Карточка полностью реализована", "Переработано", "curl 200 (4 slug); e2e-сценарий B"],
  ["Профиль кондитера", "Карточки кондитеров на главной — ссылки «#»", "/conditer/[uuid] с каталогом исполнителя", "Профили работают из БД", "Переработано", "curl 200 (2 uuid)"],
  ["Профиль мастерской", "Не обнаружен", "Роль workshop + кабинет исполнителя", "Реализован в новом", "Сохранено (в новом)", "браузер: вход studio-аккаунта возможен"],
  ["Конструктор торта", "/cake-builder: шаг 1 из 9 (24 типа изделий), карточки-«#», баг «1/10»", "/constructor: структурированное ТЗ, cake_projects в БД, заявки видят кондитеры (/workshop)", "Достройка 9 шагов заменена ТЗ-подходом и получением предложений исполнителей", "Переработано", "curl 200; /workshop браузер (заявки)"],
  ["Индивидуальный заказ", "Через /wish (вход по авторизации)", "wish → заявки кондитерам → предложения → согласование", "Путь сохранён и доведён до заказов", "Сохранено", "e2e: POST /api/orders 201"],
  ["Заказ услуги", "services-shop — заглушка «скоро»", "4 услуги в каталоге (МК 1800 ₽/участник, выезд 5000 ₽+1200 ₽/час, доставка 500 ₽, сладкий стол 34 000 ₽) с явной единицей цены", "В новом услуги реально работают, цены с единицами расчёта", "Переработано", "curl 200; главная/каталог браузер"],
  ["Акции", "/promotions: 3 акции (привязка к изделиям не подтверждена)", "Новая честная страница /promotions «В развитии»: механика, приглашение кондитерам, ссылки на рабочие сценарии", "Фиктивные акции не переносились; раздел восстановлен как направление", "Восстановлено (эта работа)", "e2e ×2; браузер 1440/390; 200"],
  ["Подарочные сертификаты", "Лендинг + кнопка «Купить» без механизма; номиналы только в декор-магазине", "Новая честная страница /gift-certificates: планируемая механика; сейчас не продаются и не принимаются", "Неработающий механизм не выдаётся за продукт (ТЗ §6.4)", "Восстановлено (эта работа)", "e2e ×2; браузер; 200"],
  ["Лояльность", "Пункт футера → /dashboard (вход); страницы нет", "/loyalty: баланс из loyalty_accounts, история операций; бонусы за регистрацию и заказы", "Механизм реально реализован в новом", "Переработано", "БД: accounts=2, tx=2; 307 на /login без входа"],
  ["Отзывы", "/reviews: список рендерится JS; бейдж «src: mock»", "/reviews: 4 отзыва, все approved, связаны с товарами и авторами; рейтинг = avg по approved", "Модерация и источники честны; фиктивные не создаются", "Переработано", "БД: 4 approved; curl 200"],
  ["История заказов", "/orders — 404", "Кабинет покупателя: заказы и статусы (e2e-проверка видимости заказа)", "Реализована в новом", "Сохранено (в новом)", "e2e-сценарий A"],
  ["Избранное", "/favorites — 404", "/cabinet/favorites (защищён)", "Реализовано в новом", "Сохранено (в новом)", "307 → /login; curl"],
  ["Корзина/оформление", "/cart пустая в SSR, клиентская логика", "/checkout: серверная проверка цены и доступности, 5 шагов, прямой расчёт", "Пересчёт цены сервером, без эскроу", "Переработано", "e2e: заказ 201; curl 200"],
  ["Поддержка/помощь", "/help: 20+ FAQ; /contacts: форма без сервера; 8 email, 8 телефонов (вымышленные)", "/support: живой чат (socket.io, сохранение в БД, гостю — честный экран входа) + быстрые ссылки; /faq: 12 вопросов", "Дубль FAQ убран; вымышленные реквизиты не переносились; добавлены быстрые ссылки", "Восстановлено (эта работа)", "e2e ×2 (desktop+mobile); браузер"],
  ["Рецепты", "/recipes: карточки в JS, «Опубликовать рецепт»", "Маркетплейс рецептов: 3 рецепта, покупка, /recipes/[id] открывается", "Работает в новом", "Сохранено", "браузер: открыт /recipes/[id]"],
  ["Блог", "/blog: 9 статей (JS-навигация, адреса статей в SSR не видны)", "Новая честная страница /blog «В развитии»: рубрики старого блога, приглашение авторам; рецепты уже работают", "Тексты статей не извлечены из SSR — перенос только вручную, чтобы не искажать", "Восстановлено (эта работа)", "e2e ×2; 200"],
  ["Экосистема (вход)", "Не разделена: «услуги скоро», supplier-shop пустой", "Главная: «Доступно сегодня» (6) vs «В развитии» (6); /partners с якорями", "Чёткая граница доступного и будущего", "Переработано", "браузер 1440; e2e-сценарий E"],
];
const M2 = [ // Кондитеры и мастерские
  ["Стать кондитером", "/for-confectioners: калькулятор дохода, тарифы 990/2990 ₽, «от 5%», НПД-обещания", "/for-confectioners: принципы участия, прямой расчёт, подтверждение оплаты исполнителем, рост витрины", "Цифры тарифов и налоговые обещания старого не подтверждены и не переносились", "Переработано", "curl 200; браузер 1440"],
  ["Регистрация исполнителя", "/register — 404 (внутри JS-флоу)", "/login объединённый вход/регистрация (email+пароль; OAuth не настроен — честно в health)", "Открыто и работает", "Сохранено (в новом)", "e2e: регистрация → /cabinet"],
  ["Витрина и управление изделиями", "Кабинет недоступен без аккаунта; управляемость не подтверждена", "/cabinet/catalog «Мой каталог услуг и изделий» + «+ Новая карточка» (демо-кондитер: 12 карточек)", "Исполнитель управляет сам, без админа", "Сохранено (в новом)", "браузер: вход anna@, 12 карточек"],
  ["Получение заявок", "Через тендеры/корпоративы (фиктивные)", "/workshop: входящие заявки из конструктора (честно: 0 у демо-кондитера), свои предложения", "Заявки привязаны к реальным проектам покупателей", "Переработано", "браузер: /workshop, таб «Заявки (0)»"],
  ["Согласование цены и сроков", "Чат, привязанный к заказу (заявлено)", "order_proposals: предложения с ценой/сроком до оплаты", "Реализовано как отдельная сущность", "Сохранено (в новом)", "БД-схема; e2e сценарий B"],
  ["Подтверждение оплаты", "«Подтверждение получения оплаты — в кабинете»", "direct_settlements: исполнитель подтверждает фактическое получение; платформа деньги не удерживает", "Модель совпадает с бизнес-правилами (ТЗ §6.1)", "Сохранено", "БД-схема; /payment страница"],
  ["Производство и передача", "«Фото готовности перед передачей» (заявлено)", "order_fulfilment миграция: статусы, фото готовности, споры (order_disputes)", "Реализовано в новом", "Сохранено (в новом)", "схема БД; полный цикл — частично проверено"],
  ["Статистика/финансы исполнителя", "Заявлена аналитика; подтверждений нет", "Кабинет: заказы, отзывы; финансовая витрина минимальна", "Без выдуманной аналитики", "Частично сохранено", "браузер: кабинет кондитера"],
  ["Тарифы и условия участия", "Тарифы 990/2990 ₽, «от 5%», НПД 4%", "Не публикуются; в БД есть commission_rules (сервисный сбор 3%), в интерфейсе не активна", "Старые цифры не подтверждены для новой модели — вопрос владельцу", "Требует решения", "БД: 1 правило; UI не обещает цифр"],
  ["CRM и аналитика", "Заявлено в лендинге", "Не реализовано и не обещается", "Не изображать то, чего нет", "Не переносить", "grep: нет в коде, нет в текстах"],
];
const M3 = [ // B2B, праздничная экосистема, информация
  ["Поставщики", "/supplier-shop пустой H1; /for-suppliers лендинг", "/partners#suppliers «В развитии» + категория «Ингредиенты» и расходники в каталоге", "Пустые заглушки заменены честным направлением", "Переработано", "curl 200 /partners; e2e-сценарий E"],
  ["Магазин декора", "/decor-shop: 17+ товаров с ценами", "Расходники и ингредиенты в каталоге (мастика, мешок, коробка бенто, топперы); legacy-redirect decor-shop → partners#suppliers", "Часть позиций сохранена в каталоге", "Частично сохранено", "каталог: карточки расходников; curl"],
  ["Тендеры", "/tenders: 8 тендеров с бюджетами 15–150 тыс. ₽ (фиктивные)", "/partners#corporate «В развитии»; legacy-redirect tenders → partners#corporate", "Фиктивные тендеры не переносились; направление сохранено как будущее", "Не переносить (содержимое)", "curl; next.config redirects"],
  ["Корпоративные заказы", "/corporate-events: 5 «предстоящих» событий", "/partners#corporate с честным описанием («отдельного контура ещё нет»)", "Фиктивные события не переносились", "Не переносить (содержимое)", "curl 200"],
  ["Площадки", "/venues: 4 площадки (фиктивные)", "/partners#venues «В развитии»", "Фиктивный каталог не переносился", "Не переносить (содержимое)", "curl 200"],
  ["Доставка и курьеры", "Обещания «от 300 ₽», «бесплатно от 3000 ₽»", "/delivery: самовывоз/курьер/ПВЗ без выдуманных цифр; курьеры — /partners#couriers «В развитии»", "Тарифы доставки не подтверждены — не обещаются", "Переработано", "curl 200; браузер"],
  ["О нас", "/about честный: «что работает» и «планы»", "/about: оплата/защита, поставщикам, партнёрам лояльности, контакты (чат+AI)", "Сравнимая честность; без вымышленной команды", "Сохранено", "curl 200"],
  ["Юр-документы", "5 документов через /about?legal=…", "/privacy, /terms (+ #disputes: возвраты и споры); оферт/согласие/cookies нет", "Три документа отсутствуют — нужны от владельца", "Частично сохранено", "curl 200; e2e-ссылка /terms#disputes"],
  ["FAQ", "/help и /faq — полный дубль", "Один /faq: 12 вопросов, включая расчёты и участие платформы", "Дубль устранён структурой", "Переработано", "браузер: 12 details; curl"],
  ["Контакты", "8 email + 8 телефонов городов (вымышленные)", "Чат поддержки (9:00–21:00) + AI 24/7; без выдуманных реквизитов", "Недостоверные реквизиты не переносились", "Переработано", "браузер /about#contact"],
  ["Telegram-бот", "/telegram-bot: QR и «открыть в Telegram»", "«В развитии» на /partners#telegram (health: Telegram не настроен)", "Промо неработающего не переносилось", "Не переносить (промо)", "/api/health: not configured"],
  ["SEO/канонические адреса", "canonical → localhost:3000", "metadataBase из APP_URL (в production задаётся при сборке; в preview — 127.0.0.1)", "Механизм исправлен на env-базу; финальный домен задаётся при деплое", "Переработано", "src/lib/seo.ts; ТЗ §6"],
];

// ═══════════ СБОРКА ═══════════
const pgSize = { width: 11906, height: 16838 };
const pgMargin = { top: 1440, bottom: 1440, left: 1701, right: 1417 };
const footerNum = () => new Footer({
  children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: [PageNumber.CURRENT], size: 18, color: "808080", font: FONT })] })],
});
const headerTitle = () => new Header({
  children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "Conditera — инвентаризация и восстановление", size: 18, color: "808080", font: FONT })] })],
});

const bodyChildren = [
  h1("1. Резюме"),
  bodyRuns([
    { text: "Проведена полная инвентаризация двух версий Conditera: старой витрины «Уездный кондитер» (preview-chat-b8b5eea7…space-z.ai, dev-инстанс Next.js+Supabase) и нового проекта Conditera Cake Studio (preview-chat-f2a51740…space-z.ai, локально — /home/z/my-project/sait_new/conditera, ветка main, 40 страниц-маршрутов). " },
    { text: "Новый проект сохраняет и развивает работающую модель старого (прямой расчёт без эскроу, честные данные), устраняет его главные дефекты — мок-статистику, ссылки-заглушки и фиктивные разделы — и дополняет потерянные при переносе полезные разделы честными страницами направления.", bold: false },
  ]),
  body("В этой работе восстановлены: раздел акций, подарочные сертификаты, блог и истории мастеров (все — как честно обозначенные направления «В развитии» без фиктивного содержимого), расширена поддержка быстрыми ссылками над живым чатом, добавлен отсутствовавший h1 на странице «Опишите желание», в футер введены три новые навигационные точки, а карточка сертификатов на странице партнёров получила рабочий переход. Для новых разделов добавлен отдельный e2e-спек: 14 проверок, полный регресс 18/18, unit-тесты и сборка проходят без ошибок. Все восстановленные страницы проверены в реальном браузере на пяти разрешениях (360–1440 px) — горизонтальных переполнений нет."),
  body("Push в удалённый репозиторий не выполнен: предоставленный токен GitHub API отклоняется (HTTP 401 Bad credentials — проверено curl-запросом к api.github.com/user в момент работы), и ни у основного, ни у вложенного репозитория не настроен remote. Изменения закоммичены локально (f8463a6 — выравнивание поиска, 224a4fd — восстановление разделов)."),

  h1("2. Идентификация проектов и сохранность изменений"),
  caption("Таблица 1. Идентификация"),
  makeTable(["Параметр", "Старый проект", "Новый проект"], [22, 39, 39], [
    ["Публичная ссылка", "preview-chat-b8b5eea7-38dd-4df5-a6f3-a4af36a0d367.space-z.ai", "preview-chat-f2a51740-19a6-43ad-b95a-2d5251d17918.space-z.ai"],
    ["Бренд в интерфейсе", "«Уездный кондитер» (сервисное имя conditera)", "Conditera Cake Studio (логотип не менялся)"],
    ["Локальный путь", "вне рабочей области (только URL)", "/home/z/my-project/sait_new/conditera"],
    ["Ветка / HEAD", "dev-инстанс, версия 2.0.0-dev", "main, HEAD dc672e8 → f8463a6 → 224a4fd"],
    ["Состояние рабочей директории", "—", "Предсуществующие правки документации и runtime/pg не тронуты и в коммиты не включены"],
    ["Соответствие новой ссылке", "—", "Локальная сборка соответствует: маршруты, тексты и данные совпадают с проверкой публичного URL"],
  ]),
  body("Активная работа велась только в новом проекте. Разрушительные операции (reset, clean, rebase, merge, push, удаление файлов) не выполнялись; изменения БД ограничены добавлением трёх навигационных пунктов в menu_items тем же идемпотентным способом, что и seed-скрипт проекта. Таблица существующих сущностей и миграций не изменялась."),

  h1("3. Матрица переноса (материал 1)"),
  body("Статусы: Сохранено — присутствует в новом; Переработано — функция сохранена, реализация иная; Частично сохранено — присутствует часть; Отсутствует — полезный элемент не найден; Не работает — отображается, но действие не работает; Не переносить — противоречит актуальной модели или недостоверно; Требует решения — неоднозначность уровня владельца продукта. Каждый раздел проверён отдельно; группы меню не объединялись. Наличие ссылки не считалось доказательством работающей функции: каждый элемент проверён по цепочке меню → страница → действие → API → БД."),
  caption("Таблица 2. Покупательские разделы"),
  makeTable(["Раздел", "Старый проект", "Новый проект", "Что изменилось", "Решение", "Проверка"], [12, 20, 20, 18, 12, 18], M1, { size: 16 }),
  caption("Таблица 3. Разделы для кондитеров и мастерских"),
  makeTable(["Раздел", "Старый проект", "Новый проект", "Что изменилось", "Решение", "Проверка"], [12, 20, 20, 18, 12, 18], M2, { size: 16 }),
  caption("Таблица 4. B2B, праздничная экосистема и информационные разделы"),
  makeTable(["Раздел", "Старый проект", "Новый проект", "Что изменилось", "Решение", "Проверка"], [12, 20, 20, 18, 12, 18], M3, { size: 16 }),

  h1("4. Реестр восстановленных элементов (материал 2)"),
  body("Каждый элемент встроен в навигацию и проверен по цепочке пункт меню → страница → содержание → действие → результат. Ниже — фактический результат и способ проверки."),
  caption("Таблица 5. Восстановленные элементы"),
  makeTable(["Элемент", "Назначение", "Путь и изменения", "Фактический результат и проверка"], [16, 22, 30, 32], [
    ["Акции и спецпредложения", "Дать витрине коммерческую динамику: скидки и наборы кондитеров", "/promotions — новая страница; бейдж «В развитии», приглашение кондитерам через поддержку; legacy-redirect /promotions снят", "200; e2e: заголовок, бейдж, переход из футера (desktop+mobile); браузер 1440/390 без переполнений"],
    ["Подарочные сертификаты", "Подарок «на выбор» без конкретного изделия", "/gift-certificates — новая страница; планируемая механика, честное «не продаются и не принимаются»; карточка на /partners получила ссылку «Подробнее»", "200; e2e ×2 + переход из /partners#certificates; браузер"],
    ["Блог и истории мастеров", "Контент и доверие: истории, кейсы, советы", "/blog — новая страница; рубрики старого блога (Бизнес, Кейсы, Советы, Тренды); ссылка на работающие рецепты", "200; e2e ×2 (заголовок + бейдж + футер); браузер"],
    ["Поддержка: быстрые ответы", "Сократить путь к ответу на типовой вопрос", "/support — блок из 5 ссылок (FAQ, оплата, доставка, споры, AI) над живым чатом socket.io", "e2e: все ссылки видны в main, чат даёт гостю честный экран входа (desktop+mobile)"],
    ["h1 страницы желания", "SEO-структура и заголовок первого уровня", "/wish — h1 «Опишите желание» добавлен на уровне страницы", "e2e ×2: heading level 1 с текстом «Опишите желание»; браузер: h1 виден"],
    ["Навигация футера", "Доступ к новым разделам без перегрузки шапки", "menu_items: +3 пункта в колонку «Покупателям» (seed.mjs + идемпотентный INSERT в живую БД)", "браузер: «Акции», «Подарочные сертификаты», «Блог» в футере; e2e-переходы из футера проходят"],
    ["Согласованность маршрутов", "Реальные страницы вместо редиректов на них", "next.config: сняты legacy-редиректы /promotions, /blog, /gift-certificates; остальные 13 сохранены", "e2e «legacy-редиректы»: cake-builder→constructor, ready-made→catalog; /promotions больше не редиректится"],
  ]),
  body("Связь с данными: новые страницы не создают новых сущностей и не пишут в БД — их назначение честно обозначить направления; навигационные пункты добавлены в существующую таблицу menu_items по паттерну проекта. Проверка данных выполнена прямой выборкой: reviews (4, все approved), loyalty_accounts (2) и loyalty_transactions (2), cities (6), products (23, из них 4 услуги), recipes (3), menu_items (+3)."),

  h1("5. Реестр исключений (материал 3)"),
  body("Не переносились элементы, противоречащие актуальной модели Conditera или недостоверные по источнику. Это осознанное решение, а не потеря функции."),
  caption("Таблица 6. Исключения и причины"),
  makeTable(["Элемент старого проекта", "Причина исключения", "Что вместо этого"], [30, 38, 32], [
    ["Статистика-мок главной (0/0/0/—, бейдж «src: mock»)", "Счётчики не связаны с БД и дезориентируют покупателя", "Честная статистика витрины из БД нового проекта"],
    ["Фиктивные тендеры (8 заявок с бюджетами 15–150 тыс. ₽) и корпоративные события (5)", "Данные не привязаны к реальным заказчикам; имитация ликвидности запрещена (ТЗ §6.2, §9)", "/partners#corporate «В развитии»; приглашение партнёров к пилоту"],
    ["Каталог площадок (4 объекта) и фиктивные витрины услуг", "Бронирование и витрина без исполнителей создают ложное ожидание", "/partners#venues «В развитии»; реальные услуги кондитеров в каталоге"],
    ["Тарифы 990/2990 ₽, «от 5%», НПД-отчётность", "Цифры не подтверждены для новой модели; налоговые обещания — юридически значимы", "Принципы участия без цифр; сервисный сбор — вопрос владельцу (см. раздел 9)"],
    ["Вымышленные реквизиты: 8 email, 8 телефонов городов", "Недостоверные сведения о компании", "Честные каналы: чат поддержки и AI-помощник"],
    ["Промо Telegram-бота с QR", "Telegram не настроен (health: not configured)", "Планируемое направление на /partners#telegram"],
    ["Дубль FAQ (/help = /faq)", "Один факт — один источник истины", "Единственный /faq"],
    ["Фильтры вкусов, диет, рассрочка 0%", "Нет подтверждённой бизнес-логики за фильтрами", "Базовые фильтры каталога; расширение — при появлении данных"],
    ["Старые обещания доставки «от 300 ₽», «бесплатно от 3000 ₽»", "Тарифы не подтверждены исполнителями", "Описание способов доставки без цифр"],
  ]),

  h1("6. Карта пользовательских маршрутов (материал 4)"),
  body("Сценарии проверены реальными действиями в браузере и e2e-прогоном через реальный интерфейс. Ни один тест не составлен так, чтобы проходить при любом результате: каждый шаг проверяет конкретное ожидание (URL, статус, текст, код ответа)."),
  caption("Таблица 7. Сценарии и результат"),
  makeTable(["Сценарий", "Маршрут", "Как проверен", "Результат"], [16, 30, 26, 28], [
    ["A. Покупатель", "Главная → описание желания (текст, бюджет 3000 ₽) → подбор с реальными карточками → каталог → корзина → заказ → кабинет", "e2e purchase-path: регистрация нового пользователя, заполнение формы, клики по реальным кнопкам", "POST /api/orders 201; заказ виден в кабинете; 18/18 тестов"],
    ["B. Готовое изделие", "/catalog?type=good → карточка → «В корзину» → /checkout → серверная проверка цены → прямой расчёт", "Тот же e2e; кнопка карточки и оформление по реальным полям", "Заказ создан; цена проверена сервером; эскроу не участвует"],
    ["C. Заказ услуги", "Каталог услуг → карточка услуги с единицей цены → заявка", "браузер: услуги с явными единицами (1800 ₽/участник; 5000 ₽ + 1200 ₽/час; 34 000 ₽)", "Формат цен однозначен; заявка ведёт в рабочий сценарий"],
    ["D. Кондитер", "Вход исполнителя → кабинет → каталог «+ Новая карточка» → мастерская: заявки и предложения", "браузер: вход демо-кондитера (seed-аккаунт), 12 карточек витрины, таб «Заявки (0)»", "Исполнитель управляет сам; заявки честно пусты без покупателей"],
    ["E. Профессиональные направления", "Главная «Экосистема» → /partners: якоря поставщики/корпоратив/площадки/курьеры → сертификаты", "браузер + e2e: переход из карточки сертификатов на /gift-certificates", "Доступное и развивающееся различимо; переходы работают"],
    ["F. Информационные", "Рецепты → рецепт; FAQ → вопрос; контакты → канал связи; блог → рубрики", "браузер: открыт /recipes/[id] «Зефир…», 12 вопросов FAQ, /about#contact", "Материалы открываются; связь — чат и AI (без фиктивных реквизитов)"],
  ]),

  h1("7. Доказательства (материал 5)"),
  body("Скриншоты сохранены в /home/z/my-project/download/hc-restore: главные экраны новых разделов (d1440-promotions, d1440-gift-certificates, d1440-blog, d1440-support, d1440-wish) и мобильные версии (m390-promotions, m390-support), кабинет исполнителя (d1440-cabinet-catalog, d1440-workshop-anna). Скриншоты исправления поля поиска предыдущей задачи — в download/hc-fix."),
  caption("Таблица 8. Автоматизированные проверки"),
  makeTable(["Проверка", "Результат", "Команда/способ"], [34, 22, 44], [
    ["TypeScript (tsc --noEmit)", "0 ошибок", "npx tsc --noEmit"],
    ["Сборка", "0 ошибок", "npm run build (после каждого шага правок)"],
    ["Unit-тесты", "всё ок", "npm test"],
    ["E2E Playwright: полный регресс", "18 passed (0 failed)", "npx playwright test (desktop + mobile проекты)"],
    ["E2E восстановленных разделов", "14 passed", "tests/restored-sections.spec.ts"],
    ["Переполнения по разрешениям", "0 из 35 комбинаций (5 разрешений × 7 страниц)", "agent-browser: scrollWidth ≤ clientWidth"],
    ["Заголовки h1", "Корректны на всех проверенных страницах, включая /wish", "браузер: document.querySelector('h1')"],
    ["БД-согласованность", "4 отзыва approved, привязаны к товарам и авторам; рейтинг = avg по approved", "psql выборки; src/lib/catalog-search.ts"],
    ["Бизнес-правила расчётов", "Эскроу выключен; /payment описывает прямой расчёт и подтверждение исполнителем", "/api/health: direct_settlement=true; страница /payment"],
  ]),
  body("Ветки и коммиты: репозиторий sait_new, ветка main; коммиты f8463a6 «fix(conditera): placeholder поиска в шапке не пересекается с иконкой лупы» и 224a4fd «feat(conditera): восстановление полезных разделов старой витрины как честных «В развитии»». Diff изменённых файлов этой работы: три новые страницы (src/app/promotions, gift-certificates, blog), правки src/app/support/page.tsx, src/app/wish/page.tsx, src/app/partners/page.tsx, src/components/site-footer.tsx, scripts/seed.mjs, next.config.ts и новый tests/restored-sections.spec.ts. CI недоступен из среды — удалённый репозиторий не настроен; факт указан явно."),
  body("Браузер и способ проверки: headless Chrome (agent-browser) на работающем приложении next start по адресу 127.0.0.1:3000; публичные ссылки старого и нового проектов проверены curl-обходом (статусы HTTP) и WebFetch-инвентаризацией содержимого. Разрешения визуальной приёмки: 1440×900, 1024×768, 768×1024, 390×844, 360×800."),

  h1("8. Остаточные проблемы и вопросы владельцу (материал 6)"),
  body("Ниже — только действительно нерешённое, с причиной и влиянием на пользователя. Технических блокеров в восстановленных разделах нет."),
  li("Тарифы и сервисный сбор. В БД есть правило «Сервисный сбор платформы (прямой расчёт)» 3%, но в интерфейсе оно не активно, старые цифры (990/2990 ₽, «от 5%») недостоверны для новой модели. Влияние: исполнители не видят экономику участия. Требуется решение владельца о публикуемой модели.", "res1"),
  li("Оферта, согласие на обработку персональных данных, cookies. В новом проекте есть /privacy и /terms (включая споры и возвраты), но три документа отсутствуют. Переносить тексты старого без юридической экспертизы нельзя. Влияние: формальная неполнота правового контура.", "res2"),
  li("Реквизиты компании. Старые email и телефоны вымышленные; новый проект не публикует реквизиты вовсе. Влияние: часть пользователей ожидает классические контакты. Требуются реальные данные владельца.", "res3"),
  li("Перенос девяти статей блога. Тексты доступны только внутри старого JS-приложения (адреса статей в SSR не извлекаются); выборочный перенос исказил бы авторский текст. Влияние: блог запущен без архивных материалов. При необходимости — ручной перенос.", "res4"),
  li("Финальный SEO-домен. metadataBase берётся из APP_URL при production-сборке; в предпросмотре канонические ссылки указывают на локальный адрес. Влияние: на SEO публичной версии; задаётся при деплое (задокументировано в src/lib/seo.ts).", "res5"),
  li("Push в удалённый репозиторий не выполнен: токен отклоняется GitHub (401 Bad credentials, проверено повторно в этой сессии), remote не настроен ни в одном из репозиториев. Влияние: изменения доступны только локально.", "res6"),

  h1("9. Статусы достоверности"),
  body("Подтверждено (исходный код, БД, HTTP-статусы, браузер): состав маршрутов нового проекта; состояние БД (отзывы, лояльность, города, товары); модель расчётов; все перечисленные дефекты старого проекта (мок-статистика, заглушки, 404-лист, фиктивные витрины)."),
  body("Реализовано и проверено: /promotions, /gift-certificates, /blog, быстрые ссылки поддержки, h1 на /wish, пункты футера, снятие трёх legacy-редиректов, переход из /partners на сертификаты; e2e 14 проверок нового спека и 18/18 полного регресса; визуальная приёмка на пяти разрешениях."),
  body("Частично проверено: полный цикл заказа до подтверждения оплаты и фото готовности (e2e доводит до создания заказа и кабинета; продакшн-сценарий подтверждения оплаты исполнителем проверен на уровне схемы БД и страницы /payment); кабинет покупателя проверен e2e-прогоном, кабинет исполнителя — интерактивно на демо-аккаунте."),
  body("Не проверено: рендер публичного предпросмотра нового сайта после коммита (публичный preview пересобирается платформой независимо от локальной среды); поведение в MS Word у сгенерированного отчёта ограничено автопроверкой и PDF-превью; CI недоступен."),
  body("Требует решения владельца продукта: тарифная модель и публикация сервисного сбора; оферта, согласие на ПД, cookies; реальные реквизиты компании; налоговая модель для исполнителей; финальный домен и настройка remote для push."),
];

const doc = new Document({
  styles: { default: { document: {
    run: { font: { ascii: "Times New Roman", eastAsia: "SimSun" }, size: 24, color: "000000" },
    paragraph: { spacing: { line: 312 } },
  }}},
  numbering: { config: [
    { reference: "res-list", levels: [{ level: 0, format: "decimal", text: "%1.", alignment: "left", style: { paragraph: { indent: { left: 720, hanging: 360 } } } }] },
  ]},
  sections: [
    { // Секция 1: обложка — без номера
      properties: { page: { size: pgSize, margin: { top: 0, bottom: 0, left: 0, right: 0 } } },
      children: buildCoverR1({
        title: "Conditera: инвентаризация и восстановление",
        titleLinesOverride: ["Conditera: инвентаризация", "и восстановление"],
        titlePtOverride: 34,
        subtitle: "Сравнение старой и новой версий, матрица переноса, восстановленные разделы и проверки",
        englishLabel: "CONDITERA CAKE STUDIO",
        metaLines: [
          "Старый проект: «Уездный кондитер» (preview-b8b5eea7…)",
          "Новый проект: Conditera (preview-f2a51740…), ветка main",
          "Коммиты: f8463a6, 224a4fd",
          "Дата: 25 декабря 2026",
        ],
        footerLeft: "Отчёт по комплексной задаче",
        footerRight: "Декабрь 2026",
        palette: { bg: P.bg, accent: P.accent, titleColor: P.cover.titleColor, subtitleColor: P.cover.subtitleColor, metaColor: P.cover.metaColor, footerColor: P.cover.footerColor },
      }),
    },
    { // Секция 2: TOC — римские
      properties: { type: SectionType.NEXT_PAGE, page: { size: pgSize, margin: pgMargin, pageNumbers: { start: 1, formatType: NumberFormat.UPPER_ROMAN } } },
      headers: { default: headerTitle() }, footers: { default: footerNum() },
      children: [
        new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 480, after: 360 }, children: [new TextRun({ text: "Содержание", bold: true, size: 32, font: { ascii: "Times New Roman", eastAsia: "SimHei" } })] }),
        new TableOfContents("Содержание", { hyperlink: true, headingStyleRange: "1-2" }),
        new Paragraph({ spacing: { before: 200 }, children: [new TextRun({ text: "Примечание: содержание построено на полях документа. После правок обновите номера страниц: правый клик по содержанию → «Обновить поле».", italics: true, size: 18, color: "888888", font: FONT })] }),
        // PageBreak здесь не нужен: тело в отдельной секции nextPage (двойной разрыв = пустая страница)
      ],
    },
    { // Секция 3: тело — арабские с 1
      properties: { type: SectionType.NEXT_PAGE, page: { size: pgSize, margin: pgMargin, pageNumbers: { start: 1, formatType: NumberFormat.DECIMAL } } },
      headers: { default: headerTitle() }, footers: { default: footerNum() },
      children: bodyChildren,
    },
  ],
});

Packer.toBuffer(doc).then(buf => {
  fs.writeFileSync("/home/z/my-project/download/Conditera-инвентаризация-и-восстановление.docx", buf);
  console.log("OK docx written");
});
