// Выдача аватара: GET /api/profile/avatar/<userId> — байты из profile_avatars.
// Публично (аватар виден в витрине кондитеров и отзывах); кеш браузера 5 минут.
import { queryOne } from '@/lib/db';

export async function GET(_req: Request, { params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(userId)) {
    return Response.json({ ok: false, error: { code: 'BAD_ID' } }, { status: 400 });
  }
  const row = await queryOne<{ mime: string; data: Buffer }>(
    `select mime, data from public.profile_avatars where user_id = $1`,
    [userId]
  );
  if (!row) return new Response(null, { status: 404 });
  const body = new Uint8Array(row.data);
  return new Response(body, {
    headers: {
      'Content-Type': row.mime,
      'Cache-Control': 'public, max-age=300',
    },
  });
}
