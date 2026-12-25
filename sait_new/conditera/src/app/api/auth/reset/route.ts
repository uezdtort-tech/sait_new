import { resetPassword } from '@/lib/auth/password';
import { apiHandler, clientIp, fail, HTTP, ok, rateLimit } from '@/lib/http';

export async function POST(req: Request) {
  return apiHandler(
    req,
    { mutate: true, rate: { key: `reset:${clientIp(req)}`, limit: 5, windowMs: 60_000 } },
    async () => {
      const body = await req.json().catch(() => null);
      if (!body || typeof body.token !== 'string' || typeof body.password !== 'string') {
        return HTTP.badRequest('Требуются поля token и password');
      }
      const result = await resetPassword(body.token, body.password);
      if (!result.ok) return fail('INVALID_TOKEN', result.message, 400);
      return ok({ message: result.message });
    }
  );
}
