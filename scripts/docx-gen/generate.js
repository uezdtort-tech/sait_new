// Документ «Conditera: фактическое состояние экосистемы» — docx skill, R1 cover (DM-1), TOC, таблицы, карты.
const {
  Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType, Table, TableRow, TableCell,
  WidthType, BorderStyle, ShadingType, TableLayoutType, ImageRun, PageBreak, Header, Footer,
  PageNumber, NumberFormat, TableOfContents, LevelFormat,
} = require('docx');
const fs = require('fs');

// ── Палитра DM-1 (Deep Cyan — технический документ) ──
const P = {
  bg: '162235', accent: '37DCF2',
  titleColor: 'FFFFFF', subtitleColor: 'B0B8C0', metaColor: '90989F', footerColor: '687078',
  tableHeaderBg: '1B6B7A', tableHeaderText: 'FFFFFF', accentLine: '1B6B7A', innerLine: 'C8DDE2', surface: 'EDF3F5',
};

// ── calcTitleLayout / splitTitleLines / calcCoverSpacing (из design-system) ──
function splitTitleLines(title, charsPerLine) {
  if (title.length <= charsPerLine) return [title];
  const breakAfter = new Set([...'，。、；：！？', ...'的与和及之在于为', ...'-_—–·/', ...' \t']);
  const lines = [];
  let remaining = title;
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
    const last = lines.pop();
    lines[lines.length - 1] += ' ' + last;
  }
  return lines;
}
function calcTitleLayout(title, maxWidthTwips, preferredPt = 40, minPt = 24) {
  const charWidth = (pt) => pt * 20;
  const charsPerLine = (pt) => Math.floor(maxWidthTwips / charWidth(pt));
  let titlePt = preferredPt, lines;
  while (titlePt >= minPt) {
    const cpl = charsPerLine(titlePt);
    if (cpl < 2) { titlePt -= 2; continue; }
    lines = splitTitleLines(title, cpl);
    if (lines.length <= 3) break;
    titlePt -= 2;
  }
  if (!lines || lines.length > 3) { lines = splitTitleLines(title, charsPerLine(minPt)); titlePt = minPt; }
  return { titlePt, titleLines: lines };
}
function calcCoverSpacing(params) {
  const { titleLineCount = 1, titlePt = 36, hasSubtitle = false, hasEnglishLabel = false,
    metaLineCount = 0, fixedHeight = 800, pageHeight = 16838, marginTop = 0, marginBottom = 0 } = params;
  const SAFETY = 1200;
  const usableHeight = pageHeight - marginTop - marginBottom - SAFETY;
  const titleHeight = titleLineCount * (titlePt * 23 + 200);
  const subtitleHeight = hasSubtitle ? (12 * 23 + 600) : 0;
  const englishLabelHeight = hasEnglishLabel ? (9 * 23 + 600) : 0;
  const metaHeight = metaLineCount * (10 * 23 + 100);
  const implicitParaHeight = 3 * 300;
  const contentHeight = titleHeight + subtitleHeight + englishLabelHeight + metaHeight + fixedHeight + implicitParaHeight;
  const remainingSpace = usableHeight - contentHeight;
  const safeRemaining = Math.max(remainingSpace, 400);
  const FOOTER_MIN = 800;
  const rawTop = Math.floor(safeRemaining * 0.45);
  const rawBottom = Math.floor(safeRemaining * 0.45);
  const bottomSpacing = Math.max(rawBottom, FOOTER_MIN);
  const topSpacing = Math.max(rawTop - Math.max(0, FOOTER_MIN - rawBottom), 400);
  return { topSpacing, midSpacing: Math.max(safeRemaining - topSpacing - bottomSpacing, 0), bottomSpacing };
}

// ── Cover R1 ──
const allNoBorders = { top: { style: BorderStyle.NONE, size: 0 }, bottom: { style: BorderStyle.NONE, size: 0 }, left: { style: BorderStyle.NONE, size: 0 }, right: { style: BorderStyle.NONE, size: 0 }, insideHorizontal: { style: BorderStyle.NONE, size: 0 }, insideVertical: { style: BorderStyle.NONE, size: 0 } };
const noBorders = { top: { style: BorderStyle.NONE, size: 0 }, bottom: { style: BorderStyle.NONE, size: 0 }, left: { style: BorderStyle.NONE, size: 0 }, right: { style: BorderStyle.NONE, size: 0 } };

// Для кириллицы/латиницы: пословный перенос, ширина символа ~ pt*11 twips (уже, чем CJK)
function calcTitleLayoutCyr(title, maxWidthTwips, preferredPt = 40, minPt = 24) {
  const charW = (pt) => pt * 11;
  const cpl = (pt) => Math.floor(maxWidthTwips / charW(pt));
  let titlePt = preferredPt, lines = [title];
  while (titlePt >= minPt) {
    const n = cpl(titlePt);
    if (n < 4) { titlePt -= 2; continue; }
    const words = title.split(/\s+/);
    lines = [];
    let cur = '';
    for (const w of words) {
      if ((cur + ' ' + w).trim().length <= n) cur = (cur + ' ' + w).trim();
      else { if (cur) lines.push(cur); cur = w; }
    }
    if (cur) lines.push(cur);
    if (lines.length <= 3) break;
    titlePt -= 2;
  }
  return { titlePt, titleLines: lines };
}

function buildCoverR1(config) {
  const padL = 1200, padR = 800;
  const availableWidth = 11906 - padL - padR - 300;
  const { titlePt, titleLines } = calcTitleLayoutCyr(config.title, availableWidth, 40, 24);
  const titleSize = titlePt * 2;
  const spacing = calcCoverSpacing({
    titleLineCount: titleLines.length, titlePt,
    hasSubtitle: !!config.subtitle, hasEnglishLabel: !!config.englishLabel,
    metaLineCount: (config.metaLines || []).length, fixedHeight: 400,
  });
  const accentLeft = { style: BorderStyle.SINGLE, size: 8, color: P.accent, space: 12 };
  const children = [];
  children.push(new Paragraph({ spacing: { before: spacing.topSpacing } }));
  if (config.englishLabel) {
    children.push(new Paragraph({
      indent: { left: padL, right: padR }, spacing: { after: 500 },
      border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: P.accent, space: 8 } },
      children: [new TextRun({ text: config.englishLabel.split('').join('  '), size: 18, color: P.accent, font: { ascii: 'Calibri', eastAsia: 'SimHei' }, characterSpacing: 40 })],
    }));
  }
  for (let i = 0; i < titleLines.length; i++) {
    children.push(new Paragraph({
      indent: { left: padL },
      spacing: { after: i < titleLines.length - 1 ? 100 : 300, line: Math.ceil(titlePt * 23), lineRule: 'atLeast' },
      children: [new TextRun({ text: titleLines[i], size: titleSize, bold: true, color: P.titleColor, font: { eastAsia: 'SimHei', ascii: 'Arial' } })],
    }));
  }
  if (config.subtitle) {
    children.push(new Paragraph({
      indent: { left: padL }, spacing: { after: 800 },
      children: [new TextRun({ text: config.subtitle, size: 24, color: P.subtitleColor, font: { eastAsia: 'Microsoft YaHei', ascii: 'Arial' } })],
    }));
  }
  for (const line of (config.metaLines || [])) {
    children.push(new Paragraph({
      indent: { left: padL + 200 }, spacing: { after: 80 }, border: { left: accentLeft },
      children: [new TextRun({ text: line, size: 24, color: P.metaColor, font: { eastAsia: 'Microsoft YaHei', ascii: 'Arial' } })],
    }));
  }
  children.push(new Paragraph({ spacing: { before: spacing.bottomSpacing } }));
  children.push(new Paragraph({
    indent: { left: padL, right: padR },
    border: { top: { style: BorderStyle.SINGLE, size: 2, color: P.accent, space: 8 } },
    spacing: { before: 200 },
    children: [
      new TextRun({ text: config.footerLeft || '', size: 16, color: P.footerColor, font: { ascii: 'Arial' } }),
      new TextRun({ text: '                                        ' }),
      new TextRun({ text: config.footerRight || '', size: 16, color: P.footerColor, font: { ascii: 'Arial' } }),
    ],
  }));
  return [new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    layout: TableLayoutType.FIXED, borders: allNoBorders,
    rows: [new TableRow({
      height: { value: 16838, rule: 'exact' },
      children: [new TableCell({ shading: { type: ShadingType.CLEAR, fill: P.bg }, borders: noBorders, children })],
    })],
  })];
}

// ── Хелперы body ──
const FONT_BODY = { ascii: 'Calibri', eastAsia: 'Microsoft YaHei' };
const FONT_HEAD = { ascii: 'Arial', eastAsia: 'SimHei' };

function h1(text) {
  return new Paragraph({ heading: HeadingLevel.HEADING_1, spacing: { before: 360, after: 200, line: 312 }, children: [new TextRun({ text, size: 32, bold: true, color: '1F2937', font: FONT_HEAD })] });
}
function h2(text) {
  return new Paragraph({ heading: HeadingLevel.HEADING_2, spacing: { before: 280, after: 160, line: 312 }, children: [new TextRun({ text, size: 26, bold: true, color: '1F2937', font: FONT_HEAD })] });
}
function para(text, opts = {}) {
  return new Paragraph({
    alignment: AlignmentType.JUSTIFIED, spacing: { line: 312, after: 120 },
    children: [new TextRun({ text, size: 22, color: '1F2937', font: FONT_BODY, ...opts })],
  });
}
function bullet(text) {
  return new Paragraph({
    alignment: AlignmentType.LEFT, spacing: { line: 312, after: 60 }, indent: { left: 360, hanging: 200 },
    children: [new TextRun({ text: '— ' + text, size: 22, color: '1F2937', font: FONT_BODY })],
  });
}
function cell(text, { header = false, width, surface = false, mono = false, bold = false } = {}) {
  return new TableCell({
    width: width ? { size: width, type: WidthType.PERCENTAGE } : undefined,
    shading: header ? { type: ShadingType.CLEAR, fill: P.tableHeaderBg } : surface ? { type: ShadingType.CLEAR, fill: P.surface } : undefined,
    margins: { top: 80, bottom: 80, left: 120, right: 120 },
    verticalAlign: 'center',
    children: [new Paragraph({
      alignment: AlignmentType.LEFT, spacing: { line: 276 },
      children: [new TextRun({
        text, size: header ? 21 : 20, bold: header || bold,
        color: header ? P.tableHeaderText : '1F2937',
        font: mono ? { ascii: 'Courier New', eastAsia: 'Microsoft YaHei' } : FONT_BODY,
      })],
    })],
  });
}
function table(headerCells, rows, widths) {
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE }, layout: TableLayoutType.FIXED,
    borders: {
      top: { style: BorderStyle.SINGLE, size: 6, color: P.accentLine }, bottom: { style: BorderStyle.SINGLE, size: 6, color: P.accentLine },
      left: { style: BorderStyle.NONE, size: 0 }, right: { style: BorderStyle.NONE, size: 0 },
      insideHorizontal: { style: BorderStyle.SINGLE, size: 2, color: P.innerLine }, insideVertical: { style: BorderStyle.NONE, size: 0 },
    },
    rows: [
      new TableRow({ tableHeader: true, cantSplit: true, children: headerCells }),
      ...rows.map((r) => new TableRow({ cantSplit: true, children: r })),
    ],
  });
}
function img(path, widthPx) {
  const buf = fs.readFileSync(path);
  const sizeOf = require('image-size');
  const dim = sizeOf.imageSize ? sizeOf.imageSize(buf) : sizeOf(buf);
  const targetW = widthPx; // px at 96dpi
  const targetH = Math.round((dim.height / dim.width) * targetW);
  return new Paragraph({
    alignment: AlignmentType.CENTER, spacing: { before: 160, after: 60 },
    children: [new ImageRun({ type: 'png', data: buf, transformation: { width: targetW, height: targetH } })],
  });
}
function caption(text) {
  return new Paragraph({
    alignment: AlignmentType.CENTER, spacing: { after: 200 },
    children: [new TextRun({ text, size: 18, italics: true, color: '6B7280', font: FONT_BODY })],
  });
}

// ── Контент ──
const W = [26, 30, 26, 18];
const body = [];

body.push(h1('1. Модель участников экосистемы'));
body.push(para('Единая интеллектуальная экосистема Conditera объединяет людей, организации, программных агентов и физические исполнители вокруг одной задачи: провести потребность человека от возникновения до подтверждённого результата и дальнейшего сопровождения. Модель участников построена так, что человек, агент и оборудование являются разными сущностями с разными полномочиями и источниками доверия: программа не может подтвердить поступление денег вместо человека, агент не может объявить оплату подтверждённой, а физический исполнитель фиксирует факты своей работы непосредственно в системе.'));
body.push(para('Ниже приведена фактическая модель участников: кто участвует в системе, чем оперирует и какие права имеет. Каждый элемент таблицы проверен работающими сценариями либо явно помечен как архитектурный слот — предусмотренное расширение без текущей реализации.'));
body.push(table(
  [cell('Участник', { header: true, width: W[0] }), cell('Роль в экосистеме', { header: true, width: W[1] }), cell('Полномочия и ограничения', { header: true, width: W[2] }), cell('Статус', { header: true, width: W[3] })],
  [
    [cell('Покупатель'), cell('Источник потребности; описывает желаемый результат, выбирает исполнителя, подтверждает получение'), cell('Создаёт заказы и обращения, заявляет об оплате (не подтверждение), оставляет отзыв, ведёт планы событий'), cell('работает', { bold: true })],
    [cell('Исполнитель — человек'), cell('Частный кондитер, студия, организация: производит и передаёт результат'), cell('Подтверждает фактическое поступление средств, статусы производства, фото готового, эко-факты'), cell('работает', { bold: true })],
    [cell('Организация'), cell('Юридическое лицо с сотрудниками и общей витриной'), cell('Владелец приглашает сотрудников; публикация от организации — в развитии'), cell('частично', { bold: true })],
    [cell('Администратор'), cell('Модерация, проверка исполнителей, споры, каталог, аудит'), cell('Решает споры, управляет ролями и модерацией; не вмешивается в финансовые факты сторон'), cell('работает', { bold: true })],
    [cell('AI-помощник'), cell('Сопровождение пользователя на всех этапах, работа с RAG-знаниями'), cell('Действует только через контролируемые инструменты с проверкой прав; не подтверждает оплату и не меняет цены'), cell('работает', { bold: true })],
    [cell('Физические исполнители (роботы, линии, доставка)'), cell('Самостоятельные участники с телеметрией и подтверждениями выполнения'), cell('Архитектурный слот: отдельная сущность executor, не смешивается с программными агентами'), cell('слот', { bold: true })],
    [cell('Обратная логистика и переработка'), cell('Приём, сортировка, восстановление, вторичные рынки'), cell('Слот: эко-журнал заказа уже фиксирует факты тары и упаковки для будущих сервисов'), cell('слот', { bold: true })],
  ],
  W
));

body.push(h1('2. Универсальный маршрут реализации потребности'));
body.push(para('Маршрут реализован на первом предметном сценарии — путь простого торта — и состоит из пяти фаз: потребность, предложение и согласование, расчёт и производство, результат и передача, сопровождение и ресурсы. Для каждого шага зафиксирован фактический путь: компонент интерфейса, API и таблицы базы данных. Шаги, не относящиеся к конкретной потребности, не требуются — например, возвратная тара актуальна для торта, но отсутствует для услуги выездного кондитера.'));
body.push(img('/home/z/my-project/download/conditera-cake-scenario.png', 460));
body.push(caption('Рис. 1. Сценарий «простой торт»: полный путь потребности с привязкой к коду'));
body.push(para('Ключевое правило маршрута — разделение заявления и факта. Заявление покупателя «я оплатил» создаёт статус payment_reported, но производство не начинается до подтверждения поступления средств исполнителем (payment_confirmed). Все переходы статусов проверяются на сервере функцией order_transition_allowed, повторные заявления не создают дублей благодаря идемпотентным ключам, а каждое значимое действие фиксируется в журнале статусов и аудите.'));

body.push(h1('3. Фактическая карта функций'));
body.push(para('Карта функций связывает пользовательский интерфейс, серверную логику и хранение данных. Такая связность — критерий готовности компонента: если какой-то участок пути отсутствует, функция не считается реализованной. Ниже приведены основные маршруты.'));
body.push(table(
  [cell('Функция', { header: true, width: W[0] }), cell('Интерфейс', { header: true, width: W[1] }), cell('API', { header: true, width: W[2] }), cell('Данные', { header: true, width: W[3] })],
  [
    [cell('Выбор города'), cell('CityPicker в шапке'), cell('GET /api/cities'), cell('cities', { mono: true })],
    [cell('Каталог и поиск'), cell('catalog/page'), cell('catalogSearch (SSR)'), cell('products, categories', { mono: true })],
    [cell('Сопутствующие товары'), cell('блок «С этим заказом»'), cell('product page (SSR)'), cell('products, categories', { mono: true })],
    [cell('Конструктор торта'), cell('cake-builder'), cell('/api/builder'), cell('cake_projects, cake_offers', { mono: true })],
    [cell('Заказ и прямой расчёт'), cell('кабинет, order-actions'), cell('/api/orders, payment/*'), cell('orders, direct_settlements', { mono: true })],
    [cell('Споры'), cell('order-actions, админ-панель'), cell('/api/orders/[id]/dispute, /api/admin/disputes'), cell('order_disputes', { mono: true })],
    [cell('Обслуживание заказа'), cell('OrderServiceEco в кабинете'), cell('POST /api/chat/threads (order_id)'), cell('chat_threads.kind=service', { mono: true })],
    [cell('Эко-журнал заказа'), cell('OrderServiceEco'), cell('/api/orders/[id]/eco'), cell('eco_events', { mono: true })],
    [cell('Планировщик событий'), cell('MomentsPanel'), cell('/api/moments/plans'), cell('event_plans, event_plan_items', { mono: true })],
    [cell('Организации'), cell('OrganizationPanel'), cell('/api/organizations'), cell('organizations, organization_members', { mono: true })],
    [cell('AI-помощник и RAG'), cell('assistant, голос'), cell('/api/assistant, /api/chat'), cell('rag-схема, pgvector', { mono: true })],
    [cell('Уведомления'), cell('кабинет, email, Telegram'), cell('outbox + worker'), cell('in_app_notifications, outbox_events', { mono: true })],
  ],
  W
));
body.push(para('Полномочия разграничены матрицей ролей: 30 ролей, 42 права, 203 связи, включая контуры conditera_app и conditera_migrator в базе данных. Строки данных защищены политиками RLS: стороны заказа видят споры и эко-события своего заказа, чужие участники получают отказ ещё на уровне базы, а не только приложения.'));

body.push(h1('4. Подсистемы, доведённые до рабочего состояния в этой итерации'));
body.push(h2('4.1. Обслуживание по заказу'));
body.push(para('Обращение по завершённому заказу создаёт service-тред в существующей чат-подсистеме с привязкой к заказу (chat_threads.kind = service, chat_threads.order_id). Это сознательное переиспользование: параллельная система сообщений не создана, обе стороны заказа и поддержка работают в одном журнале переписки. Доступ к треду проверяется на сервере для каждой стороны; посторонний пользователь получает отказ.'));
body.push(h2('4.2. Эко-журнал заказа'));
body.push(para('После передачи изделия жизненный цикл продолжается: стороны фиксируют факты обращения с ресурсами — возврат многоразовой тары, сдачу упаковки, сортировку отходов, запрос переработки (таблица eco_events). Записи неизменяемы, формируют журнал и видны обеим сторонам заказа. Это основа для будущих сервисов обратной логистики: когда в системе появятся исполнители приёма и переработки, они получат уже накопленные факты.'));
body.push(h2('4.3. Сопутствующие предложения из контекста'));
body.push(para('На карточке товара появилась секция «С этим заказом»: реальные активные позиции каталога из категории упаковки и декора, которые дополняют основную покупку. Предложения формируются из фактического контекста задачи, а не как рекламный набор: к торту предлагаются топпер, свечи и коробка с многоразовой тарой, каждая позиция — обычный товар корзины с серверным расчётом цены.'));
body.push(h2('4.4. Города, споры, планировщик, организации'));
body.push(para('Выбор города в шапке фильтрует каталог и список исполнителей по фактическому расположению. Споры переводят заказ в состояние disputed и разрешаются только администратором с обязательным обоснованием. Планировщик Personal Moments ведёт планы событий с задачами и явным переходом к заказу. Организации объединяют сотрудников вокруг общей витрины.'));

body.push(h1('5. Найденные и устранённые ошибки'));
body.push(para('Проверка велась по полному циклу каждого компонента: действие пользователя, серверная логика, данные, отображение результата. Обнаруженные ошибки устранены в месте причины и перепроверены.'));
body.push(bullet('Инициализация базы на чистом кластере: гранты контуров выполнялись до создания базы и падали; исправлен порядок в db-bootstrap.mjs (гранты после CREATE DATABASE), проверен одноразовый прогон.'));
body.push(bullet('Горизонтальное переполнение мобильной шапки 252px на экране 375px (элементы уходили за край): контейнер, лого, выбор города и кнопка входа переведены на компактные мобильные размеры; переполнение 0px, проверено в браузере.'));
body.push(bullet('Конфликт первичных ключей при добавлении товаров в сид: идентичность товара зависела от позиции массива; вычисление id переведено на фактическое состояние базы — существующий слаг обновляется, новый получает свободный id.'));
body.push(bullet('Сетка сценарной карты: статус-чипы выпадали из трёхколоночной сетки на отдельную строку; добавлена четвёртая колонка.'));
body.push(bullet('Незакрытый JSX-фрагмент в order-actions при добавлении блока спора — обнаружен компилятором типов, исправлен до сборки.'));

body.push(h1('6. Проверки и доказательства'));
body.push(para('Каждый компонент проверен одновременно визуально и функционально: реальный браузер, реальные клики, фактические записи в базе. Автоматические наборы покрывают сценарии целиком, визуальный набор проверяет вёрстку и действия в интерфейсе.'));
body.push(table(
  [cell('Набор проверок', { header: true, width: W[0] }), cell('Охват', { header: true, width: W[1] }), cell('Результат', { header: true, width: W[2] }), cell('Примечание', { header: true, width: W[3] })],
  [
    [cell('e2e-auth, e2e-profile, e2e-oauth'), cell('регистрация, вход, профиль, OAuth-редиректы'), cell('всё ок', { bold: true }), cell('включая негативные случаи')],
    [cell('e2e-gallery, e2e-builder'), cell('карточки, галерея, конструктор, офферы'), cell('всё ок', { bold: true }), cell('реальные загрузки в браузере')],
    [cell('e2e-support'), cell('поддержка и чат'), cell('всё ок', { bold: true }), cell('')],
    [cell('e2e-security'), cell('цена, чужие заказы, роли, повторные запросы'), cell('всё ок', { bold: true }), cell('22 негативных проверки')],
    [cell('e2e-features'), cell('города, споры, планы, организации'), cell('всё ок', { bold: true }), cell('31 проверка')],
    [cell('e2e-ecosystem'), cell('сопутствующие, service-треды, эко-журнал'), cell('всё ок', { bold: true }), cell('17 проверок')],
    [cell('e2e-visual-eco'), cell('браузер: клики, вёрстка, 375px'), cell('всё ок', { bold: true }), cell('скриншоты в download/preview')],
  ],
  W
));
body.push(img('/home/z/my-project/download/conditera-ecosystem-map.png', 440));
body.push(caption('Рис. 2. Карта экосистемы: слои системы и фактические статусы компонентов'));

body.push(h1('7. Ограничения и слоты развития'));
body.push(para('Честная граница между работающим и предусмотренным — обязательная часть состояния системы. Не реализовано и не приписано: роботизированные комплексы и телеметрия (архитектурный слот executor), обратная логистика как сервис, эскроу и эквайринг (отключённые будущие адаптеры), публикации от имени организации, взаиморасчёты платформы (комиссии, выплаты, тарифы), рекламные места и аналитика этапа 8. Эко-журнал и service-треды образуют данные, на которых эти слоты смогут запускаться без перестройки ядра.'));
body.push(para('Инфраструктурные ограничения песочницы: WhatsApp-каналы не подключены (нет учётных данных провайдера), Telegram-канал требует токена окружения, внешние платёжные адаптеры выключены по умолчанию. Все три случая отражены в конфигурации и не блокируют основные сценарии.'));

// ── Документ ──
const doc = new Document({
  styles: { default: { document: { run: { font: FONT_BODY, size: 22 } } } },
  numbering: { config: [] },
  features: { updateFields: true },
  sections: [
    // Обложка (без номера страницы)
    {
      properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 0, bottom: 0, left: 0, right: 0 } } },
      children: buildCoverR1({
        title: 'Conditera: фактическое состояние экосистемы',
        subtitle: 'Единая интеллектуальная экосистема реализации потребностей — модели, маршрут, карта функций',
        englishLabel: 'SYSTEM STATUS REPORT',
        metaLines: ['Дата: 21 декабря 2026', 'Версия продукта: 0.1.0 (dev, stage live)', 'Основание: первый предметный сценарий «простой торт»'],
        footerLeft: 'Conditera · сладкие моменты в красивом формате',
        footerRight: 'внутренний документ',
        palette: P,
      }),
    },
    // Оглавление (римская нумерация)
    {
      properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1134, bottom: 1134, left: 1197, right: 1197 }, pageNumbers: { start: 1, formatType: NumberFormat.LOWER_ROMAN } } },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: '', size: 18 }), new TextRun({ children: [PageNumber.CURRENT], size: 18 })] })] }) },
      children: [
        new Paragraph({ heading: HeadingLevel.HEADING_1, spacing: { before: 200, after: 240, line: 312 }, children: [new TextRun({ text: 'Оглавление', size: 32, bold: true, color: '1F2937', font: FONT_HEAD })] }),
        new TableOfContents('Оглавление', { hyperlink: true, headingStyleRange: '1-2' }),
        new Paragraph({ spacing: { before: 200 }, children: [new TextRun({ text: 'Для обновления номеров страниц щёлкните по оглавлению правой кнопкой мыши и выберите «Обновить поле».', size: 18, italics: true, color: '9CA3AF', font: FONT_BODY })] }),
        new Paragraph({ children: [new PageBreak(), new TextRun({ text: '', size: 2 })] }),
      ],
    },
    // Основной текст (арабская нумерация с 1)
    {
      properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1134, bottom: 1134, left: 1197, right: 1197 }, pageNumbers: { start: 1, formatType: NumberFormat.DECIMAL } } },
      headers: { default: new Header({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, border: { bottom: { style: BorderStyle.SINGLE, size: 2, color: P.accentLine, space: 4 } }, children: [new TextRun({ text: 'Conditera — фактическое состояние экосистемы', size: 16, color: '9CA3AF', font: FONT_BODY })] })] }) },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: [PageNumber.CURRENT], size: 18, color: '6B7280', font: FONT_BODY })] })] }) },
      children: body,
    },
  ],
});

Packer.toBuffer(doc).then((buf) => {
  fs.writeFileSync('/home/z/my-project/download/Conditera-ecosystem-status.docx', buf);
  console.log('OK Conditera-ecosystem-status.docx', (buf.length / 1024).toFixed(0) + 'KB');
});
