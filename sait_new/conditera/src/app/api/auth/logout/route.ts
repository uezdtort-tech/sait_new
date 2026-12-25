import { cookies } from 'next/headers';
import { revokeSession } from '@/lib/auth/password';
import { verifyAccessToken } from '@/lib/auth/jwt';
import { ACCESS_COOKIE } from '@/lib/auth/password';
import { apiHandler, clearAuthCookies, ok } from '@/lib/http';

export async function POST(req: Request) {
  return apiHandler(req, { mutate: true }, async () => {
    const store = await cookies();
    const token = store.get(ACCESS_COOKIE)?.value;
    if (token) {
      const payload = verifyAccessToken(token);
      if (payload) await revokeSession(payload.sid);
    }
    return clearAuthCookies(ok({ message: 'Выход выполнен' }));
  });
}
