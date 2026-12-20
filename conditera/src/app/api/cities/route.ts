// Справочник городов (публичный, без авторизации)
import { query } from '@/lib/db';
import { apiHandler, ok } from '@/lib/http';

export async function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const rows = await query<{ slug: string; name: string }>(
      `select slug, name from public.cities where is_active = true order by sort, name`
    );
    return ok({ cities: rows });
  });
}
