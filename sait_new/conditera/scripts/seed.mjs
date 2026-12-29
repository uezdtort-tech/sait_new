#!/usr/bin/env node
// Идемпотентный сид Conditera: повторный запуск не дублирует данные и не затирает пользовательские.
// Объёмы по мастер-промпту §6: матрица ролей ~60, категории ~28 (2 уровня), начинки ~45,
// товары ~12 витринных, menu_items ~26, плюс демо-пользователи и шаблоны уведомлений.
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { loadEnv, dbConfig } from './runtime/env.mjs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { Client } from 'pg';
import bcrypt from 'bcryptjs';

const ROOT = resolve(import.meta.dirname, '..');

// ---- env ----
// Общий загрузчик (scripts/runtime/env.mjs): process env СТАРШЕ .env.local (12-factor) —
// позволяет направить сид в staging/scratch-БД (PGPORT=... npm run db:seed), как migrate/backup.
const env = loadEnv();
const cfg = dbConfig();

const DEMO_PASSWORD = 'Demo1234!';

// Контур сида = контур миграций: conditera_migrator, если роль уже существует
async function connectSeed() {
  // Docker-контур: CONDITERA_MIGRATE_DB_PASSWORD задан, роль создаёт initdb —
  // подключаемся сразу под мигратором (пароль postgres в контейнер не передаётся).
  if (process.env.CONDITERA_MIGRATE_DB_PASSWORD) {
    try {
      const migrator = new Client({
        host: env.PGHOST || '127.0.0.1', port: Number(env.PGPORT || 5432), user: 'conditera_migrator',
        password: process.env.CONDITERA_MIGRATE_DB_PASSWORD, database: env.PGDATABASE || 'conditera',
      });
      await migrator.connect();
      console.log('[seed] контур: conditera_migrator (по CONDITERA_MIGRATE_DB_PASSWORD)');
      return migrator;
    } catch (e) {
      console.log(`[seed] conditera_migrator недоступен (${e.message.split('\n')[0]}) — fallback на админ-контур`);
    }
  }
  // Админ-fallback — через единый dbConfig(): пароль подхватывается из PGPASSWORD/
  // POSTGRES_PASSWORD (staging/scratch с паролем); в dev — trust-аутентификация.
  const admin = new Client({ connectionString: cfg.connectionString });
  await admin.connect();
  const hasRole = (await admin.query(`select to_regrole('conditera_migrator') is not null as ok`)).rows[0].ok;
  if (!hasRole) return admin;
  await admin.end();
  const migrator = new Client({
    host: env.PGHOST || '127.0.0.1', port: Number(env.PGPORT || 5432), user: 'conditera_migrator',
    password: process.env.CONDITERA_MIGRATE_DB_PASSWORD || undefined, database: env.PGDATABASE || 'conditera',
  });
  try {
    await migrator.connect();
  } catch (e) {
    console.error('[seed] роль conditera_migrator есть, но подключиться не удалось (пароль не задан или неверен).');
    console.error('[seed] Задайте CONDITERA_MIGRATE_DB_PASSWORD (Docker/staging-контур) или снимите пароль с роли (dev/trust).');
    process.exit(1);
  }
  return migrator;
}
const client = await connectSeed();

const up = async (sql, params) => client.query(sql, params);

// ================= 1. Роли =================
const ROLES = [
  ['guest', 'Гость (неавторизованный)'], ['client', 'Покупатель'], ['conditer', 'Кондитер'],
  ['ai_assistant', 'Системный AI-исполнитель (не человек)'], ['moderator', 'Модератор'], ['admin', 'Администратор (в назначенном scope)'],
  ['super_admin', 'Владелец платформы'], ['support', 'Поддержка'],
  ['studio', 'Кондитерская студия'], ['corporate_client', 'Корпоративный заказчик'],
  ['supplier', 'Поставщик'], ['wholesaler', 'Оптовый поставщик'], ['courier', 'Курьер'],
  ['venue_owner', 'Владелец площадки'], ['animator_agency', 'Агентство аниматоров'],
  ['recreation_center', 'Развлекательный центр'], ['kids_club', 'Детский клуб'],
  ['event_organizer', 'Организатор мероприятий'], ['food_service', 'Кейтеринг и общепит'],
  ['pickup_point', 'Пункт выдачи'], ['quality_inspector', 'Контроль качества'],
  ['inspector', 'Назначенный проверяющий'], ['certification_agent', 'Агент сертификации'],
  ['nutritionist', 'Нутрициолог'], ['blogger', 'Автор контента'], ['copywriter', 'Копирайтер'],
  ['taster', 'Дегустатор'], ['recipe_developer', 'Автор рецептур'], ['loyalty_partner', 'Партнёр лояльности (расширенный)'],
  ['franchisee', 'Региональный оператор'],
];
for (const [slug, title] of ROLES) {
  await up(`insert into public.roles(slug, title) values ($1,$2) on conflict (slug) do update set title = excluded.title`, [slug, title]);
}

// ================= 2. Разрешения =================
const PERMISSIONS = [
  ['catalog.create', 'Создание карточек товаров/услуг'],
  ['catalog.publish', 'Публикация карточек после модерации'],
  ['catalog.pause', 'Пауза собственных карточек'],
  ['catalog.delete_own', 'Удаление/архивация собственных карточек'],
  ['catalog.moderate', 'Модерация карточек каталога'],
  ['orders.create', 'Создание заказа покупателем'],
  ['orders.read_assigned', 'Чтение назначенных/собственных заказов'],
  ['orders.accept', 'Принятие заказа исполнителем'],
  ['orders.reject', 'Отклонение заказа исполнителем'],
  ['orders.change_stage', 'Изменение стадии заказа/производства'],
  ['orders.handoff', 'Подтверждение передачи изделия'],
  ['orders.report_payment', 'Заявление покупателя о прямом переводе'],
  ['orders.confirm_payment', 'Подтверждение получения прямого расчёта исполнителем'],
  ['finance.read_own', 'Чтение собственных финансовых данных'],
  ['payout.request', 'Запрос выплаты'],
  ['payout.approve', 'Согласование выплаты (уполномоченный администратор)'],
  ['refund.process', 'Обработка возврата'],
  ['loyalty.accrue', 'Начисление бонусных баллов (по праву партнёра)'],
  ['loyalty.redeem', 'Списание бонусных баллов'],
  ['recipes.create', 'Создание рецептур'],
  ['recipes.publish', 'Публикация рецептов в маркетплейсе'],
  ['recipes.purchase', 'Покупка рецептов'],
  ['reviews.create', 'Отзыв по подтверждённому заказу'],
  ['reviews.moderate', 'Модерация отзывов'],
  ['support.read_threads', 'Доступ к обращениям поддержки'],
  ['support.reply', 'Ответы в обращениях поддержки'],
  ['users.suspend', 'Блокировка пользователей'],
  ['users.grant_role', 'Смена назначения роли (уполномоченный администратор)'],
  ['audit.read', 'Чтение журнала аудита'],
  ['notifications.admin', 'Управление подсистемой уведомлений'],
  ['knowledge.admin', 'Управление базой знаний (RAG)'],
  ['ai.use', 'Использование AI-ассистента'],
  ['chat.use', 'Чат с поддержкой'],
  ['moderation.review', 'Рассмотрение жалоб и споров'],
  ['moderation.hide', 'Скрытие контента'],
  ['moderation.restore', 'Восстановление контента'],
  ['cms.edit', 'Редактирование CMS-контента'],
  ['cms.publish', 'Публикация CMS-контента'],
  ['partner.api', 'Партнёрский API лояльности (начисление/списание)'],
  ['admin.panel', 'Доступ к административной панели в назначенном scope'],
];
for (const [slug, description] of PERMISSIONS) {
  await up(`insert into public.permissions(slug, description) values ($1,$2) on conflict (slug) do update set description = excluded.description`, [slug, description]);
}

// ================= 3. Матрица роль → разрешения =================
const MATRIX = {
  guest: ['ai.use'],
  client: ['orders.create', 'orders.read_assigned', 'orders.report_payment', 'finance.read_own', 'recipes.purchase', 'reviews.create', 'ai.use', 'chat.use', 'loyalty.redeem'],
  // Cake Builder (ТЗ §3.5–3.6): клиент формирует проект, исполнитель отвечает предложением
  conditer: ['catalog.create', 'catalog.publish', 'catalog.pause', 'catalog.delete_own', 'orders.read_assigned', 'orders.accept', 'orders.reject', 'orders.change_stage', 'orders.handoff', 'orders.confirm_payment', 'finance.read_own', 'payout.request', 'recipes.create', 'recipes.publish', 'ai.use', 'chat.use', 'loyalty.redeem', 'builder.offer'],
  studio: ['catalog.create', 'catalog.publish', 'catalog.pause', 'catalog.delete_own', 'orders.read_assigned', 'orders.accept', 'orders.reject', 'orders.change_stage', 'orders.handoff', 'orders.confirm_payment', 'finance.read_own', 'payout.request', 'recipes.create', 'recipes.publish', 'ai.use', 'chat.use', 'builder.offer'],
  corporate_client: ['orders.create', 'orders.read_assigned', 'orders.report_payment', 'finance.read_own', 'ai.use', 'chat.use'],
  supplier: ['catalog.create', 'catalog.publish', 'orders.read_assigned', 'finance.read_own', 'ai.use', 'chat.use'],
  wholesaler: ['catalog.create', 'catalog.publish', 'orders.read_assigned', 'finance.read_own', 'ai.use', 'chat.use'],
  courier: ['orders.read_assigned', 'orders.handoff', 'ai.use', 'chat.use'],
  venue_owner: ['catalog.create', 'orders.read_assigned', 'ai.use', 'chat.use'],
  animator_agency: ['catalog.create', 'orders.read_assigned', 'ai.use', 'chat.use'],
  recreation_center: ['catalog.create', 'orders.read_assigned', 'ai.use', 'chat.use'],
  kids_club: ['catalog.create', 'orders.read_assigned', 'ai.use', 'chat.use'],
  event_organizer: ['orders.create', 'orders.read_assigned', 'finance.read_own', 'ai.use', 'chat.use'],
  food_service: ['catalog.create', 'orders.create', 'orders.read_assigned', 'finance.read_own', 'ai.use', 'chat.use'],
  pickup_point: ['orders.read_assigned', 'orders.handoff', 'ai.use', 'chat.use'],
  moderator: ['catalog.moderate', 'reviews.moderate', 'moderation.review', 'moderation.hide', 'moderation.restore', 'audit.read', 'ai.use', 'chat.use'],
  support: ['support.read_threads', 'support.reply', 'orders.read_assigned', 'ai.use', 'chat.use'],
  quality_inspector: ['orders.read_assigned', 'ai.use', 'chat.use'],
  inspector: ['orders.read_assigned', 'audit.read', 'ai.use', 'chat.use'],
  certification_agent: ['audit.read', 'ai.use', 'chat.use'],
  nutritionist: ['ai.use', 'chat.use'],
  blogger: ['cms.edit', 'ai.use', 'chat.use'],
  copywriter: ['cms.edit', 'cms.publish', 'ai.use', 'chat.use'],
  taster: ['reviews.create', 'ai.use', 'chat.use'],
  recipe_developer: ['recipes.create', 'recipes.publish', 'ai.use', 'chat.use'],
  loyalty_partner: ['loyalty.accrue', 'loyalty.redeem', 'partner.api', 'finance.read_own', 'ai.use', 'chat.use'],
  franchisee: ['orders.read_assigned', 'audit.read', 'ai.use', 'chat.use'],
  admin: ['catalog.moderate', 'reviews.moderate', 'users.grant_role', 'audit.read', 'notifications.admin', 'payout.approve', 'users.suspend', 'admin.panel', 'ai.use', 'chat.use', 'support.read_threads', 'support.reply', 'moderation.review', 'builder.manage', 'builder.offer'],
  super_admin: PERMISSIONS.map(p => p[0]),
  ai_assistant: ['ai.use', 'chat.use'],
};

let matrixCount = 0;
for (const [roleSlug, perms] of Object.entries(MATRIX)) {
  const roleId = (await up(`select id from public.roles where slug=$1`, [roleSlug])).rows[0]?.id;
  if (!roleId) continue;
  for (const p of perms) {
    await up(`insert into public.role_permissions(role_id, permission_id)
      select $1, id from public.permissions where slug=$2
      on conflict (role_id, permission_id) do nothing`, [roleId, p]);
    matrixCount++;
  }
}
// Синхронизация матрицы: сид владеет системными правами — строки вне актуального списка удаляются
// (иначе повторный сид не убирает ошибочно выданные права, например catalog.create у клиента).
const matrixPairs = Object.entries(MATRIX).flatMap(([r, ps]) => ps.map((p) => [r, p]));
await up(`delete from public.role_permissions rp
  using public.roles r, public.permissions p
  where rp.role_id = r.id and rp.permission_id = p.id
    and (r.slug, p.slug) not in (select role_slug, perm_slug from unnest($1::text[], $2::text[]) as t(role_slug, perm_slug))`,
  [matrixPairs.map((x) => x[0]), matrixPairs.map((x) => x[1])]
);

// ================= 4. Демо-пользователи =================
// В реальном production демо-аккаунты с общим паролем не создаются: SEED_DEMO_USERS=0.
const hash = bcrypt.hashSync(DEMO_PASSWORD, 10);
const SEED_DEMO_USERS = process.env.SEED_DEMO_USERS !== '0';
const DEMO_USERS = [
  ['11111111-1111-4111-8111-111111111111', 'anna@conditera.ru', 'Анна «Уездный кондитер»', 'conditer', 'Тула'],
  ['22222222-2222-4222-8222-222222222222', 'studio@conditera.ru', 'Студия «Сладкий уезд»', 'conditer', 'Тула'],
  ['33333333-3333-4333-8333-333333333333', 'client@conditera.ru', 'Мария Петрова', 'client', 'Тула'],
  ['44444444-4444-4444-8444-444444444444', 'client2@conditera.ru', 'Иван Смирнов', 'client', 'Тула'],
  ['55555555-5555-4555-8555-555555555555', 'admin@conditera.ru', 'Администратор платформы', 'admin', 'Тула'],
  ['66666666-6666-4666-8666-666666666666', 'moderator@conditera.ru', 'Модератор Ольга', 'moderator', 'Тула'],
  ['77777777-7777-4777-8777-777777777777', 'support@conditera.ru', 'Поддержка Дмитрий', 'support', 'Тула'],
  ['88888888-8888-4888-8888-888888888888', 'partner@conditera.ru', 'Кофейня «Зерно» (партнёр)', 'loyalty_partner', 'Тула'],
];
if (SEED_DEMO_USERS) {
  for (const [id, email, name, role, city] of DEMO_USERS) {
    await up(`insert into auth.users(id, email, encrypted_password, email_confirmed_at, raw_user_meta_data)
      values ($1,$2,$3, now(), $4::jsonb)
      on conflict (email) do update set encrypted_password = excluded.encrypted_password`,
      [id, email, hash, JSON.stringify({ display_name: name })]);
    await up(`insert into public.profiles(id, display_name, city, active_role_context)
      values ($1,$2,$3,$4) on conflict (id) do update set display_name = excluded.display_name`,
      [id, name, city, role]);
    const roleId = (await up(`select id from public.roles where slug=$1`, [role])).rows[0]?.id;
    if (roleId) await up(`insert into public.user_roles(user_id, role_id) values ($1,$2) on conflict (user_id, role_id) do nothing`, [id, roleId]);
  }
  // Клиентская роль для studio-пользователя тоже (может покупать)
  const conditerStudioId = '22222222-2222-4222-8222-222222222222';
  const clientIdRole = (await up(`select id from public.roles where slug='client'`)).rows[0]?.id;
  await up(`insert into public.user_roles(user_id, role_id) values ($1,$2) on conflict (user_id, role_id) do nothing`, [conditerStudioId, clientIdRole]);
  console.log(`[seed] демо-пользователи: ${DEMO_USERS.length} (пароль в DEMO_PASSWORD, сменить в production!)`);
} else {
  console.log('[seed] SEED_DEMO_USERS=0 — демо-аккаунты не создаются (production-режим)');
}

// Синхронизация набора ролей с ТЗ §2.1: роль 'partner' объединена с loyalty_partner
// (единый сценарий внешнего партнёра лояльности), лишние привязки и роль удаляются.
await up(`delete from public.user_roles where role_id = (select id from public.roles where slug='partner')`);
if (SEED_DEMO_USERS) {
  await up(`insert into public.user_roles(user_id, role_id)
    select '88888888-8888-4888-8888-888888888888', id from public.roles where slug='loyalty_partner'
    on conflict (user_id, role_id) do nothing`);
}
await up(`delete from public.roles where slug='partner'`);

// ================= Города (справочник выбора города) =================
const CITIES = [
  ['tula', 'Тула', 10],
  ['moscow', 'Москва', 20],
  ['spb', 'Санкт-Петербург', 30],
  ['kazan', 'Казань', 40],
  ['nnov', 'Нижний Новгород', 50],
  ['ekb', 'Екатеринбург', 60],
];
for (const [slug, name, sort] of CITIES) {
  await up(`insert into public.cities(slug, name, sort) values ($1,$2,$3) on conflict (slug) do nothing`, [slug, name, sort]);
}

// ================= 5. Категории (дерево 2 уровней) =================
const CATEGORIES = {
  'cakes': { title: 'Торты', children: { 'cakes-classic': 'Классические', 'cakes-wedding': 'Свадебные', 'cakes-kids': 'Детские', 'cakes-corporate': 'Корпоративные', 'cakes-themed': 'Тематические', 'cakes-tiered': 'Многоярусные' } },
  'desserts': { title: 'Десерты и пирожные', children: { 'desserts-cakes': 'Пирожные', 'desserts-macarons': 'Макарони', 'desserts-eclairs': 'Эклеры', 'desserts-zeffir': 'Зефир' } },
  'bento-cupcakes': { title: 'Бенто и капкейки', children: { 'bento': 'Бенто-торты', 'cupcakes': 'Капкейки', 'cupcake-sets': 'Наборы' } },
  'baking': { title: 'Выпечка', children: { 'gingerbread': 'Пряники', 'savory-baking': 'Кулебяки и пироги' } },
  'chocolate': { title: 'Шоколад и конфеты', children: { 'handmade-candy': 'Ручные конфеты', 'chocolate-sets': 'Наборы шоколада' } },
  'decor-supplies': { title: 'Декор и упаковка', children: { 'toppers': 'Топперы', 'candles': 'Свечи', 'boxes': 'Коробки и подложки' } },
  'ingredients-tools': { title: 'Ингредиенты и инвентарь', children: { 'ingredients': 'Ингредиенты', 'tools': 'Инвентарь' } },
  'flowers': { title: 'Цветы', children: { 'flowers-bouquets': 'Букеты', 'flowers-sweet-sets': 'Композиции «цветы + десерты»' } },
  'celebration-services': { title: 'Услуги праздника', children: { 'sweet-tables': 'Сладкие столы', 'visiting-confectioner': 'Выездной кондитер', 'master-classes': 'Мастер-классы', 'venues': 'Площадки', 'delivery': 'Доставка' } },
};
let catCount = 0;
for (const [slug, c] of Object.entries(CATEGORIES)) {
  await up(`insert into public.categories(slug, title, sort_order, is_active) values ($1,$2,$3,true) on conflict (slug) do update set title = excluded.title`,
    [slug, c.title, catCount]);
  catCount++;
  const parentId = (await up(`select id from public.categories where slug=$1`, [slug])).rows[0]?.id;
  let childOrder = 0;
  for (const [cslug, ctitle] of Object.entries(c.children)) {
    await up(`insert into public.categories(slug, title, parent_id, sort_order, is_active) values ($1,$2,$3,$4,true) on conflict (slug) do update set title = excluded.title, parent_id = excluded.parent_id`,
      [cslug, ctitle, parentId, childOrder]);
    childOrder++;
    catCount++;
  }
}

// ================= 6. Начинки (45) =================
const FILLINGS = [
  ['Бисквит ванильный', ['глютен', 'яйца', 'молоко'], 1.0], ['Бисквит шоколадный', ['глютен', 'яйца', 'молоко'], 1.05],
  ['Красный бархат', ['глютен', 'яйца', 'молоко'], 1.1], ['Медовик', ['глютен', 'яйца', 'мёд'], 0.95],
  ['Наполеон', ['глютен', 'молоко', 'яйца'], 1.0], ['Брауни', ['глютен', 'яйца', 'молоко'], 1.1],
  ['Сметанный крем', ['молоко'], 0.9], ['Крем-чиз', ['молоко'], 1.1], ['Масляный крем', ['молоко'], 0.85],
  ['Ганаш тёмный', ['молоко', 'соя'], 1.15], ['Ганаш молочный', ['молоко', 'соя'], 1.1], ['Ганаш белый', ['молоко', 'соя'], 1.1],
  ['Карамель солёная', ['молоко'], 1.1], ['Карамель молочная', ['молоко'], 1.0], ['Ореховая пралине', ['орехи', 'молоко'], 1.25],
  ['Фундук', ['орехи'], 1.2], ['Миндаль', ['орехи'], 1.25], ['Грецкий орех', ['орехи'], 1.15], ['Пекан', ['орехи'], 1.3],
  ['Арахис', ['арахис'], 1.0], ['Фисташка', ['орехи'], 1.35], ['Кокос', [], 1.05],
  ['Лимонный курд', ['яйца'], 1.1], ['Апельсиновый курд', ['яйца'], 1.1], ['Малиновое пюре', [], 1.15],
  ['Клубника', [], 1.1], ['Вишня', [], 1.05], ['Черника', [], 1.2], ['Голубика', [], 1.25], ['Смородина', [], 1.1],
  ['Банан', [], 1.0], ['Манго', [], 1.2], ['Маракуйя', [], 1.2], ['Груша', [], 1.0], ['Яблоко-корица', [], 1.0],
  ['Сгущёнка', ['молоко'], 0.9], ['Варёная сгущёнка', ['молоко'], 0.95], ['Творожный крем', ['молоко'], 1.0],
  ['Йогуртовый крем', ['молоко'], 1.0], ['Панна-котта', ['молоко'], 1.05], ['Крем тирамису', ['молоко', 'яйца'], 1.2],
  ['Кофе', [], 1.05], ['Ром (18+)', ['алкоголь'], 1.1], ['Мёд', ['мёд'], 1.0],
  ['Маршмеллоу', [], 0.95], ['Сникерс-крем', ['арахис', 'молоко'], 1.2],
];
for (const [name, allergens, factor] of FILLINGS) {
  await up(`insert into public.fillings(name, allergens, price_factor) values ($1,$2,$3) on conflict (name) do update set allergens = excluded.allergens, price_factor = excluded.price_factor`,
    [name, allergens, factor]);
}

// ================= 7. Меню (header: пилюли + dropdown-группы; footer: 5 колонок) =================
// Пункты навигации хранятся в БД; группы — представление в site-header/site-footer по slug.
const MENU = [
  ['menu-wish', 'Описать желание', '/wish', 'header', 0],
  ['menu-catalog', 'Каталог', '/catalog', 'header', 1], ['menu-constructor', 'Конструктор', '/constructor', 'header', 2],
  ['menu-conditers', 'Кондитеры', '/conditers', 'header', 3], ['menu-recipes', 'Рецепты', '/recipes', 'header', 4],
  ['menu-loyalty', 'Бонусы', '/loyalty', 'header', 5], ['menu-delivery', 'Доставка', '/delivery', 'header', 6],
  ['menu-payment', 'Оплата', '/payment', 'header', 7], ['menu-support', 'Поддержка', '/support', 'header', 8],
  ['menu-faq', 'FAQ', '/faq', 'header', 9], ['menu-for-pros', 'Стать кондитером', '/for-confectioners', 'header', 10],
  ['menu-workshop', 'Мастерская', '/workshop', 'header', 11], ['menu-cabinet', 'Кабинет', '/cabinet', 'header', 12],
  ['menu-partners', 'Партнёрам и бизнесу', '/partners', 'header', 13], ['menu-suppliers', 'Поставщикам', '/partners#suppliers', 'header', 14],
  ['menu-corporate', 'Корпоративным', '/partners#corporate', 'header', 15], ['menu-venues', 'Площадки', '/partners#venues', 'header', 16],
  ['foot-wish', 'Описать желание', '/wish', 'footer', 0],
  ['foot-delivery', 'Доставка', '/delivery', 'footer', 1], ['foot-payment', 'Оплата', '/payment', 'footer', 2],
  ['foot-return', 'Возврат', '/terms#disputes', 'footer', 3], ['foot-faq', 'FAQ', '/faq', 'footer', 4],
  ['foot-about', 'О нас', '/about', 'footer', 5], ['foot-contact', 'Контакты', '/about#contact', 'footer', 6],
  ['foot-terms', 'Правила платформы', '/terms', 'footer', 7], ['foot-privacy', 'Конфиденциальность', '/privacy', 'footer', 8],
  ['foot-catalog', 'Каталог', '/catalog', 'footer', 9], ['foot-constructor', 'Конструктор', '/constructor', 'footer', 10],
  ['foot-conditers', 'Кондитеры', '/conditers', 'footer', 11], ['foot-loyalty', 'Бонусы', '/loyalty', 'footer', 12],
  ['foot-for-pros', 'Стать кондитером', '/for-confectioners', 'footer', 13], ['foot-workshop', 'Кабинет кондитера', '/workshop', 'footer', 14],
  ['foot-recipes', 'Рецепты', '/recipes', 'footer', 15], ['foot-loyalty-pro', 'Возможности платформы', '/for-confectioners#grow', 'footer', 16],
  ['foot-partners', 'Партнёрам и бизнесу', '/partners', 'footer', 17], ['foot-suppliers', 'Поставщикам', '/partners#suppliers', 'footer', 18],
  ['foot-corporate', 'Корпоративным клиентам', '/partners#corporate', 'footer', 19], ['foot-couriers', 'Курьерам', '/partners#couriers', 'footer', 20],
  ['foot-reviews', 'Отзывы', '/reviews', 'footer', 21],
  ['foot-promotions', 'Акции', '/promotions', 'footer', 22],
  ['foot-certificates', 'Подарочные сертификаты', '/gift-certificates', 'footer', 23],
  ['foot-blog', 'Блог', '/blog', 'footer', 24],
];
for (const [slug, title, path, location, order] of MENU) {
  await up(`insert into public.menu_items(slug, title, path, location, sort_order, is_visible)
    values ($1,$2,$3,$4,$5,true) on conflict (slug) do update set title = excluded.title, path = excluded.path, location = excluded.location, sort_order = excluded.sort_order, is_visible = true`,
    [slug, title, path, location, order]);
}
// Пункты прежнего меню, не вошедшие в структуру, скрываются (не удаляются — навигация хранится в БД)
for (const old of ['menu-cakes', 'menu-bento', 'menu-desserts', 'menu-services', 'foot-payments', 'foot-help', 'cab-support-kb']) {
  await up(`update public.menu_items set is_visible = false where slug = $1`, [old]);
}

// ================= 8. Витринные товары (12) =================
const PRODUCTS = [
  ['anna@conditera.ru', 'cakes-classic', 'Торт «Медовик уездный»', 'tor-medovik-uezdnyy', 249000, 1400, 'Мёд, сметанный крем, ореховая посыпка. Классический рецепт в новой подаче.', ['мёд', 'глютен', 'яйца', 'молоко', 'орехи']],
  ['anna@conditera.ru', 'cakes-kids', 'Детский торт «Сказочный уезд»', 'det-tort-fairytale', 359000, 2000, 'Бисквит ванильный, крем-чиз, ягодная начинка, безопасные фигурки.', ['глютен', 'яйца', 'молоко']],
  ['studio@conditera.ru', 'cakes-wedding', 'Свадебный двухъярусный «Сливочный сад»', 'svad-dvuh-yarus', 890000, 4500, 'Многоярусный торт с живыми цветами (пищевыми), муссовые слои.', ['глютен', 'яйца', 'молоко']],
  ['studio@conditera.ru', 'bento', 'Бенто-торт «Маленький праздник»', 'bento-malenkiy', 99000, 500, 'Бенто-торт на одного, надпись по пожеланию, минимум за 24 часа.', ['глютен', 'яйца', 'молоко']],
  ['anna@conditera.ru', 'desserts-macarons', 'Макарони ассорти (12 шт.)', 'makaroni-12', 159000, 360, '12 вкусов, ореховая мука, французский метод.', ['орехи', 'яйца']],
  ['studio@conditera.ru', 'cupcakes', 'Капкейки «Ягодный луг» (9 шт.)', 'kapkeyki-yagoda-9', 129000, 630, 'Ванильные капкейки с ягодным кремом и свежими ягодами.', ['глютен', 'яйца', 'молоко']],
  ['anna@conditera.ru', 'desserts-zeffir', 'Зефир яблочный ручной (15 шт.)', 'zeffir-15', 89000, 450, 'На натуральном яблочном пюре, без искусственных красителей.', ['яйца']],
  ['studio@conditera.ru', 'sweet-tables', 'Сладкий стол «Праздник в уезде» (20 гостей)', 'sweet-stol-20', 340000, 6000, 'Полное оформление сладкого стола: капкейки, макарони, пудинги, декор.', ['глютен', 'яйца', 'молоко', 'орехи']],
  ['anna@conditera.ru', 'gingerbread', 'Пряники имбирные росписные (10 шт.)', 'pryaniki-10', 79000, 500, 'Роспись глазурью по теме праздника, съедобные и подарок.', ['глютен', 'яйца']],
  ['studio@conditera.ru', 'toppers', 'Топпер персонализированный «Уездный стиль»', 'topper-personalizirovannyy', 35000, 30, 'Пищевая плёнка-вафельная печать с именем и датой, крепление на палочку. Возвратная упаковка — крафт-конверт.', []],
  ['studio@conditera.ru', 'candles', 'Набор свечей-цифр «Праздник»', 'nabor-svechey-cifr', 45000, 60, 'Свечи-цифры без запаха, безопасная подложка. Поставляется в многоразовом боксе.', []],
  ['studio@conditera.ru', 'boxes', 'Коробка-подложка «Бенто» с многоразовой тарой', 'korobka-bento-mnogorazovaya', 15000, 120, 'Крафт-коробка с подложкой; тара возвращается кондитеру — залог учитывается при заказе.', []],
  ['anna@conditera.ru', 'ingredients', 'Посыпка ягодная натуральная (100 г)', 'posypka-yagodnaya-100g', 15000, 100, 'Сублимированная клубника и малина без сахара, для декора и начинок. Срок и партия указаны на упаковке.', []],
  ['anna@conditera.ru', 'ingredients', 'Мастика сахарная белая (500 г)', 'mastika-saharnaya-500g', 28000, 500, 'Эластичная мастика для покрытия и фигурок, ванильный аромат. Герметичная упаковка.', []],
  ['anna@conditera.ru', 'tools', 'Набор насадок для крема (6 шт.)', 'nabor-nasadok-6', 89000, 210, 'Нержавеющая сталь: розы, листья, звёзды, бордюр. Совместимо с кулинарными мешками.', []],
  ['anna@conditera.ru', 'tools', 'Кондитерский мешок многоразовый (50 см)', 'meshok-konditerskiy-50', 25000, 90, 'Плотный ТПУ-мешок с закрытым носиком, моется в посудомоечной машине.', []],
  ['anna@conditera.ru', 'delivery', 'Доставка заказа курьером по Туле', 'dostavka-tula-courier', 50000, 0, 'Аккуратная перевозка в термокоробе, окно 2 часа по согласованию. Оплата доставки — вместе с заказом.', []],
  ['studio@conditera.ru', 'chocolate-sets', 'Набор ручных конфет «Уездный шоколад» (16 шт.)', 'konfety-16', 219000, 320, 'Начинки: пралине, карамель, ягодные ганашы. Сезонная коробка.', ['молоко', 'орехи', 'соя']],
  ['studio@conditera.ru', 'flowers-bouquets', 'Букет «Полевые травы» к десертам', 'buket-polevye-travy', 189000, 240, 'Сезонные цветы ручной сборки, крафт-обертка, открытка с пожеланием. Согласуем палитру под торты заказа.', []],
  ['studio@conditera.ru', 'flowers-sweet-sets', 'Композиция «Цветы и десерты» на 6 гостей', 'kompoziciya-cvety-deserty', 350000, 1440, 'Цветочная композиция + бенто-торт и 6 капкейков в единой палитре. Доставка одним слотом, фото перед сборкой.', ['глютен', 'яйца', 'молоко']],
  ['anna@conditera.ru', 'cupcake-sets', 'Праздничный набор: бенто + пряники + топпер', 'podarok-nabor-bento-pryaniki', 279000, 1080, 'Готовый подарок: бенто-торт с надписью, 6 пряников росписных, персональный топпер, крафт-бокс.', ['глютен', 'яйца', 'молоко']],
  ['anna@conditera.ru', 'visiting-confectioner', 'Выездной кондитер на праздник (3 часа)', 'vyezd-konditer-3h', 500000, 0, 'Живое изготовление десертов на площадке, оборудование и расходники включены.', []],
  ['studio@conditera.ru', 'master-classes', 'Мастер-класс «Капкейки своими руками»', 'mk-kapkeyki', 180000, 0, 'Групповой мастер-класс до 10 человек, всё оборудование предоставляется.', ['глютен', 'яйца', 'молоко']],
];

const productIds = {}; // slug → uuid
const PHOTO_BY_SLUG = {
  'tor-medovik-uezdnyy': '/images/p-tor-medovik.jpg',
  'det-tort-fairytale': '/images/p-det-tort.jpg',
  'svad-dvuh-yarus': '/images/p-svad-dvuh-yarus.jpg',
  'bento-malenkiy': '/images/p-bento.jpg',
  'makaroni-12': '/images/p-makaroni.jpg',
  'kapkeyki-yagoda-9': '/images/p-kapkeyki.jpg',
  'zeffir-15': '/images/p-zeffir.jpg',
  'sweet-stol-20': '/images/p-sweet-stol.jpg',
  'pryaniki-10': '/images/p-pryaniki.jpg',
  'konfety-16': '/images/p-konfety.jpg',
  'vyezd-konditer-3h': '/images/p-vyezd-konditer.jpg',
  'mk-kapkeyki': '/images/p-mk.jpg',
  // Товары без собственной рендер-обложки: референсы на существующие файлы
  // (fallback /products/<slug>.svg создавал битые ссылки — см. ui-sweep)
  'podarok-nabor-bento-pryaniki': '/images/p-bento.jpg',
  'kompoziciya-cvety-deserty': '/images/p-sweet-stol.jpg',
  'buket-polevye-travy': '/images/p-makaroni.jpg',
};
// Разброс дат создания для витринных меток «Новинка» (seed владеет демо-товарами)
const CREATED_OFFSETS_HOURS = { 'bento-malenkiy': 36, 'kapkeyki-yagoda-9': 60, 'konfety-16': 80, 'korobka-bento-mnogorazovaya': 2, 'nabor-svechey-cifr': 3, 'topper-personalizirovannyy': 4 };
// Демо-галереи (до 10 фото, главное — первое загруженное) — витрина показывает переключение миниатюр
const GALLERY_BY_SLUG = {
  'tor-medovik-uezdnyy': [
    { url: '/images/p-tor-medovik.jpg', kind: 'photo', alt: 'Торт «Медовик уездный» — общий вид' },
    { url: '/products/tor-medovik-uezdnyy.svg', kind: 'render', alt: 'Торт «Медовик уездный» — рендер' },
    { url: '/products/svad-dvuh-yarus.svg', kind: 'render', alt: 'Торт «Медовик уездный» — вид сбоку' },
    { url: '/products/pryaniki-10.svg', kind: 'render', alt: 'Торт «Медовик уездный» — декор' },
    { url: '/products/konfety-16.svg', kind: 'render', alt: 'Торт «Медовик уездный» — подача' },
  ],
  'makaroni-12': [
    { url: '/images/p-makaroni.jpg', kind: 'photo', alt: 'Макарони ассорти — коробка' },
    { url: '/products/makaroni-12.svg', kind: 'render', alt: 'Макарони ассорти — рендер' },
    { url: '/products/kapkeyki-yagoda-9.svg', kind: 'render', alt: 'Макарони ассорти — крупный план' },
    { url: '/products/bento-malenkiy.svg', kind: 'render', alt: 'Макарони ассорти — упаковка' },
  ],
  'zeffir-15': [
    { url: '/images/p-zeffir.jpg', kind: 'photo', alt: 'Зефир яблочный — набор' },
    { url: '/products/zeffir-15.svg', kind: 'render', alt: 'Зефир яблочный — рендер' },
    { url: '/products/makaroni-12.svg', kind: 'render', alt: 'Зефир яблочный — деталь' },
  ],
};
// Опциональные сахарозаменители — кондитер указывает при заполнении, если использует
const SUGAR_SUBS_BY_SLUG = {
  'makaroni-12': ['Стевия', 'Эритрит'],
  'zeffir-15': ['Сорбит', 'Сироп топинамбура'],
};
let prodCount = 0;
for (const [i, [email, cat, title, slug, price, weight, desc, allergens]] of PRODUCTS.entries()) {
  // Стабильные id: существующий слаг обновляется по своему фактическому id,
  // новый слаг получает первый свободный номер — порядок массива не влияет на идентичность.
  const userId = DEMO_USERS.find(u => u[1] === email)?.[0];
  const catId = (await up(`select id from public.categories where slug=$1`, [cat])).rows[0]?.id;
  const mainPhoto = PHOTO_BY_SLUG[slug] ?? `/products/${slug}.svg`;
  const photos = JSON.stringify(GALLERY_BY_SLUG[slug] ?? [{ url: mainPhoto, kind: 'photo', alt: title }]);
  const sugarSubs = SUGAR_SUBS_BY_SLUG[slug] ?? [];
  const offsetHours = CREATED_OFFSETS_HOURS[slug];
  const existingRow = (await up(`select id from public.products where slug=$1`, [slug])).rows[0];
  let pid = existingRow?.id;
  if (!pid) {
    for (let n = 1; n < 1000; n++) {
      const candidate = 'b0000000-0000-4000-8000-' + String(n).padStart(12, '0');
      const taken = (await up(`select 1 from public.products where id=$1`, [candidate])).rows[0];
      if (!taken) { pid = candidate; break; }
    }
  }
  if (!pid) throw new Error('Не найден свободный id для товара ' + slug);
  productIds[slug] = pid;
  await up(`insert into public.products(id, conditer_id, category_id, title, slug, description, price_minor, weight_g, photos, allergens, sugar_substitutes, is_active, moderation_state, min_lead_hours)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::text[],$11::text[],true,'approved',$12)
    on conflict (slug) do update set title = excluded.title, description = excluded.description, price_minor = excluded.price_minor,
      photos = excluded.photos, allergens = excluded.allergens, sugar_substitutes = excluded.sugar_substitutes, category_id = excluded.category_id`,
    [pid, userId, catId, title, slug, desc, price, weight, photos, allergens, sugarSubs, 24 + i]);
  if (offsetHours) {
    await up(`update public.products set created_at = now() - ($1 || ' hours')::interval where id = $2`, [String(offsetHours), pid]);
  }
  prodCount++;
}


// ================= 8b. Демо-услуги кондитеров (типизация kind=service) =================
// Источник демо-данных — seed: на свежем кластере миграция-типизация выполняется до заполнения
// каталога, поэтому типизация услуг закреплена здесь (идемпотентно, содержимое карточек не сбрасывается).
const SERVICE_FIXTURES = [
  { slug: 'vyezd-konditer-3h',
    price_note: 'Цена за выезд до 3 часов: 5 000 ₽. Каждый дополнительный час — 1 200 ₽. Ингредиенты включены.',
    options: [
      { name: 'Дополнительный час работы', price_minor: 120000, note: 'продление обслуживания' },
      { name: 'Десертный стол на 10 гостей', price_minor: 1500000, note: 'мини-набор из 5 позиций' },
    ],
    terms: 'Выезд по Туле и области (за городом — +30 ₽/км). Требуется доступ к розетке и воде. Финальная программа согласуется заранее.' },
  { slug: 'mk-kapkeyki',
    price_note: 'Базовая цена — до 3 часов на 10 участников, 1 800 ₽/участник. Группа до 12 человек.',
    options: [
      { name: 'Каждый дополнительный участник', price_minor: 180000, note: 'сверх 10 включённых' },
      { name: 'Выезд на дом', price_minor: 300000, note: 'по Туле, кроме оборудования' },
    ],
    terms: 'Мастер-класс длится 2,5–3 часа. Всё оборудование и продукты входят в стоимость. Возраст 6+. Запись не позднее чем за 48 часов.' },
  { slug: 'sweet-stol-20',
    price_note: 'Сладкий стол на 20 гостей — 34 000 ₽. Итоговая цена зависит от программы мероприятия.',
    options: [
      { name: 'Каждый дополнительный гость', price_minor: 120000, note: 'сверх 20 включённых' },
      { name: 'Оформление зоны стола', price_minor: 500000, note: 'скатерти, декор, подписи' },
    ],
    terms: 'Монтаж стола за 1,5 часа до начала. Требуется отдельный стол и доступ к сети. Дегустационная встреча — за 5 дней.' },
  { slug: 'dostavka-tula-courier',
    price_note: '500 ₽ за заказ до 5 кг в черте Тулы. За городом — по договорённости.',
    options: [{ name: 'Срочная доставка (в день заказа)', price_minor: 30000, note: 'при наличии слота' }],
    terms: 'Доставка в согласованный интервал. Сумма заказа роли не играет; хрупкие ярусы перевозятся в холодильнике.' },
];
for (const svc of SERVICE_FIXTURES) {
  await up(`update public.products set kind = 'service', price_note = $1, service_options = $2::jsonb, service_terms = $3 where slug = $4`,
    [svc.price_note, JSON.stringify(svc.options), svc.terms, svc.slug]);
}

// ================= 9. Демо-заказы, отзывы, лояльность =================
// Один завершённый заказ с отзывом (демонстрация полного пути; деньги — прямой расчёт, подтверждён обеими сторонами)
await up(`insert into public.orders(id, client_id, conditer_id, status, total_minor, delivery_method, delivery_address, contact_name, contact_phone, payment_method_hint, payment_instructions, payment_reported_at, payment_confirmed_at, completed_at)
  values ('a1b2c3d4-0000-4000-8000-000000000001','33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111','completed',249000,'pickup',
  $1::jsonb,'Мария Петрова','+7-900-000-00-01','sbp',$2::jsonb, now() - interval '5 days', now() - interval '4 days', now() - interval '2 days')
  on conflict (id) do nothing`,
  [JSON.stringify({ city: 'Тула', street: 'ул. Кремлёвская, д. 5', note: 'Самовывоз' }), JSON.stringify({ requisites: 'СБП +7-900-111-22-33', bank_hint: 'Т-Банк', name: 'Анна И.' })]);

// Идемпотентность: детерминированный id позиции — повторный seed не плодит дубли
// (нашёл Health Center: 6 прогонов seed = 6 копий позиции, сумма заказа расходилась)
await up(`insert into public.order_items(id, order_id, product_id, kind, title_snapshot, unit_price_minor, qty, total_minor)
  values ('c1d2e3f4-0000-4000-8000-000000000001','a1b2c3d4-0000-4000-8000-000000000001',$1,'product','Торт «Медовик уездный»',249000,1,249000)
  on conflict (id) do nothing`, [productIds['tor-medovik-uezdnyy']]);

await up(`insert into public.order_status_history(order_id, from_status, to_status, actor_id, note)
  values ('a1b2c3d4-0000-4000-8000-000000000001','new','awaiting_payment','11111111-1111-4111-8111-111111111111','Заказ принят, ожидается прямой расчёт')
  on conflict do nothing`);

await up(`insert into public.direct_settlements(order_id, payer_id, payee_id, amount_minor, method, status, evidence, confirmed_by, confirmed_at)
  values ('a1b2c3d4-0000-4000-8000-000000000001','33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111',249000,'sbp','confirmed',
  $1::jsonb,'11111111-1111-4111-8111-111111111111', now() - interval '4 days')
  on conflict (order_id) do nothing`,
  [JSON.stringify({ comment: 'Переведено по СБП, чек в приложении банка' })]);

await up(`insert into public.reviews(order_id, author_id, product_id, conditer_id, rating, text, taste_rating, appearance_rating, communication_rating, delivery_rating)
  values ('a1b2c3d4-0000-4000-8000-000000000001','33333333-3333-4333-8333-333333333333',$1,'11111111-1111-4111-8111-111111111111',5,'Медовик — лучшее, что я пробовала в Туле. Крем воздушный, оформление точь-в-точь по проекту.',5,5,5,5)
  on conflict (order_id) do nothing`, [productIds['tor-medovik-uezdnyy']]);

// Дополнительные завершённые демо-заказы с отзывами — для рейтингов витрины (идемпотентно по фиксированным UUID)
const EXTRA_ORDERS = [
  ['a1b2c3d4-0000-4000-8000-000000000002', '44444444-4444-4444-8444-444444444444', '11111111-1111-4111-8111-111111111111', 'kapkeyki-yagoda-9', 129000, 'Капкейки «Ягодный луг» (9 шт.)', 5, 'Ягодные капкейки — чудо! Свежие ягоды, нежный крем, дети в восторге.', 3],
  ['a1b2c3d4-0000-4000-8000-000000000003', '44444444-4444-4444-8444-444444444444', '22222222-2222-4222-8222-222222222222', 'bento-malenkiy', 99000, 'Бенто-торт «Маленький праздник»', 5, 'Бенто-торт с надписью точно в срок, подруга была в восторге.', 10],
  ['a1b2c3d4-0000-4000-8000-000000000004', '33333333-3333-4333-8333-333333333333', '22222222-2222-4222-8222-222222222222', 'svad-dvuh-yarus', 890000, 'Свадебный двухъярусный «Сливочный сад»', 4, 'Красивейший свадебный торт, муссовые слои — гости были впечатлены. Минус звезда за ожидание доставки на 40 минут.', 20],
];
for (const [oid, clientId, conditerId, slug, total, titleSnap, rating, reviewText, daysAgo] of EXTRA_ORDERS) {
  await up(`insert into public.orders(id, client_id, conditer_id, status, total_minor, delivery_method, delivery_address, contact_name, contact_phone, payment_method_hint, payment_reported_at, payment_confirmed_at, completed_at)
    values ($1,$2,$3,'completed',$4,'courier',$5::jsonb,'Демо-клиент','+7-900-000-00-02','sbp', now() - ($6 || ' days')::interval, now() - ($6 || ' days')::interval + interval '2 hours', now() - ($6 || ' days')::interval + interval '2 days')
    on conflict (id) do nothing`,
    [oid, clientId, conditerId, total, JSON.stringify({ city: 'Тула', street: 'ул. Демо, д. 1' }), String(daysAgo)]);
  await up(`insert into public.order_items(id, order_id, product_id, kind, title_snapshot, unit_price_minor, qty, total_minor)
    values ($5,$1,$2,'product',$3,$4,1,$4) on conflict (id) do nothing`,
    [oid, productIds[slug], titleSnap, total, `c1d2e3f4-0000-4000-8000-${String(EXTRA_ORDERS.findIndex((x) => x[0] === oid) + 2).padStart(12, '0')}`]);
  await up(`insert into public.direct_settlements(order_id, payer_id, payee_id, amount_minor, method, status, evidence, confirmed_by, confirmed_at)
    values ($1,$2,$3,$4,'sbp','confirmed','{"comment": "Перевод по СБП подтверждён кондитером"}'::jsonb,$3, now() - ($5 || ' days')::interval)
    on conflict (order_id) do nothing`, [oid, clientId, conditerId, total, String(daysAgo)]);
  await up(`insert into public.reviews(order_id, author_id, product_id, conditer_id, rating, text)
    values ($1,$2,$3,$4,$5,$6) on conflict (order_id) do nothing`, [oid, clientId, productIds[slug], conditerId, rating, reviewText]);
}

for (const uid of ['33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444']) {
  await up(`insert into public.loyalty_accounts(user_id, points) values ($1, 0) on conflict (user_id) do nothing`, [uid]);
  await up(`insert into public.loyalty_transactions(account_id, delta, reason)
    select $1, 100, 'Приветственный бонус за регистрацию'
    where not exists (select 1 from public.loyalty_transactions where account_id = $1 and reason = 'Приветственный бонус за регистрацию')`, [uid]);
}

// ================= 10. Рецепты (маркетплейс) =================
const RECIPES = [
  ['c0000000-0000-4000-8000-000000000001', 'anna@conditera.ru', 'Медовик «Уездный» — проверенный рецепт', 49000, true, [['мёд', '150 г'], ['сахар', '200 г'], ['мука', '400 г'], ['яйца', '3 шт'], ['сметана 20%', '600 г'], ['сода', '1 ч.л.']], [['Тесто на водяной бане 10 минут', 10], ['Раскатать 8 коржей и выпекать по 4 минуты', 32], ['Собрать с сметанным кремом и настоять 8 часов', 480]], ['глютен', 'яйца', 'мёд']],
  ['c0000000-0000-4000-8000-000000000002', 'studio@conditera.ru', 'Крем-чиз идеальной стабильности', 39000, true, [['сливочный сыр', '500 г'], ['сливки 33%', '150 г'], ['сахарная пудра', '80 г']], [['Охладить все ингредиенты до 4°C', 60], ['Взбить сыр с пудрой', 5], ['Ввести сливки и взбить до пиков', 5]], ['молоко']],
  ['c0000000-0000-4000-8000-000000000003', 'anna@conditera.ru', 'Зефир на домашнем яблочном пюре', 59000, true, [['яблочное пюре', '250 г'], ['агар', '8 г'], ['сахар', '450 г'], ['белок', '1 шт']], [['Уварить пюре', 15], ['Сварить сироп до 118°C', 15], ['Взбить с белком и агаром', 12], ['Осадить 6 часов', 360]], ['яйца']],
];
for (const [rid, email, title, price, isPublic, ingredients, steps, allergens] of RECIPES) {
  const userId = DEMO_USERS.find(u => u[1] === email)?.[0];
  await up(`insert into public.recipes(id, conditer_id, title, ingredients, steps, allergens, is_public, price_minor, moderation_state)
    values ($1,$2,$3,$4::jsonb,$5::jsonb,$6::text[],$7,$8,'approved')
    on conflict (id) do update set title = excluded.title, ingredients = excluded.ingredients, steps = excluded.steps`,
    [rid, userId, title, JSON.stringify(ingredients.map(([n, a]) => ({ name: n, amount: a }))), JSON.stringify(steps.map(([t, m], idx) => ({ n: idx + 1, text: t, minutes: m }))), allergens, isPublic, price]);
}

// ================= 11. Комиссия платформы, шаблоны уведомлений, знания =================
await up(`insert into public.commission_rules(name, scope, percent, is_active)
  select 'Сервисный сбор платформы (прямой расчёт)', 'platform', 3.0, true
  where not exists (select 1 from public.commission_rules where name = 'Сервисный сбор платформы (прямой расчёт)' and is_active = true)`);

const TEMPLATES = [
  ['order_created', 'transactional', 'Новый заказ на Conditera', 'Заказ {{order_title}} создан. Согласуйте сумму и способ прямого расчёта в кабинете.'],
  ['payment_reported', 'transactional', 'Покупатель заявил об оплате', 'Покупатель заказа {{order_title}} сообщил о переводе {{amount}}. Проверьте поступление и подтвердите в кабинете.'],
  ['payment_confirmed', 'transactional', 'Оплата подтверждена', 'Кондитер подтвердил получение оплаты по заказу {{order_title}}. Производство начато.'],
  ['order_status_changed', 'transactional', 'Статус заказа обновлён', 'Заказ {{order_title}}: {{status}}.'],
  ['account_security', 'security', 'Событие безопасности', 'По вашему аккаунту зафиксировано событие: {{event}}. Если это не вы — срочно смените пароль.'],
  ['welcome', 'service', 'Добро пожаловать в Conditera', 'Здравствуйте, {{name}}! Ваша учётная запись создана. Все сладкое для вашего праздника — рядом.'],
];
for (const [slug, category, subject, body] of TEMPLATES) {
  await up(`insert into public.notification_templates(slug, category, subject, body, variables, is_active)
    values ($1,$2,$3,$4,$5::jsonb,true)
    on conflict (slug, locale, version) do update set subject = excluded.subject, body = excluded.body`,
    [slug, category, subject, body, JSON.stringify(['order_title', 'amount', 'status', 'event', 'name'])]);
}

// Знания для RAG: публичная база платформы (FAQ) + регуляторная область
const KB = [
  ['d0000000-0000-4000-8000-000000000001', 'FAQ Conditera', 'public_platform', 'own', [
    ['Как работает оплата на Conditera', 'Conditera не удерживает деньги платформы. Покупатель рассчитывается с кондитером напрямую — например по СБП. Покупатель заявляет о переводе в кабинете, кондитер проверяет поступление и отдельно подтверждает получение. Только после подтверждения кондитера производство считается оплаченным. Комиссия платформы включена в итоговую сумму заказа и видна до оформления.'],
    ['Как подтверждается получение денег', 'Нажатие кнопки «Я оплатил» покупателем создаёт только заявление о переводе. Кондитер после фактической проверки поступления отдельно подтверждает получение. Если кондитер не подтверждает, заказ не переходит к производству и можно открыть спор.'],
    ['Сколько времени занимает изготовление торта', 'Минимальный срок изготовления указан в карточке каждого изделия. Обычные торты — от 24 до 72 часов, свадебные — от 5 дней. Срочные заказы возможны, если у кондитера есть свободная мощность, и имеют доплату за срочность.'],
    ['Как открыть спор', 'Спор открывается из карточки заказа в течение 48 часов после передачи изделия. Приложите фотографии изделия и чеков. Модератор рассматривает спор по цепочке доказательств: заявка, предложение, утверждённый дизайн, фото производства, подтверждение передачи. По итогам спора пользователь может вернуть деньги за заказ полностью или частично — порядок возврата определяет модератор.'],
    ['Как работают бонусы', 'За регистрацию даётся 100 приветственных баллов. Баллы начисляются за завершённые заказы и могут списываться при следующих заказах у партнёров платформы. Баллы не заменяют деньги и не обмениваются на наличные.'],
    ['Правила отмены заказа', 'Заказ можно отменить бесплатно, пока кондитер его не принял. После принятия заказ отменяется по согласованию с кондитером в чате заказа. После подтверждения оплаты, когда производство уже началось, отмена и возврат денег оформляются через спор — модератор рассматривает доказательства сторон. Срочные заказы после начала производства не отменяются.'],
  ]],
  ['d0000000-0000-4000-8000-000000000002', 'Пищевая безопасность и аллергены', 'regulatory', 'own', [
    ['Обязательная маркировка аллергенов', 'Продавец обязан указывать в карточке изделия все используемые аллергены: глютен, яйца, молоко, орехи, арахис, соя, мёд. Надпись «18+» обязательна для изделий с алкоголем. Информация о составе должна соответствовать фактическому рецепту, по которому изготовлено изделие.'],
    ['Хранение готовых изделий', 'Изделия с кремом хранятся при температуре от +2 до +6 градусов не более 72 часов. Изделия с взбитыми сливками нельзя замораживать повторно. Условия хранения указываются в карточке и продублированы в передаточных документах.'],
  ]],
];
let docCount = 0;
for (const [sid, title, space, license, docs] of KB) {
  await up(`insert into public.knowledge_sources(id, title, space, license_basis) values ($1,$2,$3,$4) on conflict (id) do update set title = excluded.title`, [sid, title, space, license]);
  for (const [dtitle, dcontent] of docs) {
    const checksum = createHash('sha256').update(dtitle + dcontent).digest('hex');
    // UUID фиксированный по порядку для идемпотентности
    const fixedId = 'aaaaaaaa-bbbb-4ccc-8ddd-' + String(docCount + 1).padStart(12, '0');
    await up(`insert into public.knowledge_documents(id, source_id, title, doc_type, checksum, status)
      values ($1,$2,$3,'faq',$4,'published') on conflict (id) do update set title = excluded.title, checksum = excluded.checksum, status = excluded.status`,
      [fixedId, sid, dtitle, checksum]);
    await up(`insert into public.knowledge_acl(document_id, space)
      select $1,$2 where not exists (select 1 from public.knowledge_acl where document_id = $1 and space = $2)`, [fixedId, space]);
        // Контент следует за документом при переупорядочении: чанк и версия обновляются,
    // иначе сдвиг фиксированных ID оставляет старый текст под новым заголовком.
    await up(`insert into public.knowledge_document_versions(document_id, version, content) values ($1,1,$2)
      on conflict (document_id, version) do update set content = excluded.content`, [fixedId, dcontent]);
        await up(`insert into public.knowledge_chunks(document_id, version, chunk_index, heading, content)
      values ($1,1,0,$2,$3)
      on conflict (document_id, version, chunk_index) do update set content = excluded.content, heading = excluded.heading`,
      [fixedId, dtitle, dcontent]);
    docCount++;
  }
}

// ================= 12. Партнёр лояльности =================
const apiKey = 'cp_live_demo_0000000000000000';
const apiKeyHash = createHash('sha256').update(apiKey).digest('hex');
await up(`insert into public.partners(user_id, org_name, api_key_hash, contact, is_active)
  select '88888888-8888-4888-8888-888888888888','Кофейня «Зерно»',$1,'partner@conditera.ru',true
  where not exists (select 1 from public.partners where org_name = 'Кофейня «Зерно»')`, [apiKeyHash]);

// Партнёрский ключ для dev-проверок пишем в runtime-файл (не в репозиторий)
const keyFile = resolve(ROOT, 'runtime/demo-partner-key.txt');
try {
  if (!existsSync(keyFile)) writeFileSync(keyFile, apiKey);
} catch {
  // read-only файловая система (например, деплой) — не критично
}

const counts = await up(`select
  (select count(*) from public.roles) roles,
  (select count(*) from public.permissions) perms,
  (select count(*) from public.role_permissions) matrix,
  (select count(*) from public.categories) cats,
  (select count(*) from public.fillings) fillings,
  (select count(*) from public.menu_items) menu,
  (select count(*) from public.products) products,
  (select count(*) from public.recipes) recipes,
  (select count(*) from public.knowledge_documents) docs,
  (select count(*) from auth.users) users`);
const c = counts.rows[0];
console.log(`[seed] OK (идемпотентно): roles=${c.roles} permissions=${c.perms} matrix=${c.matrix} categories=${c.cats} fillings=${c.fillings} menu=${c.menu} products=${c.products} recipes=${c.recipes} knowledge_docs=${c.docs} users=${c.users}`);
await client.end();
