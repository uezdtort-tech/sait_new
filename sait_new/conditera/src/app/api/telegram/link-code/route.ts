// Выдача одноразового кода привязки Telegram (ТЗ: 8 символов, 30 минут, старые коды
// инвалидируются). Своя сессия — код выдаёт только сам владелец профиля.
import { apiHandler, currentUser, ok, rateLimit, HTTP } from '@/lib/http';
import { issueLinkCode } from '@/lib/telegram-bot';

export async function GET(req: Request) {
  return apiHandler(req, { rate: { key: 'tg-link-code', limit: 10, windowMs: 60_000 } }, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const { code, expires_at } = await issueLinkCode(user.id);
    return ok({ code, expires_at, bot_hint: 'Отправьте боту команду: /link ' + code });
  });
}
