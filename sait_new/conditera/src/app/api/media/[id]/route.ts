// Раздача загруженных изображений из public.media (bytea) с кэшированием.
import { queryOne } from '@/lib/db';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response('Not found', { status: 404 });
  const row = await queryOne<{ bytes: Buffer; mime: string }>(
    `select bytes, mime from public.media where id = $1`,
    [id]
  );
  if (!row) return new Response('Not found', { status: 404 });
  const body = new Uint8Array(row.bytes);
  return new Response(body, {
    status: 200,
    headers: { 'Content-Type': row.mime, 'Cache-Control': 'public, max-age=31536000, immutable' },
  });
}
