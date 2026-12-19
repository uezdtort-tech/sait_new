// Webhook Telegram (ТЗ §Режим B + long-polling воркер POST-ит сюда же).
// CSRF exempt по построению: Telegram и poller не держат наших кук; компенсация —
// сверка заголовка X-Telegram-Bot-Api-Secret-Token с TELEGRAM_WEBHOOK_SECRET (timing-safe).
// Без apiHandler-обёртки намеренно: свой fail-closed гейт и dry-run режим.
import { timingSafeEqual } from 'node:crypto';
import { handleTelegramUpdate, tgSendMessage, type TgUpdate } from '@/lib/telegram-bot';

const DEV_TOOLS = () => process.env.CONDITERA_DEV_TOOLS === '1';

function secretMatches(header: string | null): boolean {
  const expected = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  if (!expected || expected.startsWith('CHANGE_ME') || expected.startsWith('dev_') || expected.length < 16) return false;
  if (!header) return false;
  const a = Buffer.from(header);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: Request) {
  const header = req.headers.get('x-telegram-bot-api-secret-token');
  const { token } = { token: process.env.TELEGRAM_BOT_TOKEN?.trim() || null };
  const validSecret = secretMatches(header);

  if (!validSecret) {
    // production (реальный прод: без dev-флага) — fail-closed; dev/песочница — accept с warn (dry-run)
    if (!DEV_TOOLS()) {
      return Response.json(
        { ok: false, error: { code: 'WEBHOOK_SECRET_INVALID', message: 'Секрет webhook не настроен или неверен — роут закрыт' } },
        { status: process.env.TELEGRAM_WEBHOOK_SECRET ? 401 : 503 }
      );
    }
    if (!header) console.warn('[telegram dev-dry-run] секрет не задан — update принят без проверки');
    else console.warn('[telegram dev-dry-run] секрет не совпал — update принят без проверки (dev)');
  }

  let update: TgUpdate | null = null;
  try {
    update = (await req.json()) as TgUpdate;
  } catch {
    return Response.json({ ok: false, error: { code: 'BAD_JSON' } }, { status: 400 });
  }
  if (!update?.update_id || !update.message) {
    return Response.json({ ok: true, skipped: 'нет message в update' });
  }

  const replies = await handleTelegramUpdate(update);
  const dryRun = !token;
  if (!dryRun) {
    let sent = 0;
    for (const r of replies) {
      if (await tgSendMessage(r.toChatId, r.text)) sent += 1;
    }
    return Response.json({ ok: true, update_id: update.update_id, sent });
  }
  // dev dry-run: ответы возвращаются в ответе — мок-тест логики без токена и без внешних вызовов
  return Response.json({ ok: true, dev: true, update_id: update.update_id, dev_replies: replies.map((r) => ({ chat_id: r.toChatId, text: r.text })) });
}

export async function GET() {
  return Response.json({ ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: 'Только POST (Telegram webhook)' } }, { status: 405 });
}
