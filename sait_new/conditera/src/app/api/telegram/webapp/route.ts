// Mini App идентификация (ТЗ §Mini App): POST { initData } → кто это в Telegram и
// привязан ли профиль сайта. Подпись initData обязательна (validateTelegramInitData,
// fail-closed в production: битая подпись / старше 24 ч / без токена → гость).
import { queryOne } from '@/lib/db';
import { validateTelegramInitData } from '@/lib/telegram-webapp';
import { apiHandler, ok, rateLimit, HTTP } from '@/lib/http';

export async function POST(req: Request) {
  return apiHandler(req, { rate: { key: 'tg-webapp', limit: 30, windowMs: 60_000 } }, async () => {
    const body = (await req.json().catch(() => null)) as { initData?: string } | null;
    const result = validateTelegramInitData(body?.initData ?? null);
    if (!result.ok) {
      if (result.reason === 'no_token' && process.env.CONDITERA_DEV_TOOLS === '1') {
        console.warn('[telegram-webapp] TELEGRAM_BOT_TOKEN не задан — dev-режим: пользователь считается гостем');
      }
      // fail-closed: любой недоверенный разбор = гость (не ошибка протокола)
      return ok({ identified: false, guest: true });
    }
    const link = await queryOne<{ display_name: string; roles: string[] }>(
      `select pr.display_name,
        coalesce(array_agg(r.slug) filter (where r.slug is not null), '{}') as roles
       from public.telegram_user_links l
       join public.profiles pr on pr.id = l.user_id
       left join public.user_roles ur on ur.user_id = l.user_id
       left join public.roles r on r.id = ur.role_id
       where l.chat_id = $1
       group by pr.display_name`,
      [result.user.id]
    );
    return ok({
      identified: !!link,
      telegram_user: { id: result.user.id, name: [result.user.first_name, result.user.last_name].filter(Boolean).join(' '), username: result.user.username ?? null },
      profile: link ? { display_name: link.display_name, roles: link.roles } : null,
    });
  });
}
