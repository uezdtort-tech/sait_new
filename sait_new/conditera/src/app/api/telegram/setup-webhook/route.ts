// Установка webhook (ТЗ Шаг 7, режим B). Авторизация: X-Cron-Secret (env CRON_SECRET)
// или сессия администратора (admin/super_admin). Параллельно: getMe + setWebhook +
// setMyCommands + тестовое сообщение в канал. Замечание ТЗ соблюдено: webhook и
// long-polling нельзя держать одновременно — вызов этого роута переключает бота в webhook-режим.
import { telegramConfig, tgApi } from '@/lib/telegram-bot';
import { currentUser } from '@/lib/http';

const COMMANDS = [
  { command: 'start', description: 'Приветствие и возможности бота' },
  { command: 'help', description: 'Список команд' },
  { command: 'catalog', description: 'Каталог кондитеров' },
  { command: 'orders', description: 'Мои последние заказы' },
  { command: 'track', description: 'Статус заказа: /track UK-2026-0001' },
  { command: 'support', description: 'Контакты поддержки' },
  { command: 'contacts', description: 'Контакты кондитеров' },
  { command: 'link', description: 'Привязать аккаунт: /link КОД' },
  { command: 'unlink', description: 'Отвязать аккаунт' },
];

function cronSecretValid(req: Request): boolean {
  const expected = process.env.CRON_SECRET?.trim();
  if (!expected) return false;
  return req.headers.get('x-cron-secret') === expected;
}

export async function POST(req: Request) {
  let authorized = cronSecretValid(req);
  if (!authorized) {
    const user = await currentUser();
    authorized = !!user && (user.roles.includes('admin') || user.roles.includes('super_admin'));
  }
  if (!authorized) {
    return Response.json({ success: false, error: { code: 'FORBIDDEN', message: 'Требуется X-Cron-Secret или админ-сессия' } }, { status: 403 });
  }

  const cfg = telegramConfig();
  if (!cfg.token) {
    return Response.json({ success: false, error: { code: 'NO_TOKEN', message: 'TELEGRAM_BOT_TOKEN не задан в окружении' } }, { status: 400 });
  }
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  if (!secret || secret.length < 16) {
    return Response.json({ success: false, error: { code: 'NO_WEBHOOK_SECRET', message: 'TELEGRAM_WEBHOOK_SECRET не задан (минимум 16 символов)' } }, { status: 400 });
  }

  const appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? process.env.APP_URL ?? '').replace(/\/$/, '');
  if (!appUrl || appUrl.startsWith('http://127.0.0.1') || appUrl.startsWith('http://localhost')) {
    return Response.json({ success: false, error: { code: 'NO_PUBLIC_URL', message: 'APP_URL должен быть публичным HTTPS-адресом для webhook' } }, { status: 400 });
  }

  const [me, webhook, cmds, channelTest] = await Promise.all([
    tgApi('getMe', {}),
    tgApi('setWebhook', { url: `${appUrl}/api/telegram/webhook`, secret_token: secret, allowed_updates: ['message'] }),
    tgApi('setMyCommands', { commands: COMMANDS }),
    cfg.channelId ? tgApi('sendMessage', { chat_id: cfg.channelId, text: '🤖 Webhook установлен — уведомления канала включены.' }) : Promise.resolve({ ok: false, description: 'TELEGRAM_CHANNEL_ID не задан' }),
  ]);

  const meResult = me.result as { username?: string; first_name?: string } | undefined;
  return Response.json({
    success: webhook.ok,
    bot: { username: meResult?.username ?? null, firstName: meResult?.first_name ?? null },
    webhook: { url: `${appUrl}/api/telegram/webhook`, set: webhook.ok, description: webhook.description ?? null },
    commands: cmds.ok,
    channelTest: channelTest.ok,
  });
}
