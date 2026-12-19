// Загрузка изображений товара (до 10 на карточку, главное — первое загруженное).
// Файлы хранятся в public.media (bytea), раздаются через GET /api/media/[id].
import { withTransaction } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';

const MAX_SIZE = 4 * 1024 * 1024; // 4 МБ на файл
const ALLOWED = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

export async function POST(req: Request) {
  return apiHandler(req, { mutate: true }, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();

    const form = await req.formData().catch(() => null);
    const file = form?.get('file');
    if (!form || !(file instanceof File)) return HTTP.badRequest('Требуется файл в поле file');
    if (!ALLOWED.has(file.type)) return HTTP.badRequest('Поддерживаются изображения PNG, JPEG, WebP или GIF');
    if (file.size <= 0 || file.size > MAX_SIZE) return HTTP.badRequest('Файл должен быть больше 0 и не больше 4 МБ');

    const bytes = Buffer.from(await file.arrayBuffer());
    const mediaId = await withTransaction(async (c) => {
      const res = await c.query<{ id: string }>(
        `insert into public.media(owner_id, filename, mime, size_bytes, bytes) values ($1,$2,$3,$4,$5) returning id`,
        [user.id, file.name.slice(0, 120) || 'image', file.type, file.size, bytes]
      );
      return res.rows[0]?.id ?? null;
    });
    if (!mediaId) throw new Error('MEDIA_INSERT_NO_RESULT');

    return ok({ url: `/api/media/${mediaId}`, filename: file.name, size: file.size }, { status: 201 });
  });
}
