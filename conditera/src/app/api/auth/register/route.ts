import { NextResponse } from 'next/server';
import { registerUser } from '@/lib/auth/password';
import { apiHandler, clientIp, fail, HTTP, ok, rateLimit, setAuthCookies } from '@/lib/http';
import { createSession } from '@/lib/auth/password';

export async function POST(req: Request) {
  return apiHandler(
    req,
    { mutate: true, rate: { key: `register:${clientIp(req)}`, limit: 10, windowMs: 60_000 } },
    async () => {
      const body = await req.json().catch(() => null);
      if (!body || typeof body.email !== 'string' || typeof body.password !== 'string' || typeof body.display_name !== 'string') {
        return HTTP.badRequest('Требуются поля email, password, display_name');
      }
      const result = await registerUser(body.email, body.password, body.display_name, {
        phone: typeof body.phone === 'string' ? body.phone : undefined,
        role: typeof body.role === 'string' ? body.role : undefined,
      });
      if (!result.ok) {
        return fail(result.code, result.message, result.code === 'EMAIL_TAKEN' ? 409 : 400);
      }
      const session = await createSession(result.userId, body.email.trim().toLowerCase());
      const response = ok({ user_id: result.userId, message: 'Регистрация завершена. Добро пожаловать в Conditera!' });
      return setAuthCookies(response, session.accessToken, session.refreshToken);
    }
  );
}
