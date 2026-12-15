import { loginUser } from '@/lib/auth/password';
import { apiHandler, clientIp, fail, HTTP, ok, rateLimit, setAuthCookies } from '@/lib/http';

export async function POST(req: Request) {
  return apiHandler(
    req,
    { mutate: true, rate: { key: `login:${clientIp(req)}`, limit: 10, windowMs: 60_000 } },
    async () => {
      const body = await req.json().catch(() => null);
      if (!body || typeof body.email !== 'string' || typeof body.password !== 'string') {
        return HTTP.badRequest('Требуются поля email и password');
      }
      const result = await loginUser(body.email, body.password);
      if (!result.ok) return fail(result.code, result.message, 401);
      const response = ok({ message: 'Вход выполнен' });
      return setAuthCookies(response, result.accessToken, result.refreshToken);
    }
  );
}
