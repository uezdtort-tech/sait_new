import { cookies } from 'next/headers';
import { rotateRefreshToken, REFRESH_COOKIE } from '@/lib/auth/password';
import { apiHandler, clientIp, fail, HTTP, ok, rateLimit, setAuthCookies } from '@/lib/http';

export async function POST(req: Request) {
  return apiHandler(
    req,
    { mutate: true, rate: { key: `refresh:${clientIp(req)}`, limit: 30, windowMs: 60_000 } },
    async () => {
      const store = await cookies();
      const refreshToken = store.get(REFRESH_COOKIE)?.value;
      if (!refreshToken) return HTTP.unauthorized('Refresh-токен отсутствует', 'NO_REFRESH');
      const result = await rotateRefreshToken(refreshToken);
      if (!result.ok) return fail('INVALID_REFRESH', result.message, 401);
      return setAuthCookies(ok({ message: 'Сессия обновлена' }), result.accessToken, result.refreshToken);
    }
  );
}
