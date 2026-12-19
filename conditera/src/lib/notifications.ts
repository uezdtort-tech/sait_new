// Telegram-уведомления платформы (ТЗ: заказ, лид, тикет, оплата, регистрация, ошибка).
// Канал — общий поток событий; заказы дополнительно идут в личку привязанным пользователям
// (telegram_user_links, миграция 20261216000000). Без TELEGRAM_BOT_TOKEN — честный skip,
// вызов никогда не ломает основной сценарий (fire-and-forget снаружи).
import { telegramConfig, tgSendMessage } from './telegram-bot';

export type TelegramNotify =
  | { kind: 'order'; number: string; client: string; totalMinor: number; conditer: string; payment: string; deliveryAt?: string | null; items: { title: string; qty: number; totalMinor: number }[] }
  | { kind: 'lead'; name: string; company?: string; email?: string; phone?: string; source: string; budget?: string; need?: string; url?: string }
  | { kind: 'ticket'; number: string; client: string; subject: string; priority: string; category?: string; orderNumber?: string; url?: string }
  | { kind: 'payment'; number: string; totalMinor: number; client: string; method: string }
  | { kind: 'registration'; name: string; email: string; role: string }
  | { kind: 'error'; message: string; context: string; url?: string };

function money(minor: number): string {
  return `${(minor / 100).toLocaleString('ru-RU')} ₽`;
}

const PRIORITY_EMOJI: Record<string, string> = { high: '🔴', medium: '🟡', low: '🟢' };

export function formatNotify(n: TelegramNotify): string {
  switch (n.kind) {
    case 'order': {
      const items = n.items.map((i) => `  • ${i.title} ×${i.qty} — ${money(i.totalMinor)}`).join('\n');
      const delivery = n.deliveryAt ? new Date(n.deliveryAt).toLocaleDateString('ru-RU') : 'дата уточняется';
      return `🛒 Новый заказ ${n.number}\n\nКлиент: ${n.client}\nСумма: ${money(n.totalMinor)}\nКондитер: ${n.conditer}\nОплата: ${n.payment}\nДоставка: ${delivery}\n\nСостав:\n${items}`;
    }
    case 'lead': {
      const rows = [
        '📞 Новый лид\n',
        `Имя: ${n.name}`,
        n.company ? `Компания: ${n.company}` : null,
        n.email ? `Email: ${n.email}` : null,
        n.phone ? `Телефон: ${n.phone}` : null,
        `Источник: ${n.source}`,
        n.budget ? `Бюджет: ${n.budget}` : null,
        n.need ? `Потребность: ${n.need}` : null,
        n.url ? `\n🔗 ${n.url}` : null,
      ].filter(Boolean);
      return rows.join('\n');
    }
    case 'ticket': {
      const rows = [
        `${PRIORITY_EMOJI[n.priority] ?? '⚪️'} Новый тикет ${n.number}\n`,
        `Клиент: ${n.client}`,
        `Тема: ${n.subject}`,
        `Приоритет: ${n.priority}`,
        n.category ? `Категория: ${n.category}` : null,
        n.orderNumber ? `Заказ: ${n.orderNumber}` : null,
        n.url ? `\n🔗 ${n.url}` : null,
      ].filter(Boolean);
      return rows.join('\n');
    }
    case 'payment':
      return `💳 Оплата получена — ${n.number}\n\nСумма: ${money(n.totalMinor)}\nКлиент: ${n.client}\nМетод: ${n.method}`;
    case 'registration':
      return `👤 Новая регистрация\n\nИмя: ${n.name}\nEmail: ${n.email}\nРоль: ${n.role}`;
    case 'error':
      return `❌ Ошибка в приложении\n\nОшибка: ${n.message}\nКонтекст: ${n.context}${n.url ? `\nURL: ${n.url}` : ''}`;
  }
}

async function chatIdsForUser(userId: string): Promise<string[]> {
  const { query } = await import('@/lib/db');
  const rows = await query<{ chat_id: string }>(`select chat_id::text from public.telegram_user_links where user_id = $1`, [userId]);
  return rows.map((r) => r.chat_id);
}

// Отправка уведомления: канал (если задан) + личка привязанным пользователям (для заказов — заказчику).
export async function deliverTelegram(n: TelegramNotify, opts: { userId?: string } = {}): Promise<{ channel: boolean; direct: number; skipped: boolean }> {
  const { token, channelId } = telegramConfig();
  if (!token) return { channel: false, direct: 0, skipped: true };
  const text = formatNotify(n);
  let channel = false;
  if (channelId) channel = await tgSendMessage(channelId, text);
  let direct = 0;
  const targets = new Set<string>(opts.userId ? await chatIdsForUser(opts.userId) : []);
  for (const chatId of targets) {
    if (await tgSendMessage(chatId, text)) direct += 1;
  }
  return { channel, direct, skipped: false };
}
