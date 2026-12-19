// Смена пароля в профиле: проверка текущего пароля (bcrypt) + запись нового в
// auth.users.encrypted_password (контракт GoTrue). Активные сессии не рвём
// (в отличие от восстановления по email — там сброс обязателен).
import { queryOne, withTransaction } from '@/lib/db';
import { apiHandler, clientIp, currentUser, HTTP, ok, rateLimit } from '@/lib/http';
import { hashPassword, verifyPassword } from '@/lib/auth/password';
import { logAudit } from '@/lib/rbac';

export async function POST(req: Request) {
  return apiHandler(req, { mutate: true, rate: { key: `password-change:${clientIp(req)}`, limit: 5, windowMs: 60_000 } }, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const body = await req.json().catch(() => null);
    const current = typeof body?.current_password === 'string' ? body.current_password : '';
    const next = typeof body?.new_password === 'string' ? body.new_password : '';
    if (!current || !next) return HTTP.badRequest('Укажите текущий и новый пароль');
    if (next.length < 8) return HTTP.badRequest('Новый пароль должен быть не короче 8 символов');
    if (next === current) return HTTP.badRequest('Новый пароль совпадает с текущим');

    const row = await queryOne<{ encrypted_password: string }>(
      `select encrypted_password from auth.users where id = $1`,
      [user.id]
    );
    if (!row || !verifyPassword(current, row.encrypted_password)) {
      return HTTP.forbidden('Текущий пароль неверен', 'WRONG_PASSWORD');
    }
    await withTransaction(async (c) => {
      await c.query(`update auth.users set encrypted_password = $2 where id = $1`, [user.id, hashPassword(next)]);
    });
    await logAudit(user.id, 'profile.password_change', 'user', user.id);
    return ok({ message: 'Пароль изменён' });
  });
}
