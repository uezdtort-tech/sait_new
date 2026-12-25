// Логика Telegram-бота «Уездного кондитера» (ТЗ: команды для клиентов/админов + свободные вопросы).
// Чистая функция handleTelegramUpdate возвращает тексты ответов; отправка в Telegram —
// отдельный шаг (webhook-роут): при отсутствии TELEGRAM_BOT_TOKEN роут работает в dev dry-run
// и отдаёт ответы в dev_replies — логика проверяется без токена, ничего не уходит наружу.
// Автосвязка профилей по email ЗАПРЕЩЕНА: только одноразовый /link КОД (миграция telegram_user_links).
import { randomBytes } from 'node:crypto';
import { query, queryOne, withTransaction } from '@/lib/db';
import { hybridSearch, type KnowledgeScope } from '@/lib/rag/retrieval';

export type TelegramConfig = {
  token: string | null;
  channelId: string | null;
  adminChatIds: string[];
};

export type TgUpdate = {
  update_id: number;
  message?: {
    chat: { id: number; type?: string };
    text?: string;
    from?: { id: number; username?: string; first_name?: string };
  };
};

export function telegramConfig(): TelegramConfig {
  const raw = (process.env.TELEGRAM_ADMIN_CHAT_IDS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return {
    token: process.env.TELEGRAM_BOT_TOKEN?.trim() || null,
    channelId: process.env.TELEGRAM_CHANNEL_ID?.trim() || null,
    adminChatIds: raw,
  };
}

function appUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL ?? process.env.APP_URL ?? 'http://127.0.0.1:3000').replace(/\/$/, '');
}

// ---------- Отправка в Telegram (только при заданном токене) ----------

export async function tgSendMessage(chatId: string | number, text: string): Promise<boolean> {
  const { token } = telegramConfig();
  if (!token) return false;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function tgApi(method: string, payload: Record<string, unknown>): Promise<{ ok: boolean; result?: unknown; description?: string }> {
  const { token } = telegramConfig();
  if (!token) return { ok: false, description: 'TELEGRAM_BOT_TOKEN не задан' };
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return (await res.json()) as { ok: boolean; result?: unknown; description?: string };
  } catch (e) {
    return { ok: false, description: e instanceof Error ? e.message : 'сетевая ошибка' };
  }
}

// ---------- Привязка профиля ----------

const LINK_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // без похожих 0/O/1/I

export async function issueLinkCode(userId: string): Promise<{ code: string; expires_at: string }> {
  const code = randomBytes(8).toString('base64').replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 8).padEnd(8, 'X');
  // Старые неиспользованные коды пользователя инвалидируются (один активный код на профиль)
  await query(`update public.telegram_link_codes set expires_at = now() where user_id = $1 and used_at is null and expires_at > now()`, [userId]);
  await query(
    `insert into public.telegram_link_codes(code, user_id, expires_at) values ($1,$2, now() + interval '30 minutes')
     on conflict (code) do nothing`,
    [code, userId]
  );
  return { code, expires_at: new Date(Date.now() + 30 * 60_000).toISOString() };
}

async function redeemLinkCode(code: string, chatId: number, username?: string): Promise<string> {
  const normalized = code.trim().toUpperCase();
  const row = await queryOne<{ user_id: string; display_name: string; expired: boolean }>(
    `select c.user_id, pr.display_name, (c.expires_at < now()) as expired
     from public.telegram_link_codes c
     join public.profiles pr on pr.id = c.user_id
     where c.code = $1 and c.used_at is null`,
    [normalized]
  );
  if (!row) return '❌ Код не найден или уже использован. Выдайте новый на сайте: Профиль → «Привязать Telegram».';
  if (row.expired) return '❌ Код истёк (срок — 30 минут). Выдайте новый на сайте: Профиль → «Привязать Telegram».';
  await withTransaction(async (c) => {
    await c.query(`update public.telegram_link_codes set used_at = now() where code = $1`, [normalized]);
    await c.query(
      `insert into public.telegram_user_links(user_id, chat_id, username) values ($1,$2,$3)
       on conflict (user_id) do update set chat_id = excluded.chat_id, username = excluded.username, linked_at = now()`,
      [row.user_id, chatId, username ?? null]
    );
  });
  return `✅ Аккаунт привязан: ${row.display_name}. Теперь заказы и статусы будут приходить в личку.`;
}

async function unlinkAccount(chatId: number): Promise<string> {
  const res = await query(`delete from public.telegram_user_links where chat_id = $1 returning user_id`, [chatId]);
  return res.length > 0 ? '✅ Аккаунт отвязан. Личные уведомления больше не приходят.' : 'Этот Telegram пока не привязан к профилю.';
}

async function linkedUserByChatId(chatId: number): Promise<{ id: string; display_name: string } | null> {
  return await queryOne<{ id: string; display_name: string }>(
    `select u.id, pr.display_name from public.telegram_user_links l
     join auth.users u on u.id = l.user_id join public.profiles pr on pr.id = u.id
     where l.chat_id = $1`,
    [chatId]
  );
}

// ---------- Тексты команд ----------

const HELP_TEXT = [
  '📋 Команды бота «Уездный кондитер»:',
  '/catalog — витрина каталога',
  '/orders — последние заказы (нужна привязка аккаунта)',
  '/track <номер> — статус заказа, напр. /track UK-2026-0001',
  '/support — поддержка платформы',
  '/contacts — контакты кондитеров',
  '/link <КОД> — привязать аккаунт сайта (код из профиля)',
  '/unlink — отвязать аккаунт',
  'Любой вопрос без команды — ответ по базе знаний платформы.',
].join('\n');

const START_TEXT = [
  '🍰 Привет! Я бот «Уездного кондитера» — витрины домашних кондитеров Тулы.',
  '',
  'Смотрю каталог: /catalog',
  'Список команд: /help',
  'Привязать аккаунт сайта: /link КОД из профиля',
  '',
  'Про оплату, доставку и лояльность можно просто спросить — отвечу по базе знаний.',
].join('\n');

// ---------- Ответы по данным БД ----------

function formatMoney(minor: number): string {
  return `${(minor / 100).toLocaleString('ru-RU')} ₽`;
}

const STATUS_LABELS: Record<string, string> = {
  new: '🆕 новый — ждёт подтверждения кондитером',
  confirmed: '✅ подтверждён',
  in_production: '🍪 в производстве',
  ready: '📦 готов',
  delivering: '🚚 в доставке',
  completed: '🎉 выполнен',
  cancelled: '❌ отменён',
};

async function userOrders(userId: string, limit = 3) {
  return await query<{ order_number: string; status: string; total_minor: string; created_at: string }>(
    `select order_number, status, total_minor, created_at from public.orders
     where client_id = $1 order by created_at desc limit $2`,
    [userId, limit]
  );
}

async function findOrder(numberOrId: string) {
  const normalized = numberOrId.trim().toUpperCase();
  const isUuid = /^[0-9a-f-]{36}$/i.test(normalized);
  return await queryOne<{ order_number: string; status: string; total_minor: string; delivery_method: string; delivery_at: string | null; client_name: string }>(
    `select o.order_number, o.status, o.total_minor, o.delivery_method, o.delivery_at, pr.display_name as client_name
     from public.orders o join public.profiles pr on pr.id = o.client_id
     where ${isUuid ? 'o.id = $1' : 'upper(o.order_number) = $1'}`,
    [normalized]
  );
}

async function ragAnswer(question: string): Promise<string> {
  // Публичная область базы знаний (без пользовательского scope — бот отвечает по открытой базе)
  const scope: KnowledgeScope = { user_id: null, organization_ids: [], role_slugs: ['client'] };
  const chunks = await hybridSearch(question, scope, { topK: 2 });
  if (chunks.length === 0) {
    return '🤔 В базе знаний ответа не нашлось. Уточните вопрос или напишите в поддержку: /support';
  }
  const parts = chunks.map((c) => `📄 ${c.document_title}${c.heading ? ` — ${c.heading}` : ''}\n${c.content.trim()}`);
  return `${parts.join('\n\n— — —\n\n')}\n\n(источник: база знаний платформы)`;
}

async function adminStats(): Promise<string> {
  const [users, orders, products] = await Promise.all([
    queryOne<{ n: string }>(`select count(*)::text n from auth.users`),
    queryOne<{ n: string }>(`select count(*)::text n from public.orders`),
    queryOne<{ n: string }>(`select count(*)::text n from public.products where is_active = true and moderation_state = 'approved'`),
  ]);
  return [
    '📊 Статистика платформы:',
    `Пользователей: ${users?.n ?? '—'}`,
    `Заказов: ${orders?.n ?? '—'}`,
    `Товаров в витрине: ${products?.n ?? '—'}`,
  ].join('\n');
}

async function adminHealth(): Promise<string> {
  try {
    const res = await fetch(`${appUrl()}/api/health`, { signal: AbortSignal.timeout(5000) });
    const d = (await res.json()) as { status?: string; database?: string; auth?: string };
    return [
      '🩺 Сервисы платформы:',
      `Приложение: ${d.status === 'ok' ? '✅ ok' : `⚠️ ${d.status}`}`,
      `База данных: ${d.database === 'ok' ? '✅ ok' : `⚠️ ${d.database}`}`,
      `Аутентификация: ${d.auth === 'ok' ? '✅ ok' : `⚠️ ${d.auth}`}`,
    ].join('\n');
  } catch {
    return '🩺 /api/health недоступен — приложение не отвечает.';
  }
}

// ---------- Главный обработчик апдейта ----------

export type BotReply = { text: string; toChatId: number };

export async function handleTelegramUpdate(update: TgUpdate): Promise<BotReply[]> {
  const msg = update.message;
  const text = (msg?.text ?? '').trim();
  if (!msg || !text) return [];
  const chatId = msg.chat.id;
  const from = msg.from;
  const isAdmin = telegramConfig().adminChatIds.includes(String(chatId));

  // /команда — первый токен без слэша; параметры — остаток
  const isCommand = text.startsWith('/');
  const command = isCommand ? (text.slice(1).split(/[\s@]/)[0] ?? '').toLowerCase() : null;
  const args = isCommand ? text.slice(1).split(/\s+/).slice(1).join(' ') : text;

  const reply = (t: string): BotReply[] => [{ text: t, toChatId: chatId }];

  try {
    switch (command) {
      case 'start':
        return reply(START_TEXT);
      case 'help':
        return reply(HELP_TEXT);
      case 'catalog':
        return reply(`🍰 Витрина каталога: ${appUrl()}/catalog`);
      case 'orders': {
        const user = await linkedUserByChatId(chatId);
        if (!user) return reply('🔗 Сначала привяжите аккаунт: Профиль на сайте → «Привязать Telegram» → /link КОД');
        const rows = await userOrders(user.id);
        if (rows.length === 0) return reply('Заказов пока нет. Витрина: ' + appUrl() + '/catalog');
        const lines = rows.map((o) => `• ${o.order_number} — ${STATUS_LABELS[o.status] ?? o.status} — ${formatMoney(Number(o.total_minor))}`);
        return reply(`🧾 Ваши последние заказы:\n${lines.join('\n')}`);
      }
      case 'track': {
        if (!args) return reply('Укажите номер: /track UK-2026-0001');
        const order = await findOrder(args);
        if (!order) return reply(`Заказ ${args} не найден. Проверьте номер — формат UK-ГГГГ-NNNN.`);
        const delivery = order.delivery_at ? new Date(order.delivery_at).toLocaleDateString('ru-RU') : 'дата уточняется';
        return reply(`🧾 Заказ ${order.order_number}\nСтатус: ${STATUS_LABELS[order.status] ?? order.status}\nСумма: ${formatMoney(Number(order.total_minor))}\nДоставка: ${delivery}`);
      }
      case 'support':
        return reply('🛟 Поддержка платформы «Уездный кондитер»:\n• чат на сайте — кнопка «Чат» (эскалация оператору)\n• почта: support@conditera.ru\nЧасы работы: 9:00–20:00 МСК');
      case 'contacts':
        return reply('👩‍🍳 Кондитеры витрины: ' + appUrl() + '/conditers\nСвязь с исполнителем — через карточку кондитера или заказ (чат по заказу).');
      case 'link': {
        if (!args) return reply('Укажите код: /link A2B4C6D8 (код выдаёт профиль на сайте, живёт 30 минут)');
        return reply(await redeemLinkCode(args, chatId, from?.username));
      }
      case 'unlink':
        return reply(await unlinkAccount(chatId));
      case 'stats':
        if (!isAdmin) return reply('⛔️ Команда только для администраторов платформы.');
        return reply(await adminStats());
      case 'health':
        if (!isAdmin) return reply('⛔️ Команда только для администраторов платформы.');
        return reply(await adminHealth());
      case 'broadcast': {
        if (!isAdmin) return reply('⛔️ Команда только для администраторов платформы.');
        if (!args) return reply('Укажите текст: /broadcast Акция! Скидка 20%');
        const { channelId } = telegramConfig();
        if (!channelId) return reply('⚠️ TELEGRAM_CHANNEL_ID не задан — рассылка невозможна.');
        const sent = await tgSendMessage(channelId, `📣 ${args}`);
        return reply(sent ? '✅ Отправлено в канал.' : '⚠️ Не удалось отправить (токен/права бота в канале).');
      }
      default:
        if (isCommand) return reply(`Неизвестная команда. Список: /help`);
        return reply(await ragAnswer(text));
    }
  } catch (e) {
    return reply(`⚠️ Внутренняя ошибка обработки. Попробуйте позже (/help).${e instanceof Error && process.env.CONDITERA_DEV_TOOLS === '1' ? `\n[dev] ${e.message}` : ''}`);
  }
}
