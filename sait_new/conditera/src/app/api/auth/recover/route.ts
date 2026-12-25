import { requestPasswordRecovery } from '@/lib/auth/password';
import { apiHandler, clientIp, HTTP, ok, rateLimit } from '@/lib/http';

export async function POST(req: Request) {
  return apiHandler(
    req,
    { mutate: true, rate: { key: `recover:${clientIp(req)}`, limit: 5, windowMs: 60_000 } },
    async () => {
      const body = await req.json().catch(() => null);
      if (!body || typeof body.email !== 'string') return HTTP.badRequest('Требуется поле email');
      const result = await requestPasswordRecovery(body.email);
      // devToken возвращается только когда SMTP не настроен (dev-среда, честная проверка сценария)
      const data: { message: string; dev_token?: string; smtp_configured: boolean } = {
        message: result.message,
        smtp_configured: Boolean(process.env.SMTP_HOST),
      };
      // dev-токен — только в изолированной среде без SMTP (маркер CONDITERA_ALLOW_DEV_SECRET);
      // в production без SMTP токен вообще не создаётся (см. requestPasswordRecovery)
      if (result.devToken && process.env.CONDITERA_ALLOW_DEV_SECRET === '1') data.dev_token = result.devToken;
      return ok(data);
    }
  );
}
