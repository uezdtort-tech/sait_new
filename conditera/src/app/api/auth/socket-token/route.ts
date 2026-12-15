// Выдаёт access-токен активной сессии для авторизованного подключения к socket.io.
// Токен принадлежит самому пользователю (как auth.getSession() в supabase-js); клиенту в cookie он уже выдан.
import { cookies } from 'next/headers';
import { ACCESS_COOKIE } from '@/lib/auth/password';
import { verifyAccessToken } from '@/lib/auth/jwt';
import { apiHandler, HTTP, ok } from '@/lib/http';
import { queryOne } from '@/lib/db';

export async function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const store = await cookies();
    const token = store.get(ACCESS_COOKIE)?.value;
    const payload = token ? verifyAccessToken(token) : null;
    if (!payload) return HTTP.unauthorized('Нет активной сессии');
    // Сессия должна существовать и не быть отозванной
    const session = await queryOne(`select 1 from auth.sessions where id = $1 and revoked_at is null`, [payload.sid]);
    if (!session) return HTTP.unauthorized('Сессия отозвана');
    return ok({ token });
  });
}
