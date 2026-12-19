// Аватар профиля: загрузка (POST) и выдача (GET). Хранение — БД (profile_avatars, bytea):
// storage-схемы в embedded-стеке нет, а аватар должен переживать деплой вместе с базой.
// Валидация: mime из белого списка, ≤ 2 МБ, magic bytes (не доверяем Content-Type клиента).
import { randomUUID } from 'node:crypto';
import { withTransaction, queryOne } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';

const MAGIC: Record<string, Buffer[]> = {
  'image/png': [Buffer.from([0x89, 0x50, 0x4e, 0x47])],
  'image/jpeg': [Buffer.from([0xff, 0xd8, 0xff])],
  'image/webp': [Buffer.from('RIFF', 'ascii')],
};

export async function POST(req: Request) {
  return apiHandler(req, { mutate: true, rate: { key: 'avatar-upload', limit: 10, windowMs: 60_000 } }, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const form = await req.formData().catch(() => null);
    const file = form?.get('file');
    if (!form || !(file instanceof File)) return HTTP.badRequest('Файл не передан (multipart, поле file)');
    if (file.size > 2 * 1024 * 1024) return HTTP.badRequest('Файл больше 2 МБ');
    const head = Buffer.from(await file.slice(0, 16).arrayBuffer());
    const mime = Object.entries(MAGIC).find(([, prefixes]) => prefixes.some((p) => head.subarray(0, p.length).equals(p)))?.[0];
    if (!mime) return HTTP.badRequest('Поддерживаются только PNG, JPEG или WebP');

    const data = Buffer.from(await file.arrayBuffer());
    await withTransaction(async (c) => {
      await c.query(
        `insert into public.profile_avatars(user_id, mime, data, updated_at) values ($1,$2,$3, now())
         on conflict (user_id) do update set mime = excluded.mime, data = excluded.data, updated_at = now()`,
        [user.id, mime, data]
      );
      // cache-buster в URL: после смены аватара браузер не покажет старую картинку
      const bust = randomUUID().slice(0, 8);
      await c.query(`update public.profiles set avatar_url = $2, updated_at = now() where id = $1`, [user.id, `/api/profile/avatar/${user.id}?v=${bust}`]);
    });
    const updated = await queryOne<{ avatar_url: string }>(`select avatar_url from public.profiles where id = $1`, [user.id]);
    return ok({ avatar_url: updated?.avatar_url, message: 'Аватар обновлён' });
  });
}

export async function DELETE(req: Request) {
  return apiHandler(req, { mutate: true }, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    await withTransaction(async (c) => {
      await c.query(`delete from public.profile_avatars where user_id = $1`, [user.id]);
      await c.query(`update public.profiles set avatar_url = null, updated_at = now() where id = $1`, [user.id]);
    });
    return ok({ avatar_url: null, message: 'Аватар удалён' });
  });
}
